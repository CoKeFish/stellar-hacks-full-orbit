#![no_std]
//! We Regret: payments released by a signed email.
//!
//! Anyone can be a payer. A payer creates a rule: which sender (by the hash of
//! its DKIM key) must write which Subject, and how much that pays. The payer
//! then opens covers for specific holders, and each cover is funded up front.
//! To get paid, the holder proves in zero knowledge that the sender signed
//! exactly that Subject. An unclaimed cover goes back to the payer once it
//! expires.
//!
//! There is no admin: nobody can change a rule or move the funds of a cover.
//!
//! Rules and covers are identified by the hash of their content. A counter
//! would make payers who write at the same time fail: a transaction declares
//! the entries it touches before it knows which number it will get.

mod groth16;
#[cfg(test)]
mod test;

use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, contract, contracterror, contractevent, contractimpl,
    contracttype, crypto::bn254::Bn254Fr, token::TokenClient, xdr::ToXdr,
};

pub use groth16::{Proof, VerifyingKey};

/// Must match the circuit: 124 bytes of Subject in chunks of 31.
const CHUNK_LEN: u32 = 31;
const SUBJECT_CHUNKS: u32 = 4;
const MAX_SUBJECT: u32 = CHUNK_LEN * SUBJECT_CHUNKS;

/// Order of the BN254 scalar field, big endian.
const FIELD_ORDER: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    RuleNotFound = 1,
    CoverNotFound = 2,
    SubjectTooLong = 3,
    /// Already paid or refunded.
    CoverClosed = 4,
    EmailAlreadyUsed = 5,
    InvalidNullifier = 6,
    InvalidProof = 7,
    InvalidPayout = 8,
    InvalidExpiry = 9,
    CoverExpired = 10,
    CoverNotExpired = 11,
    CoverExists = 12,
}

/// The expected Subject is `prefix + reference + suffix`, compared in full.
/// Rules never change once created.
#[contracttype]
#[derive(Clone)]
pub struct Rule {
    pub payer: Address,
    pub token: Address,
    /// What each cover pays, in the token's smallest unit.
    pub payout: i128,
    pub sender_key_hash: U256,
    pub prefix: Bytes,
    pub suffix: Bytes,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Paid = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone)]
pub struct Cover {
    pub holder: Address,
    pub rule_id: BytesN<32>,
    pub reference: Bytes,
    /// Ledger time in seconds. Claims end and refunds start at this moment.
    pub expires_at: u64,
    pub status: Status,
}

#[contracttype]
enum DataKey {
    VerifyingKey,
    Rule(BytesN<32>),
    Cover(BytesN<32>),
    /// An email pays once per rule. The rule is part of the key because anyone
    /// can create rules: with a shared list, a stranger could copy a proof into
    /// a worthless cover of their own and burn the holder's email.
    UsedEmail(BytesN<32>, U256),
}

#[contractevent]
pub struct RuleCreated {
    #[topic]
    pub rule_id: BytesN<32>,
    #[topic]
    pub payer: Address,
}

#[contractevent]
pub struct CoverOpened {
    #[topic]
    pub cover_id: BytesN<32>,
    #[topic]
    pub holder: Address,
    pub rule_id: BytesN<32>,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub cover_id: BytesN<32>,
    #[topic]
    pub holder: Address,
    pub payout: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub cover_id: BytesN<32>,
    #[topic]
    pub payer: Address,
    pub payout: i128,
}

#[contract]
pub struct WeRegret;

#[contractimpl]
impl WeRegret {
    pub fn __constructor(env: Env, verifying_key: VerifyingKey) {
        env.storage().instance().set(&DataKey::VerifyingKey, &verifying_key);
    }

    /// Creates a rule and returns its id. Anyone can, as the payer of its
    /// covers. Creating the same rule again changes nothing.
    pub fn create_rule(env: Env, rule: Rule) -> Result<BytesN<32>, Error> {
        rule.payer.require_auth();
        if rule.payout <= 0 {
            return Err(Error::InvalidPayout);
        }
        if rule.prefix.len() + rule.suffix.len() >= MAX_SUBJECT {
            return Err(Error::SubjectTooLong);
        }
        let id = content_id(&env, &rule);
        env.storage().persistent().set(&DataKey::Rule(id.clone()), &rule);
        RuleCreated { rule_id: id.clone(), payer: rule.payer }.publish(&env);
        Ok(id)
    }

    /// Opens a cover and moves its payout from the payer into the contract, so
    /// an open cover can always pay. Only the rule's payer can do it: a holder
    /// cannot cover themselves after the email has arrived.
    pub fn open_cover(
        env: Env,
        rule_id: BytesN<32>,
        holder: Address,
        reference: Bytes,
        expires_at: u64,
    ) -> Result<BytesN<32>, Error> {
        let rule = load_rule(&env, &rule_id)?;
        rule.payer.require_auth();
        if expected_subject(&rule, &reference).len() > MAX_SUBJECT {
            return Err(Error::SubjectTooLong);
        }
        if expires_at <= env.ledger().timestamp() {
            return Err(Error::InvalidExpiry);
        }
        let cover = Cover {
            holder: holder.clone(),
            rule_id: rule_id.clone(),
            reference,
            expires_at,
            status: Status::Open,
        };
        let id = content_id(&env, &cover);
        let key = DataKey::Cover(id.clone());
        // Never write over a cover: it may already be paid or refunded.
        if env.storage().persistent().has(&key) {
            return Err(Error::CoverExists);
        }
        env.storage().persistent().set(&key, &cover);
        TokenClient::new(&env, &rule.token).transfer(
            &rule.payer,
            env.current_contract_address(),
            &rule.payout,
        );
        CoverOpened { cover_id: id.clone(), holder, rule_id }.publish(&env);
        Ok(id)
    }

