#![no_std]
//! We Regret: payments released by a signed email.
//!
//! A payer promises a payment: who gets it, how much, and which email releases
//! it (the sender's address, the hash of the DKIM key that signs for it, and the
//! exact Subject). The money moves into the contract at that moment. To get
//! paid, the holder proves in zero knowledge that such an email exists. If
//! nobody does before the deadline, the money goes back to the payer.
//!
//! There is no admin: nobody can change a payment or move its money elsewhere.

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
}

#[contracttype]
#[derive(Clone)]
pub struct Payment {
    pub payer: Address,
    pub holder: Address,
    pub token: Address,
    /// In the token's smallest unit.
    pub amount: i128,
    /// Address in the From header, byte for byte.
    pub sender: Bytes,
    /// Where the sender publishes its key: `<selector>._domainkey.<domain>`.
    /// The contract cannot read DNS. This lets the holder check the hash.
    pub key_name: String,
    pub sender_key_hash: U256,
    /// The whole Subject, byte for byte.
    pub subject: Bytes,
    /// Ledger time in seconds. Claims end and refunds start at this moment.
    pub expires_at: u64,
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
pub struct Record {
    pub payment: Payment,
    pub status: Status,
}

#[contracttype]
enum DataKey {
    VerifyingKey,
    /// By the hash of the payment. A counter would make payers who write at the
    /// same time fail: a transaction declares the entries it touches before it
    /// knows which number it will get.
    Payment(BytesN<32>),
    /// An email releases one payment per payer. The payer is part of the key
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
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: BytesN<32>,
}

#[contract]
pub struct WeRegret;

#[contractimpl]
impl WeRegret {
    pub fn __constructor(env: Env, verifying_key: VerifyingKey) {
        env.storage().instance().set(&DataKey::VerifyingKey, &verifying_key);
    }

    /// Promises a payment, moves its money into the contract and returns its
    /// id. Anyone can be a payer. Only the payer can promise their own money, so
    /// a holder cannot set up a payment for an email that has already arrived.
    pub fn create(env: Env, payment: Payment) -> Result<BytesN<32>, Error> {
        payment.payer.require_auth();
        if payment.amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if payment.expires_at <= env.ledger().timestamp() {
            return Err(Error::InvalidExpiry);
        }
        if payment.sender.is_empty() || payment.sender.len() > CHUNK_LEN * SENDER_CHUNKS {
            return Err(Error::InvalidSender);
        }
        if payment.subject.is_empty() || payment.subject.len() > CHUNK_LEN * SUBJECT_CHUNKS {
            return Err(Error::InvalidSubject);
        }
        let id = env.crypto().sha256(&payment.clone().to_xdr(&env)).to_bytes();
        let key = DataKey::Payment(id.clone());
        // Never write over a payment: it may already be paid or refunded.
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        let record = Record { payment, status: Status::Open };
        env.storage().persistent().set(&key, &record);
        let Payment { payer, holder, token, amount, .. } = record.payment;
        TokenClient::new(&env, &token).transfer(&payer, env.current_contract_address(), &amount);
        Created { id: id.clone(), payer, holder }.publish(&env);
        Ok(id)
    }

    /// Pays the holder. Anyone may submit the proof: it only ever benefits the
    /// holder it was made for.
    pub fn claim(env: Env, id: BytesN<32>, nullifier: U256, proof: Proof) -> Result<(), Error> {
        let payment = load_open(&env, &id)?;
        if env.ledger().timestamp() >= payment.expires_at {
            return Err(Error::Expired);
        }
        // Without this, `nullifier + order` would pass as a different email.
        if nullifier >= U256::from_be_bytes(&env, &Bytes::from_array(&env, &FIELD_ORDER)) {
            return Err(Error::InvalidNullifier);
        }
        let used = DataKey::UsedEmail(payment.payer.clone(), nullifier.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::EmailAlreadyUsed);
        }

        // The contract builds every public signal itself except the nullifier,
        // in the order the circuit declares them.
        let mut public = Vec::new(&env);
        public.push_back(Bn254Fr::from_u256(payment.sender_key_hash.clone()));
        public.push_back(Bn254Fr::from_u256(nullifier));
        push_text(&env, &payment.subject, SUBJECT_CHUNKS, &mut public);
        push_text(&env, &payment.sender, SENDER_CHUNKS, &mut public);
        public.push_back(claimant_signal(&env, &payment.holder));

        let vk: VerifyingKey = env.storage().instance().get(&DataKey::VerifyingKey).unwrap();
        if !groth16::verify(&env, &vk, &proof, &public) {
            return Err(Error::InvalidProof);
        }

        env.storage().persistent().set(&used, &id);
        let holder = payment.holder.clone();
        settle(&env, &id, payment, Status::Paid, &holder);
        Claimed { id }.publish(&env);
        Ok(())
    }

    /// Returns an expired payment to the payer. Anyone may call it.
    pub fn refund(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let payment = load_open(&env, &id)?;
        if env.ledger().timestamp() < payment.expires_at {
            return Err(Error::NotExpired);
        }
        let payer = payment.payer.clone();
        settle(&env, &id, payment, Status::Refunded, &payer);
        Refunded { id }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Result<Record, Error> {
        load(&env, &id)
    }
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Record, Error> {
    env.storage().persistent().get(&DataKey::Payment(id.clone())).ok_or(Error::NotFound)
}

fn load_open(env: &Env, id: &BytesN<32>) -> Result<Payment, Error> {
    let record = load(env, id)?;
    if record.status != Status::Open {
        return Err(Error::Closed);
    }
    Ok(record.payment)
}

/// Closes a payment and sends its money. The status changes first, so the money
/// can only leave once.
fn settle(env: &Env, id: &BytesN<32>, payment: Payment, status: Status, to: &Address) {
    let token = TokenClient::new(env, &payment.token);
    let amount = payment.amount;
    env.storage().persistent().set(&DataKey::Payment(id.clone()), &Record { payment, status });
    token.transfer(&env.current_contract_address(), to, &amount);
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
