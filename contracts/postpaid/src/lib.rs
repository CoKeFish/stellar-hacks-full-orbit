#![no_std]
//! Postpaid: escrow released by signed emails.
//!
//! A payer deposits money for a receiver. The escrow names who approves and has
//! one or more milestones, each with its amount, the exact Subject of the email
//! that releases it and the last moment to send it. All the money moves into
//! the contract with one signature. To release a milestone, the receiver proves
//! in zero knowledge that its email was sent after the deposit. If nobody does
//! in time, that part can be refunded to the payer.
//!
//! The receiver can be a Stellar address or the owner of an email address, who
//! names a wallet later with an email of their own, proved in the same way.
//!
//! No email address or Subject is stored or shown. The escrow keeps fingerprints
//! of them: Poseidon hashes with a secret code that only the people involved
//! have. The circuit computes the same hashes from the signed email.
//!
//! There is no admin: nobody can change an escrow or move its money elsewhere.

mod date;
#[cfg(test)]
mod test;

use signed_email::{Email, Rejection, Subject, VerifyingKey, are_signers, is_signal};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, contract, contracterror, contractevent, contractimpl,
    contracttype, token::TokenClient, xdr::ToXdr,
};

/// The Subject with which a receiver names their wallet: this and its address.
/// It says what it does, because sending it is the authorization.
const WALLET_SUBJECT: &[u8] = b"Send my Postpaid money to ";
/// How far ahead of the ledger the clock of a mail server can be. Without a
/// limit, one email from the future would block every later change of wallet.
const CLOCK_SLACK: u64 = 86_400;
/// Every release writes the whole record again, so it has to stay small.
const MAX_MILESTONES: u32 = 20;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    AlreadyExists = 2,
    /// Already paid or refunded.
    Closed = 3,
    Expired = 4,
    NotExpired = 5,
    InvalidAmount = 6,
    InvalidExpiry = 7,
    /// Without one to `signed_email::MAX_SIGNERS` fingerprints of who approves.
    InvalidApprover = 8,
    InvalidSubject = 9,
    InvalidNullifier = 10,
    EmailAlreadyUsed = 11,
    InvalidProof = 12,
    /// Not a date that the contract can read.
    InvalidDate = 13,
    /// Sent before the deposit, or not newer than the one that named the wallet.
    EmailTooEarly = 14,
    EmailTooLate = 15,
    /// None, or more than `MAX_MILESTONES`.
    InvalidMilestones = 16,
    /// Without one to `signed_email::MAX_SIGNERS` fingerprints, or a wallet that nobody can change.
    InvalidReceiver = 17,
    /// The receiver has not named a wallet yet.
    NoWallet = 18,
    /// The email is not from the person that the escrow expects.
    UnknownSigner = 19,
}

/// Who gets the money.
///
/// A signer is the fingerprint of an email address and one DKIM key that signs
/// for it. There is one per key that the domain publishes. The contract cannot
/// read DNS: the people involved have the address and check its keys themselves.
#[contracttype]
#[derive(Clone)]
pub enum Receiver {
    Wallet(Address),
    /// The signers of an email address. Its owner names the wallet.
    Email(Vec<U256>),
}

/// A part of the money, and what releases it.
#[contracttype]
#[derive(Clone)]
pub struct Milestone {
    /// In the token's smallest unit.
    pub amount: i128,
    /// Fingerprint of the whole Subject.
    pub subject: U256,
    /// The email must be sent before this moment. Ledger time in seconds.
    pub email_by: u64,
    /// Releases end and refunds start at this moment. The time in between lets
    /// the receiver collect with an email that arrived at the last minute.
    pub refund_from: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Escrow {
    pub payer: Address,
    pub receiver: Receiver,
    pub token: Address,
    /// The signers of the person who approves.
    pub approver: Vec<U256>,
    pub milestones: Vec<Milestone>,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Paid = 1,
    Refunded = 2,
}

/// How a milestone ended.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Outcome {
    pub status: Status,
    /// When it was paid or refunded. Zero while it is open.
    pub at: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Record {
    pub escrow: Escrow,
    pub created_at: u64,
    /// Where the money goes. None while a receiver who goes by email has not
    /// named it.
    pub wallet: Option<Address>,
    /// Date of the email that named the wallet. Zero if none did.
    pub named_at: u64,
    /// One per milestone, in the same order.
    pub outcomes: Vec<Outcome>,
}

#[contracttype]
enum DataKey {
    VerifyingKey,
    /// By the hash of the escrow. A counter would make payers who deposit at the
    /// same time fail: a transaction declares the entries it touches before it
    /// knows which number it will get.
    Escrow(BytesN<32>),
    /// An email releases one milestone per payer. The payer is part of the key
    /// because anyone can be one: with a shared list, a stranger could copy a
    /// proof into a worthless escrow of their own and burn the receiver's email.
    UsedEmail(Address, U256),
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub payer: Address,
}

#[contractevent]
pub struct WalletNamed {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub wallet: Address,
}

#[contractevent]
pub struct Released {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub wallet: Address,
    pub milestone: u32,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: BytesN<32>,
    pub milestone: u32,
}

#[contract]
pub struct Postpaid;

#[contractimpl]
impl Postpaid {
    pub fn __constructor(env: Env, verifying_key: VerifyingKey) {
        env.storage().instance().set(&DataKey::VerifyingKey, &verifying_key);
    }

