extern crate std;

use serde_json::Value;
use signed_email::{Email, MAX_SIGNERS, Proof, VerifyingKey};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, IntoVal, String, U256, Vec, contract, contracterror, contractimpl, symbol_short,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation},
    vec,
};

use crate::{
    Approver, ApproverClient, Error, MAX_MILESTONES, approval_subject,
    trustless_work::{Approvals, Dispute, Escrow, Milestone, Roles, Trustline},
};

// A real proof about the email that approved the first milestone of an escrow
// of Trustless Work on testnet: circuits/scripts/trustless-work.mjs.
const VK: &str = include_str!("../../../circuits/fixtures/verifying_key.json");
const APPROVAL: &str = include_str!("../../../circuits/fixtures/approval.claim.json");

/// Stands in for Trustless Work, with the rules that matter here.
#[contract]
struct TrustlessWork;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
enum Refusal {
    MissingRole = 50,
    AlreadyReleased = 40,
    InDispute = 6,
}

#[contractimpl]
impl TrustlessWork {
    pub fn __constructor(env: Env, escrow: Escrow) {
        env.storage().instance().set(&symbol_short!("escrow"), &escrow);
    }

    pub fn get_escrow(env: Env) -> Escrow {
        env.storage().instance().get(&symbol_short!("escrow")).unwrap()
    }

    pub fn approve_and_release_milestones(
        env: Env,
        signer: Address,
        trustless_work_address: Address,
        milestone_indices: Vec<u32>,
    ) -> Result<(), Refusal> {
        signer.require_auth();
        let mut escrow = Self::get_escrow(env.clone());
        if !escrow.roles.approvers.contains(&signer) || !escrow.roles.release_signers.contains(&signer) {
            return Err(Refusal::MissingRole);
        }
        for index in milestone_indices {
            let mut milestone = escrow.milestones.get(index).unwrap();
            if milestone.dispute.is_disputed {
                return Err(Refusal::InDispute);
            }
            if milestone.released {
                return Err(Refusal::AlreadyReleased);
            }
            milestone.released = true;
            escrow.milestones.set(index, milestone);
        }
        env.storage().instance().set(&symbol_short!("escrow"), &escrow);
        env.storage().instance().set(&symbol_short!("fee"), &trustless_work_address);
        Ok(())
    }

    pub fn dispute(env: Env, milestone: u32) {
        let mut escrow = Self::get_escrow(env.clone());
        let mut disputed = escrow.milestones.get(milestone).unwrap();
        disputed.dispute.is_disputed = true;
        escrow.milestones.set(milestone, disputed);
        env.storage().instance().set(&symbol_short!("escrow"), &escrow);
    }

    pub fn fee_address(env: Env) -> Address {
        env.storage().instance().get(&symbol_short!("fee")).unwrap()
    }
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap()
}
fn g1(env: &Env, v: &Value) -> Bn254G1Affine {
    let mut b = [0u8; 64];
    hex::decode_to_slice(text(v), &mut b).unwrap();
    Bn254G1Affine::from_bytes(BytesN::from_array(env, &b))
}
fn g2(env: &Env, v: &Value) -> Bn254G2Affine {
    let mut b = [0u8; 128];
    hex::decode_to_slice(text(v), &mut b).unwrap();
    Bn254G2Affine::from_bytes(BytesN::from_array(env, &b))
}
fn u256(env: &Env, v: &Value) -> U256 {
    let ten = U256::from_u32(env, 10);
    text(v).bytes().fold(U256::from_u32(env, 0), |all, digit| {
        all.mul(&ten).add(&U256::from_u32(env, (digit - b'0') as u32))
    })
}

struct Setup {
    env: Env,
    client: ApproverClient<'static>,
    /// The address that the email names.
    escrow: Address,
    admin: Address,
    fee_address: Address,
    email: Email,
}

