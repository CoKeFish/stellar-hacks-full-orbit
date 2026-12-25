#![no_std]
//! Approves the milestones of a Trustless Work escrow with a signed email.
//!
//! Trustless Work holds the money. Its escrows name the addresses that approve
//! and release, and those people need a wallet. An escrow that names this
//! contract instead lets a person do it with an email: the admin of the escrow
//! says who, once, and then an email from them with the Subject
//! `Approve milestone 1 of <escrow>` approves that milestone and releases it.
//!
//! The Subject names the escrow and the milestone, so an email cannot approve
//! anything else, and Trustless Work accepts each approval once.
//!
//! This contract never holds money and has no admin of its own. It works with
//! the multi-release escrows of Trustless Work V2.

mod trustless_work;
#[cfg(test)]
mod test;

use signed_email::{Email, Rejection, Subject, VerifyingKey, are_signers};
use soroban_sdk::{Address, Bytes, Env, String, U256, Vec, contract, contracterror, contractevent, contractimpl, contracttype, vec};
use trustless_work::EscrowClient;

/// Trustless Work allows 50 milestones, so two digits are enough.
const MAX_MILESTONES: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Nobody said yet who approves this escrow.
    NotFound = 1,
    /// Who approves an escrow never changes.
    AlreadyExists = 2,
    /// The escrow does not name this contract as approver and release signer.
    NotNamed = 3,
    /// Without one to `signed_email::MAX_SIGNERS` fingerprints of who approves.
    InvalidApprover = 4,
    InvalidMilestone = 5,
    InvalidNullifier = 6,
    InvalidProof = 7,
    /// The email is not from the person who approves.
    UnknownSigner = 8,
}

#[contracttype]
enum DataKey {
    VerifyingKey,
    /// Where Trustless Work gets its fee.
    FeeAddress,
    /// The fingerprints of who approves, by the address of the escrow.
    Approver(Address),
}

#[contractevent]
pub struct ApproverSet {
    #[topic]
    pub escrow: Address,
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub escrow: Address,
    pub milestone: u32,
}

#[contract]
pub struct Approver;

#[contractimpl]
impl Approver {
    /// On testnet, whoever releases tells Trustless Work where its fee goes.
    /// Here it is fixed, so nobody who sends an email can keep it.
    pub fn __constructor(env: Env, verifying_key: VerifyingKey, fee_address: Address) {
        env.storage().instance().set(&DataKey::VerifyingKey, &verifying_key);
        env.storage().instance().set(&DataKey::FeeAddress, &fee_address);
    }

    /// Says who approves an escrow, by the fingerprints of their email address.
    /// Only its admin can, and only once: whoever pays can check it first.
    pub fn set_approver(env: Env, escrow: Address, approver: Vec<U256>) -> Result<(), Error> {
        let key = DataKey::Approver(escrow.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        if !are_signers(&env, &approver) {
            return Err(Error::InvalidApprover);
        }
        let roles = EscrowClient::new(&env, &escrow).get_escrow().roles;
        roles.admin.require_auth();
        let this = env.current_contract_address();
        if !roles.approvers.contains(&this) || !roles.release_signers.contains(&this) {
            return Err(Error::NotNamed);
        }
        env.storage().persistent().set(&key, &approver);
        ApproverSet { escrow }.publish(&env);
        Ok(())
    }

    /// Approves a milestone and releases its money to whoever the escrow says.
    /// Anyone may submit the email: it can only do what its Subject says.
    pub fn approve(env: Env, escrow: Address, milestone: u32, email: Email) -> Result<(), Error> {
        let signers = Self::get_approver(env.clone(), escrow.clone())?;
        let subject = Subject::Shown(approval_subject(&env, &escrow, milestone)?);
        let vk: VerifyingKey = env.storage().instance().get(&DataKey::VerifyingKey).unwrap();
        signed_email::check(&env, &vk, &signers, subject, &email, &escrow).map_err(|reason| match reason {
            Rejection::UnknownSigner => Error::UnknownSigner,
            Rejection::InvalidNullifier => Error::InvalidNullifier,
            Rejection::InvalidProof => Error::InvalidProof,
        })?;
        let fee_address: Address = env.storage().instance().get(&DataKey::FeeAddress).unwrap();
        EscrowClient::new(&env, &escrow).approve_and_release_milestones(
            &env.current_contract_address(),
            &fee_address,
            &vec![&env, milestone],
        );
        Approved { escrow, milestone }.publish(&env);
        Ok(())
    }

    pub fn get_approver(env: Env, escrow: Address) -> Result<Vec<U256>, Error> {
        env.storage().persistent().get(&DataKey::Approver(escrow)).ok_or(Error::NotFound)
    }
}

/// `Approve milestone 1 of C…`. People count from one, and Trustless Work from zero.
fn approval_subject(env: &Env, escrow: &Address, milestone: u32) -> Result<Bytes, Error> {
    if milestone >= MAX_MILESTONES {
        return Err(Error::InvalidMilestone);
    }
    let mut subject = Bytes::from_slice(env, b"Approve milestone ");
    let number = milestone + 1;
    if number >= 10 {
        subject.push_back(b'0' + (number / 10) as u8);
    }
    subject.push_back(b'0' + (number % 10) as u8);
    subject.append(&Bytes::from_slice(env, b" of "));
    let address: String = escrow.to_string();
    subject.append(&address.to_bytes());
    Ok(subject)
}
