#![no_std]
//! We Regret: covers that are claimed with a signed email.
//!
//! A rule names a sender (by the hash of its DKIM key) and the Subject it must
//! write. A cover fills in the holder's reference. To claim, the holder proves
//! in zero knowledge that the sender signed exactly that Subject.
//!
//! Feasibility stage: claims are recorded, no funds move yet.

mod groth16;
#[cfg(test)]
mod test;

use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, contract, contracterror, contractevent, contractimpl,
    contracttype, crypto::bn254::Bn254Fr, xdr::ToXdr,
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
    AlreadyClaimed = 4,
    EmailAlreadyUsed = 5,
    InvalidNullifier = 6,
    InvalidProof = 7,
}

/// The expected Subject is `prefix + reference + suffix`, compared in full.
#[contracttype]
#[derive(Clone)]
pub struct Rule {
    pub sender_key_hash: U256,
    pub prefix: Bytes,
    pub suffix: Bytes,
}

#[contracttype]
#[derive(Clone)]
pub struct Cover {
    pub holder: Address,
    pub rule_id: u32,
    pub reference: Bytes,
    pub claimed: bool,
}

#[contracttype]
enum DataKey {
    Admin,
    VerifyingKey,
    RuleCount,
    CoverCount,
    Rule(u32),
    Cover(u32),
    UsedEmail(U256),
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub cover_id: u32,
    #[topic]
    pub holder: Address,
}

#[contract]
pub struct WeRegret;

#[contractimpl]
impl WeRegret {
    pub fn __constructor(env: Env, admin: Address, verifying_key: VerifyingKey) {
        let store = env.storage().instance();
        store.set(&DataKey::Admin, &admin);
        store.set(&DataKey::VerifyingKey, &verifying_key);
    }

    /// Adds a kind of email that can be claimed on. Admin only.
    pub fn add_rule(env: Env, rule: Rule) -> Result<u32, Error> {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        if rule.prefix.len() + rule.suffix.len() >= MAX_SUBJECT {
            return Err(Error::SubjectTooLong);
        }
        let id = next_id(&env, &DataKey::RuleCount);
        env.storage().persistent().set(&DataKey::Rule(id), &rule);
        Ok(id)
    }

    pub fn open_cover(
        env: Env,
        holder: Address,
        rule_id: u32,
        reference: Bytes,
    ) -> Result<u32, Error> {
        holder.require_auth();
        let rule = load_rule(&env, rule_id)?;
        if expected_subject(&rule, &reference).len() > MAX_SUBJECT {
            return Err(Error::SubjectTooLong);
        }
        let id = next_id(&env, &DataKey::CoverCount);
        let cover = Cover { holder, rule_id, reference, claimed: false };
        env.storage().persistent().set(&DataKey::Cover(id), &cover);
        Ok(id)
    }

    /// Anyone may submit the proof: it only ever benefits the cover's holder.
    pub fn claim(env: Env, cover_id: u32, nullifier: U256, proof: Proof) -> Result<(), Error> {
        let mut cover = load_cover(&env, cover_id)?;
        if cover.claimed {
            return Err(Error::AlreadyClaimed);
        }
        // Without this, `nullifier + order` would pass as a different email.
        if nullifier >= U256::from_be_bytes(&env, &Bytes::from_array(&env, &FIELD_ORDER)) {
            return Err(Error::InvalidNullifier);
        }
        let used = DataKey::UsedEmail(nullifier.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::EmailAlreadyUsed);
        }

        // The contract builds every public signal itself except the nullifier,
        // in the order the circuit declares them.
        let rule = load_rule(&env, cover.rule_id)?;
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
        cover.claimed = true;
        env.storage().persistent().set(&DataKey::Cover(cover_id), &cover);
        Claimed { cover_id, holder: cover.holder }.publish(&env);
        Ok(())
    }

    pub fn get_rule(env: Env, rule_id: u32) -> Result<Rule, Error> {
        load_rule(&env, rule_id)
    }

    pub fn get_cover(env: Env, cover_id: u32) -> Result<Cover, Error> {
        load_cover(&env, cover_id)
    }
}

fn next_id(env: &Env, counter: &DataKey) -> u32 {
    let id: u32 = env.storage().instance().get(counter).unwrap_or(0);
    env.storage().instance().set(counter, &(id + 1));
    id
}

fn load_rule(env: &Env, id: u32) -> Result<Rule, Error> {
    env.storage().persistent().get(&DataKey::Rule(id)).ok_or(Error::RuleNotFound)
}

fn load_cover(env: &Env, id: u32) -> Result<Cover, Error> {
    env.storage().persistent().get(&DataKey::Cover(id)).ok_or(Error::CoverNotFound)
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