    /// Opens an escrow, moves the money of all its milestones into the contract
    /// and returns its id. Anyone can be a payer, but only of their own money.
    pub fn deposit(env: Env, escrow: Escrow) -> Result<BytesN<32>, Error> {
        escrow.payer.require_auth();
        if !are_signers(&env, &escrow.approver) {
            return Err(Error::InvalidApprover);
        }
        if matches!(&escrow.receiver, Receiver::Email(signers) if !are_signers(&env, signers)) {
            return Err(Error::InvalidReceiver);
        }
        let created_at = env.ledger().timestamp();
        let total = check_milestones(&env, &escrow.milestones, created_at)?;
        let id = env.crypto().sha256(&escrow.clone().to_xdr(&env)).to_bytes();
        let key = DataKey::Escrow(id.clone());
        // Never write over an escrow: it may already be paid or refunded.
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        let mut outcomes = Vec::new(&env);
        for _ in 0..escrow.milestones.len() {
            outcomes.push_back(Outcome { status: Status::Open, at: 0 });
        }
        let wallet = match &escrow.receiver {
            Receiver::Wallet(wallet) => Some(wallet.clone()),
            Receiver::Email(_) => None,
        };
        let record = Record { escrow, created_at, wallet, named_at: 0, outcomes };
        env.storage().persistent().set(&key, &record);
        let Escrow { payer, token, .. } = record.escrow;
        TokenClient::new(&env, &token).transfer(&payer, env.current_contract_address(), &total);
        Deposited { id: id.clone(), payer }.publish(&env);
        Ok(id)
    }

    /// Sets the wallet of a receiver who goes by email. The proof is about an
    /// email from them whose Subject is `WALLET_SUBJECT` and the wallet, so it
    /// can be older than the escrow and serve for many. A newer one replaces it.
    ///
    /// Anyone may submit it, because the email itself names the wallet.
    pub fn set_wallet(env: Env, id: BytesN<32>, wallet: Address, email: Email) -> Result<(), Error> {
        let mut record = load(&env, &id)?;
        let Receiver::Email(signers) = &record.escrow.receiver else {
            return Err(Error::InvalidReceiver);
        };
        let sent_at = read_date(&email.date)?;
        if sent_at > env.ledger().timestamp().saturating_add(CLOCK_SLACK) {
            return Err(Error::EmailTooLate);
        }
        // An old email cannot bring back a wallet that its owner replaced.
        if sent_at <= record.named_at {
            return Err(Error::EmailTooEarly);
        }
        let mut subject = Bytes::from_slice(&env, WALLET_SUBJECT);
        subject.append(&wallet.to_string().to_bytes());
        check_proof(&env, signers, Subject::Shown(subject), &email, &wallet)?;

        (record.wallet, record.named_at) = (Some(wallet.clone()), sent_at);
        env.storage().persistent().set(&DataKey::Escrow(id.clone()), &record);
        WalletNamed { id, wallet }.publish(&env);
        Ok(())
    }

