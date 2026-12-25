//! The part of a Trustless Work V2 multi-release escrow that this contract
//! uses. It is their interface as published on testnet, not their code:
//! <https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar>

use soroban_sdk::{Address, Env, String, Vec, contractclient, contracttype};

#[contracttype]
#[derive(Clone)]
pub struct Roles {
    pub approvers: Vec<Address>,
    pub service_providers: Vec<Address>,
    pub platform: Address,
    pub release_signers: Vec<Address>,
    pub dispute_resolvers: Vec<Address>,
    pub admin: Address,
    pub observers: Vec<Address>,
}

#[contracttype]
#[derive(Clone)]
pub struct Approvals {
    pub target: u32,
    pub approval_count: u32,
    pub approved_by: Vec<Address>,
}

#[contracttype]
#[derive(Clone)]
pub struct Dispute {
    pub is_disputed: bool,
    pub reason: String,
    pub resolved: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct Milestone {
    pub description: String,
    pub status: String,
    pub evidence: String,
    pub approvals: Approvals,
    pub amount: i128,
    pub dispute: Dispute,
    pub released: bool,
    pub receiver: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Trustline {
    pub address: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Escrow {
    pub engagement_id: String,
    pub title: String,
    pub roles: Roles,
    pub description: String,
    pub platform_fee: u32,
    pub milestones: Vec<Milestone>,
    pub trustline: Trustline,
    pub receiver_memo: u32,
}

#[contractclient(name = "EscrowClient")]
#[allow(dead_code)]
pub trait MultiReleaseEscrow {
    fn get_escrow(env: Env) -> Escrow;
    /// Fails if a milestone was already released, is in dispute or still needs
    /// the approval of someone else.
    fn approve_and_release_milestones(env: Env, signer: Address, trustless_work_address: Address, milestone_indices: Vec<u32>);
}
