#![no_std]
//! What the contracts share: checking a proof that someone sent an email.
//!
//! The proof says, without showing the email: the holder of this key signed an
//! email from this address, with this Subject and this date, and it is presented
//! for this claimant. The circuit is circuits/src/subject_proof.circom.

mod groth16;

use soroban_sdk::{Address, Bytes, BytesN, Env, U256, Vec, contracttype, crypto::bn254::Bn254Fr, xdr::ToXdr};

pub use groth16::{Proof, VerifyingKey};

/// Must match the circuit: text travels in chunks of 31 bytes.
const CHUNK_LEN: u32 = 31;
const SUBJECT_CHUNKS: u32 = 4;
const DATE_CHUNKS: u32 = 2;

/// A mail service has a few keys at a time, and any of them can sign.
pub const MAX_SIGNERS: u32 = 8;

/// Order of the BN254 scalar field, big endian.
pub const FIELD_ORDER: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

/// What a proof says in the open about an email.
#[contracttype]
#[derive(Clone)]
pub struct Email {
    /// Which of the expected signers sent it.
    pub signer: U256,
    /// Identifies the email without revealing it.
    pub nullifier: U256,
    /// Its Date header, byte for byte.
    pub date: Bytes,
    pub proof: Proof,
}

pub enum Subject {
    /// Only the fingerprint of the Subject is known.
    Hidden(U256),
    /// The email shows its Subject, so the contract can read it. The proof only
    /// covers the first 124 bytes: refuse a longer one before calling `check`.
    Shown(Bytes),
}

/// Why a proof is not good enough.
pub enum Rejection {
    /// The email is not from the person that the contract expects.
    UnknownSigner,
    InvalidNullifier,
    InvalidProof,
}

/// A circuit signal has one form as an integer. Without this, `value + order`
/// would pass as a different email, person or Subject.
pub fn is_signal(env: &Env, value: &U256) -> bool {
    *value < U256::from_be_bytes(env, &Bytes::from_array(env, &FIELD_ORDER))
}

pub fn are_signers(env: &Env, signers: &Vec<U256>) -> bool {
    (1..=MAX_SIGNERS).contains(&signers.len()) && signers.iter().all(|signer| is_signal(env, &signer))
}

/// Checks that one of `signers` sent an email with this Subject and date, and
/// that the proof was made for `claimant`.
pub fn check(env: &Env, vk: &VerifyingKey, signers: &Vec<U256>, subject: Subject, email: &Email, claimant: &Address) -> Result<(), Rejection> {
    if !signers.contains(&email.signer) {
        return Err(Rejection::UnknownSigner);
    }
    if !is_signal(env, &email.nullifier) {
        return Err(Rejection::InvalidNullifier);
    }
    let (fingerprint, text, shown) = match subject {
        Subject::Hidden(fingerprint) => (fingerprint, Bytes::new(env), 0),
        Subject::Shown(text) => (U256::from_u32(env, 0), text, 1),
    };
    // In the order the circuit declares them.
    let mut public = Vec::new(env);
    public.push_back(Bn254Fr::from_u256(email.nullifier.clone()));
    public.push_back(Bn254Fr::from_u256(email.signer.clone()));
    public.push_back(Bn254Fr::from_u256(fingerprint));
    push_text(env, &text, SUBJECT_CHUNKS, &mut public);
    push_text(env, &email.date, DATE_CHUNKS, &mut public);
    public.push_back(claimant_signal(env, claimant));
    public.push_back(Bn254Fr::from_u256(U256::from_u32(env, shown)));
    if groth16::verify(env, vk, &email.proof, &public) { Ok(()) } else { Err(Rejection::InvalidProof) }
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
fn claimant_signal(env: &Env, claimant: &Address) -> Bn254Fr {
    let hash = env.crypto().sha256(&claimant.to_xdr(env)).to_array();
    let mut be = [0u8; 32];
    be[1..].copy_from_slice(&hash[..31]);
    Bn254Fr::from_bytes(BytesN::from_array(env, &be))
}