impl Setup {
    /// An escrow of Trustless Work that names Postpaid, and nobody approves yet.
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let (key, claim): (Value, Value) = (serde_json::from_str(VK).unwrap(), serde_json::from_str(APPROVAL).unwrap());
        let mut ic = Vec::new(&env);
        for point in key["ic"].as_array().unwrap() {
            ic.push_back(g1(&env, point));
        }
        let verifying_key = VerifyingKey {
            alpha: g1(&env, &key["alpha"]),
            beta: g2(&env, &key["beta"]),
            gamma: g2(&env, &key["gamma"]),
            delta: g2(&env, &key["delta"]),
            ic,
        };
        let proof = Proof {
            a: g1(&env, &claim["proof"]["a"]),
            b: g2(&env, &claim["proof"]["b"]),
            c: g1(&env, &claim["proof"]["c"]),
        };
        let email = Email {
            signer: u256(&env, &claim["signer"]),
            nullifier: u256(&env, &claim["nullifier"]),
            date: Bytes::from_slice(&env, text(&claim["date"]).as_bytes()),
            proof,
        };
        let fee_address = Address::generate(&env);
        let client = ApproverClient::new(&env, &env.register(Approver, (verifying_key, fee_address.clone())));
        let escrow = Address::from_str(&env, text(&claim["claimant"]));
        let setup = Setup { admin: Address::generate(&env), escrow, fee_address, email, client, env };
        setup.create(&setup.escrow, |_| {});
        setup
    }

    /// Creates an escrow of Trustless Work at an address.
    fn create(&self, address: &Address, change: impl FnOnce(&mut Roles)) {
        let (env, empty) = (&self.env, String::from_str(&self.env, ""));
        let postpaid = vec![env, self.client.address.clone()];
        let receiver = Address::generate(env);
        let milestone = Milestone {
            description: empty.clone(),
            status: empty.clone(),
            evidence: empty.clone(),
            approvals: Approvals { target: 1, approval_count: 0, approved_by: vec![env] },
            amount: 50,
            dispute: Dispute { is_disputed: false, reason: empty.clone(), resolved: false },
            released: false,
            receiver: receiver.clone(),
        };
        let mut roles = Roles {
            approvers: postpaid.clone(),
            service_providers: vec![env, receiver],
            platform: self.admin.clone(),
            release_signers: postpaid,
            dispute_resolvers: vec![env, Address::generate(env)],
            admin: self.admin.clone(),
            observers: vec![env],
        };
        change(&mut roles);
        let escrow = Escrow {
            engagement_id: empty.clone(),
            title: empty.clone(),
            roles,
            description: empty,
            platform_fee: 0,
            milestones: vec![env, milestone.clone(), milestone],
            trustline: Trustline { address: Address::generate(env) },
            receiver_memo: 0,
        };
        env.register_at(address, TrustlessWork, (escrow,));
    }

    fn signers(&self) -> Vec<U256> {
        vec![&self.env, self.email.signer.clone()]
    }

    fn released(&self) -> [bool; 2] {
        let milestones = TrustlessWorkClient::new(&self.env, &self.escrow).get_escrow().milestones;
        [0, 1].map(|index| milestones.get_unchecked(index).released)
    }

    fn set_error(&self, escrow: &Address, approver: &Vec<U256>) -> Error {
        self.client.try_set_approver(escrow, approver).unwrap_err().unwrap()
    }

    fn approve_error(&self, escrow: &Address, milestone: u32, email: &Email) -> Error {
        self.client.try_approve(escrow, &milestone, email).unwrap_err().unwrap()
    }
}

#[test]
fn a_genuine_email_releases_its_milestone_once() {
    let s = Setup::new();
    s.client.set_approver(&s.escrow, &s.signers());
    assert_eq!(s.client.get_approver(&s.escrow), s.signers());

    s.env.set_auths(&[]); // whoever submits it signs nothing
    s.client.approve(&s.escrow, &0, &s.email);
    assert_eq!(s.released(), [true, false]);
    assert_eq!(TrustlessWorkClient::new(&s.env, &s.escrow).fee_address(), s.fee_address);

    assert!(s.client.try_approve(&s.escrow, &0, &s.email).is_err());
}

#[test]
fn an_email_only_approves_the_milestone_and_the_escrow_that_it_names() {
    let s = Setup::new();
    let other = Address::generate(&s.env);
    s.create(&other, |_| {});
    for escrow in [&s.escrow, &other] {
        s.client.set_approver(escrow, &s.signers());
    }
    assert_eq!(s.approve_error(&s.escrow, 1, &s.email), Error::InvalidProof);
    assert_eq!(s.approve_error(&other, 0, &s.email), Error::InvalidProof);
    assert_eq!(s.released(), [false, false]);
}