    /// Pays one milestone to the receiver. Anyone may submit the proof: it only
    /// ever benefits the wallet it was made for.
    pub fn release(env: Env, id: BytesN<32>, milestone: u32, email: Email) -> Result<(), Error> {
        let (record, terms) = load_open(&env, &id, milestone)?;
        let escrow = &record.escrow;
        if env.ledger().timestamp() >= terms.refund_from {
            return Err(Error::Expired);
        }
        let wallet = record.wallet.clone().ok_or(Error::NoWallet)?;
        let sent_at = read_date(&email.date)?;
        if sent_at < record.created_at {
            return Err(Error::EmailTooEarly);
        }
        if sent_at >= terms.email_by {
            return Err(Error::EmailTooLate);
        }
        let used = DataKey::UsedEmail(escrow.payer.clone(), email.nullifier.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::EmailAlreadyUsed);
        }
        check_proof(&env, &escrow.approver, Subject::Hidden(terms.subject), &email, &wallet)?;

        env.storage().persistent().set(&used, &id);
        settle(&env, &id, milestone, record, Status::Paid, &wallet);
        Released { id, wallet, milestone }.publish(&env);
        Ok(())
    }

    /// Returns an expired milestone to the payer. Anyone may call it.
    pub fn refund(env: Env, id: BytesN<32>, milestone: u32) -> Result<(), Error> {
        let (record, terms) = load_open(&env, &id, milestone)?;
        if env.ledger().timestamp() < terms.refund_from {
            return Err(Error::NotExpired);
        }
        let payer = record.escrow.payer.clone();
        settle(&env, &id, milestone, record, Status::Refunded, &payer);
        Refunded { id, milestone }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Result<Record, Error> {
        load(&env, &id)
    }
}

/// Checks the milestones of a new escrow and adds up their amounts.
fn check_milestones(env: &Env, milestones: &Vec<Milestone>, now: u64) -> Result<i128, Error> {
    if milestones.is_empty() || milestones.len() > MAX_MILESTONES {
        return Err(Error::InvalidMilestones);
    }
    let mut total = 0i128;
    for (i, Milestone { amount, subject, email_by, refund_from }) in (0u32..).zip(milestones) {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        total = total.checked_add(amount).ok_or(Error::InvalidAmount)?;
        if email_by <= now || refund_from < email_by {
            return Err(Error::InvalidExpiry);
        }
        // With two alike, the receiver would choose which one an email releases.
        let repeated = milestones.iter().skip(i as usize + 1).any(|other| other.subject == subject);
        if repeated || !is_signal(env, &subject) {
            return Err(Error::InvalidSubject);
        }
    }
    Ok(total)
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Record, Error> {
    env.storage().persistent().get(&DataKey::Escrow(id.clone())).ok_or(Error::NotFound)
}

fn load_open(env: &Env, id: &BytesN<32>, milestone: u32) -> Result<(Record, Milestone), Error> {
    let record = load(env, id)?;
    let terms = record.escrow.milestones.get(milestone).ok_or(Error::NotFound)?;
    if record.outcomes.get(milestone).ok_or(Error::NotFound)?.status != Status::Open {
        return Err(Error::Closed);
    }
    Ok((record, terms))
}

/// Closes a milestone and sends its money. The status changes first, so the
/// money can only leave once.
fn settle(env: &Env, id: &BytesN<32>, milestone: u32, mut record: Record, status: Status, to: &Address) {
    record.outcomes.set(milestone, Outcome { status, at: env.ledger().timestamp() });
    env.storage().persistent().set(&DataKey::Escrow(id.clone()), &record);
    let Escrow { token, milestones, .. } = record.escrow;
    let amount = milestones.get_unchecked(milestone).amount;
    TokenClient::new(env, &token).transfer(&env.current_contract_address(), to, &amount);
}

fn check_proof(env: &Env, signers: &Vec<U256>, subject: Subject, email: &Email, claimant: &Address) -> Result<(), Error> {
    let vk: VerifyingKey = env.storage().instance().get(&DataKey::VerifyingKey).unwrap();
    signed_email::check(env, &vk, signers, subject, email, claimant).map_err(|reason| match reason {
        Rejection::UnknownSigner => Error::UnknownSigner,
        Rejection::InvalidNullifier => Error::InvalidNullifier,
        Rejection::InvalidProof => Error::InvalidProof,
    })
}

fn read_date(date: &Bytes) -> Result<u64, Error> {
    let mut text = [0u8; date::MAX_LEN];
    let text = text.get_mut(..date.len() as usize).ok_or(Error::InvalidDate)?;
    date.copy_into_slice(text);
    date::parse(text).ok_or(Error::InvalidDate)
}
