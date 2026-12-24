#![no_std]
//! Postpaid: payments released by a signed email.
//!
//! A payer promises a payment: who gets it, who approves it (the address of an
//! email sender and the hash of the DKIM key that signs for it) and one or more
//! milestones, each with its amount, the exact Subject of the email that
//! releases it and the last moment to send it. All the money moves into the
//! contract at that moment, with one signature. To collect a milestone, the
//! holder proves in zero knowledge that its email was sent after the promise.
//! If nobody does in time, that part goes back to the payer.
//!
//! There is no admin: nobody can change a payment or move its money elsewhere.

mod date;
mod groth16;
#[cfg(test)]
mod test;

use soroban_sdk::{
    Address, Bytes, BytesN, Env, String, U256, Vec, contract, contracterror, contractevent,
    contractimpl, contracttype, crypto::bn254::Bn254Fr, token::TokenClient, xdr::ToXdr,
};

pub use groth16::{Proof, VerifyingKey};

/// Must match the circuit: text travels in chunks of 31 bytes.
const CHUNK_LEN: u32 = 31;
const SUBJECT_CHUNKS: u32 = 4;
const SENDER_CHUNKS: u32 = 3;
const DATE_CHUNKS: u32 = 2;

/// Every claim writes the whole record again, so it has to stay small.
const MAX_MILESTONES: u32 = 20;

/// Order of the BN254 scalar field, big endian.
const FIELD_ORDER: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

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
    InvalidSender = 8,
    InvalidSubject = 9,
    InvalidNullifier = 10,
    EmailAlreadyUsed = 11,
    InvalidProof = 12,
    /// Not a date that the contract can read.
    InvalidDate = 13,
    /// Sent before the payment was promised.
    EmailTooEarly = 14,
    EmailTooLate = 15,
    /// None, or more than `MAX_MILESTONES`.
    InvalidMilestones = 16,
}

/// A part of the money, and what releases it.
#[contracttype]
#[derive(Clone)]
pub struct Milestone {
    /// In the token's smallest unit.
    pub amount: i128,
    /// The whole Subject, byte for byte.
    pub subject: Bytes,
    /// The email must be sent before this moment. Ledger time in seconds.
    pub email_by: u64,
    /// Claims end and refunds start at this moment. The time in between lets the
    /// holder collect with an email that arrived at the last minute.
    pub claim_by: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Payment {
    pub payer: Address,
    pub holder: Address,
    pub token: Address,
    /// What the payer calls it. Only for people to read.
    pub name: String,
    /// Address in the From header, byte for byte.
    pub sender: Bytes,
    /// Where the sender publishes its key: `<selector>._domainkey.<domain>`.
    /// The contract cannot read DNS. This lets the holder check the hash.
    pub key_name: String,
    pub sender_key_hash: U256,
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
    pub payment: Payment,
    pub created_at: u64,
    /// One per milestone, in the same order.
    pub outcomes: Vec<Outcome>,
}

#[contracttype]
enum DataKey {
    VerifyingKey,
    /// By the hash of the payment. A counter would make payers who write at the
    /// same time fail: a transaction declares the entries it touches before it
    /// knows which number it will get.
    Payment(BytesN<32>),
    /// An email releases one milestone per payer. The payer is part of the key
    /// because anyone can be one: with a shared list, a stranger could copy a
    /// proof into a worthless payment of their own and burn the holder's email.
    UsedEmail(Address, U256),
}

#[contractevent]
pub struct Created {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub payer: Address,
    #[topic]
    pub holder: Address,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub id: BytesN<32>,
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

    /// Promises a payment, moves the money of all its milestones into the
    /// contract and returns its id. Anyone can be a payer, but only of their
    /// own money.
    pub fn create(env: Env, payment: Payment) -> Result<BytesN<32>, Error> {
        payment.payer.require_auth();
        if payment.sender.is_empty() || payment.sender.len() > CHUNK_LEN * SENDER_CHUNKS {
            return Err(Error::InvalidSender);
        }
        let created_at = env.ledger().timestamp();
        let total = check_milestones(&payment.milestones, created_at)?;
        let id = env.crypto().sha256(&payment.clone().to_xdr(&env)).to_bytes();
        let key = DataKey::Payment(id.clone());
        // Never write over a payment: it may already be paid or refunded.
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        let mut outcomes = Vec::new(&env);
        for _ in 0..payment.milestones.len() {
            outcomes.push_back(Outcome { status: Status::Open, at: 0 });
        }
        let record = Record { payment, created_at, outcomes };
        env.storage().persistent().set(&key, &record);
        let Payment { payer, holder, token, .. } = record.payment;
        TokenClient::new(&env, &token).transfer(&payer, env.current_contract_address(), &total);
        Created { id: id.clone(), payer, holder }.publish(&env);
        Ok(id)
    }

    /// Pays one milestone to the holder. Anyone may submit the proof: it only
    /// ever benefits the holder it was made for.
    ///
    /// `date` is the email's Date header, byte for byte.
    pub fn claim(
        env: Env,
        id: BytesN<32>,
        milestone: u32,
        nullifier: U256,
        date: Bytes,
        proof: Proof,
    ) -> Result<(), Error> {
        let (record, terms) = load_open(&env, &id, milestone)?;
        let payment = &record.payment;
        if env.ledger().timestamp() >= terms.claim_by {
            return Err(Error::Expired);
        }
        // Without this, `nullifier + order` would pass as a different email.
        if nullifier >= U256::from_be_bytes(&env, &Bytes::from_array(&env, &FIELD_ORDER)) {
            return Err(Error::InvalidNullifier);
        }
        let sent_at = read_date(&date)?;
        if sent_at < record.created_at {
            return Err(Error::EmailTooEarly);
        }
        if sent_at >= terms.email_by {
            return Err(Error::EmailTooLate);
        }
        let used = DataKey::UsedEmail(payment.payer.clone(), nullifier.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::EmailAlreadyUsed);
        }