#[test]
fn only_the_admin_of_the_escrow_says_who_approves() {
    let s = Setup::new();
    s.client.set_approver(&s.escrow, &s.signers());
    let call = AuthorizedFunction::Contract((
        s.client.address.clone(),
        soroban_sdk::Symbol::new(&s.env, "set_approver"),
        (s.escrow.clone(), s.signers()).into_val(&s.env),
    ));
    assert_eq!(s.env.auths(), [(s.admin.clone(), AuthorizedInvocation { function: call, sub_invocations: std::vec![] })]);

    let other = Address::generate(&s.env);
    s.create(&other, |_| {});
    s.env.set_auths(&[]);
    assert!(s.client.try_set_approver(&other, &s.signers()).is_err());
}

#[test]
fn who_approves_never_changes() {
    let s = Setup::new();
    s.client.set_approver(&s.escrow, &s.signers());
    let someone_else = vec![&s.env, U256::from_u32(&s.env, 7)];
    assert_eq!(s.set_error(&s.escrow, &someone_else), Error::AlreadyExists);
    assert_eq!(s.client.get_approver(&s.escrow), s.signers());
}

#[test]
fn an_escrow_has_to_name_postpaid_in_both_roles() {
    let s = Setup::new();
    let someone_else = vec![&s.env, Address::generate(&s.env)];
    let changes: [fn(&mut Roles, Vec<Address>); 2] =
        [|roles, other| roles.approvers = other, |roles, other| roles.release_signers = other];
    for change in changes {
        let address = Address::generate(&s.env);
        s.create(&address, |roles| change(roles, someone_else.clone()));
        assert_eq!(s.set_error(&address, &s.signers()), Error::NotNamed);
    }
}

#[test]
fn an_approver_needs_one_to_eight_fingerprints() {
    let s = Setup::new();
    let mut many = Vec::new(&s.env);
    assert_eq!(s.set_error(&s.escrow, &many), Error::InvalidApprover);
    for i in 0..=MAX_SIGNERS {
        many.push_back(U256::from_u32(&s.env, i));
    }
    assert_eq!(s.set_error(&s.escrow, &many), Error::InvalidApprover);
}

#[test]
fn emails_from_other_people_and_altered_proofs_are_rejected() {
    let s = Setup::new();
    assert_eq!(s.approve_error(&s.escrow, 0, &s.email), Error::NotFound);
    s.client.set_approver(&s.escrow, &s.signers());

    let stranger = Email { signer: U256::from_u32(&s.env, 7), ..s.email.clone() };
    assert_eq!(s.approve_error(&s.escrow, 0, &stranger), Error::UnknownSigner);
    let too_big = Email { nullifier: U256::from_be_bytes(&s.env, &Bytes::from_array(&s.env, &[0xff; 32])), ..s.email.clone() };
    assert_eq!(s.approve_error(&s.escrow, 0, &too_big), Error::InvalidNullifier);
    let later = Email { date: Bytes::from_slice(&s.env, b"Fri, 25 Dec 2099 00:00:00 +0000"), ..s.email.clone() };
    assert_eq!(s.approve_error(&s.escrow, 0, &later), Error::InvalidProof);
    assert_eq!(s.released(), [false, false]);
}

#[test]
fn a_dispute_in_trustless_work_stops_the_approval() {
    let s = Setup::new();
    s.client.set_approver(&s.escrow, &s.signers());
    TrustlessWorkClient::new(&s.env, &s.escrow).dispute(&0);
    assert!(s.client.try_approve(&s.escrow, &0, &s.email).is_err());
    assert_eq!(s.released(), [false, false]);
}

#[test]
fn the_subject_counts_from_one() {
    let env = Env::default();
    let escrow = Address::generate(&env);
    let address = std::string::ToString::to_string(&escrow.to_string());
    for (milestone, number) in [(0, "1"), (8, "9"), (9, "10"), (49, "50")] {
        let subject = std::format!("Approve milestone {number} of {address}");
        assert_eq!(approval_subject(&env, &escrow, milestone), Ok(Bytes::from_slice(&env, subject.as_bytes())));
    }
    assert_eq!(approval_subject(&env, &escrow, MAX_MILESTONES), Err(Error::InvalidMilestone));
}