    /// Pays the cover's holder. Anyone may submit the proof: it only ever
    /// benefits the holder it was made for.
    pub fn claim(
        env: Env,
        cover_id: BytesN<32>,
        nullifier: U256,
        proof: Proof,
    ) -> Result<(), Error> {
        let mut cover = load_open_cover(&env, &cover_id)?;
        if env.ledger().timestamp() >= cover.expires_at {
            return Err(Error::CoverExpired);
        }
        // Without this, `nullifier + order` would pass as a different email.
        if nullifier >= U256::from_be_bytes(&env, &Bytes::from_array(&env, &FIELD_ORDER)) {
            return Err(Error::InvalidNullifier);
        }
        let used = DataKey::UsedEmail(cover.rule_id.clone(), nullifier.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::EmailAlreadyUsed);
        }

        // The contract builds every public signal itself except the nullifier,
        // in the order the circuit declares them.
        let rule = load_rule(&env, &cover.rule_id)?;
        let mut public = Vec::new(&env);
        public.push_back(Bn254Fr::from_u256(rule.sender_key_hash.clone()));
        public.push_back(Bn254Fr::from_u256(nullifier));
        push_subject(&env, &expected_subject(&rule, &cover.reference), &mut public);
        public.push_back(claimant_signal(&env, &cover.holder));

        let vk: VerifyingKey = env.storage().instance().get(&DataKey::VerifyingKey).unwrap();
        if !groth16::verify(&env, &vk, &proof, &public) {
            return Err(Error::InvalidProof);
        }

        env.storage().persistent().set(&used, &cover_id);
        close(&env, &cover_id, &mut cover, Status::Paid);
        pay(&env, &rule, &cover.holder);
        Claimed { cover_id, holder: cover.holder, payout: rule.payout }.publish(&env);
        Ok(())
    }

    /// Returns an expired cover's payout to the payer. Anyone may call it.
    pub fn refund(env: Env, cover_id: BytesN<32>) -> Result<(), Error> {
        let mut cover = load_open_cover(&env, &cover_id)?;
        if env.ledger().timestamp() < cover.expires_at {
            return Err(Error::CoverNotExpired);
        }
        let rule = load_rule(&env, &cover.rule_id)?;
        close(&env, &cover_id, &mut cover, Status::Refunded);
        pay(&env, &rule, &rule.payer);
        Refunded { cover_id, payer: rule.payer, payout: rule.payout }.publish(&env);
        Ok(())
    }

    pub fn get_rule(env: Env, rule_id: BytesN<32>) -> Result<Rule, Error> {
        load_rule(&env, &rule_id)
    }

    pub fn get_cover(env: Env, cover_id: BytesN<32>) -> Result<Cover, Error> {
        load_cover(&env, &cover_id)
    }
}

fn content_id<T: ToXdr + Clone>(env: &Env, value: &T) -> BytesN<32> {
    env.crypto().sha256(&value.clone().to_xdr(env)).to_bytes()
}

fn load_rule(env: &Env, id: &BytesN<32>) -> Result<Rule, Error> {
    env.storage().persistent().get(&DataKey::Rule(id.clone())).ok_or(Error::RuleNotFound)
}

fn load_cover(env: &Env, id: &BytesN<32>) -> Result<Cover, Error> {
    env.storage().persistent().get(&DataKey::Cover(id.clone())).ok_or(Error::CoverNotFound)
}

fn load_open_cover(env: &Env, id: &BytesN<32>) -> Result<Cover, Error> {
    let cover = load_cover(env, id)?;
    if cover.status != Status::Open {
        return Err(Error::CoverClosed);
    }
    Ok(cover)
}

fn close(env: &Env, id: &BytesN<32>, cover: &mut Cover, status: Status) {
    cover.status = status;
    env.storage().persistent().set(&DataKey::Cover(id.clone()), cover);
}

fn pay(env: &Env, rule: &Rule, to: &Address) {
    TokenClient::new(env, &rule.token).transfer(&env.current_contract_address(), to, &rule.payout);
}

fn expected_subject(rule: &Rule, reference: &Bytes) -> Bytes {
    let mut subject = rule.prefix.clone();
    subject.append(reference);
    subject.append(&rule.suffix);
    subject
}

/// Same packing as the circuit's `PackBytes`: 31 bytes per signal, little endian.
fn push_subject(env: &Env, subject: &Bytes, out: &mut Vec<Bn254Fr>) {
    for chunk in 0..SUBJECT_CHUNKS {
        let mut be = [0u8; 32];
        for i in 0..CHUNK_LEN {
            if let Some(byte) = subject.get(chunk * CHUNK_LEN + i) {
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