        // The contract builds every public signal itself, in the order the
        // circuit declares them. Only the nullifier and the date come from outside.
        let mut public = Vec::new(&env);
        public.push_back(Bn254Fr::from_u256(payment.sender_key_hash.clone()));
        public.push_back(Bn254Fr::from_u256(nullifier));
        push_text(&env, &terms.subject, SUBJECT_CHUNKS, &mut public);
        push_text(&env, &payment.sender, SENDER_CHUNKS, &mut public);
        push_text(&env, &date, DATE_CHUNKS, &mut public);
        public.push_back(claimant_signal(&env, &payment.holder));

        let vk: VerifyingKey = env.storage().instance().get(&DataKey::VerifyingKey).unwrap();
        if !groth16::verify(&env, &vk, &proof, &public) {
            return Err(Error::InvalidProof);
        }

        env.storage().persistent().set(&used, &id);
        let holder = payment.holder.clone();
        settle(&env, &id, milestone, record, Status::Paid, &holder);
        Claimed { id, milestone }.publish(&env);
        Ok(())
    }

    /// Returns an expired milestone to the payer. Anyone may call it.
    pub fn refund(env: Env, id: BytesN<32>, milestone: u32) -> Result<(), Error> {
        let (record, terms) = load_open(&env, &id, milestone)?;
        if env.ledger().timestamp() < terms.claim_by {
            return Err(Error::NotExpired);
        }
        let payer = record.payment.payer.clone();
        settle(&env, &id, milestone, record, Status::Refunded, &payer);
        Refunded { id, milestone }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Result<Record, Error> {
        load(&env, &id)
    }
}

/// Checks the milestones of a new payment and adds up their amounts.
fn check_milestones(milestones: &Vec<Milestone>, now: u64) -> Result<i128, Error> {
    if milestones.is_empty() || milestones.len() > MAX_MILESTONES {
        return Err(Error::InvalidMilestones);
    }
    let mut total = 0i128;
    for (i, Milestone { amount, subject, email_by, claim_by }) in (0u32..).zip(milestones) {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        total = total.checked_add(amount).ok_or(Error::InvalidAmount)?;
        if email_by <= now || claim_by < email_by {
            return Err(Error::InvalidExpiry);
        }
        if subject.is_empty() || subject.len() > CHUNK_LEN * SUBJECT_CHUNKS {
            return Err(Error::InvalidSubject);
        }
        // With two alike, the holder would choose which one an email releases.
        if milestones.iter().skip(i as usize + 1).any(|other| other.subject == subject) {
            return Err(Error::InvalidSubject);
        }
    }
    Ok(total)
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Record, Error> {
    env.storage().persistent().get(&DataKey::Payment(id.clone())).ok_or(Error::NotFound)
}

fn load_open(env: &Env, id: &BytesN<32>, milestone: u32) -> Result<(Record, Milestone), Error> {
    let record = load(env, id)?;
    let terms = record.payment.milestones.get(milestone).ok_or(Error::NotFound)?;
    if record.outcomes.get(milestone).ok_or(Error::NotFound)?.status != Status::Open {
        return Err(Error::Closed);
    }
    Ok((record, terms))
}

/// Closes a milestone and sends its money. The status changes first, so the
/// money can only leave once.
fn settle(env: &Env, id: &BytesN<32>, milestone: u32, mut record: Record, status: Status, to: &Address) {
    record.outcomes.set(milestone, Outcome { status, at: env.ledger().timestamp() });
    env.storage().persistent().set(&DataKey::Payment(id.clone()), &record);
    let Payment { token, milestones, .. } = record.payment;
    let amount = milestones.get_unchecked(milestone).amount;
    TokenClient::new(env, &token).transfer(&env.current_contract_address(), to, &amount);
}

fn read_date(date: &Bytes) -> Result<u64, Error> {
    let mut text = [0u8; date::MAX_LEN];
    let text = text.get_mut(..date.len() as usize).ok_or(Error::InvalidDate)?;
    date.copy_into_slice(text);
    date::parse(text).ok_or(Error::InvalidDate)
}

/// Same packing as the circuit's `PackBytes`: 31 bytes per signal, little endian.
fn push_text(env: &Env, text: &Bytes, chunks: u32, out: &mut Vec<Bn254Fr>) {
    for chunk in 0..chunks {
        let mut be = [0u8; 32];
        for i in 0..CHUNK_LEN {
            if let Some(byte) = text.get(chunk * CHUNK_LEN + i) {
                be[(31 - i) as usize] = byte;
            }
        }
        out.push_back(Bn254Fr::from_bytes(BytesN::from_array(env, &be)));
    }
}

/// First 31 bytes of the address hash, so it always fits in the field.
fn claimant_signal(env: &Env, holder: &Address) -> Bn254Fr {
    let hash = env.crypto().sha256(&holder.to_xdr(env)).to_array();
    let mut be = [0u8; 32];
    be[1..].copy_from_slice(&hash[..31]);
    Bn254Fr::from_bytes(BytesN::from_array(env, &be))
}
