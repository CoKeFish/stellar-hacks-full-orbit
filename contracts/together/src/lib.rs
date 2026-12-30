#![no_std]
//! Deposits in many escrows of Postpaid with one signature.
//!
//! A program that pays many people makes one escrow for each: every one has its
//! own receiver, milestones and dates, and ends on its own. This contract only
//! opens them in the same transaction, so either all of them exist or none does.
//!
//! It never holds money and has no admin. The money goes from the payer to
//! Postpaid, and the payer signs every deposit inside the same authorization.

#[cfg(test)]
mod test;

use soroban_sdk::{Address, BytesN, Env, Val, Vec, contract, contractimpl, contracttype, symbol_short, vec};

#[contracttype]
enum DataKey {
    Postpaid,
}

#[contract]
pub struct Together;

#[contractimpl]
impl Together {
    pub fn __constructor(env: Env, postpaid: Address) {
        env.storage().instance().set(&DataKey::Postpaid, &postpaid);
    }

    /// Calls `deposit` of Postpaid with each escrow, as that function takes it,
    /// and returns their ids in the same order. Postpaid checks each one, and
    /// that `payer` is who pays it.
    pub fn deposit(env: Env, payer: Address, escrows: Vec<Val>) -> Vec<BytesN<32>> {
        // One signature: the authorization of this call includes the deposits.
        payer.require_auth();
        let postpaid: Address = env.storage().instance().get(&DataKey::Postpaid).unwrap();
        let mut ids = Vec::new(&env);
        for escrow in escrows {
            ids.push_back(env.invoke_contract(&postpaid, &symbol_short!("deposit"), vec![&env, escrow]));
        }
        ids
    }
}
