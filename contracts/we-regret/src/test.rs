extern crate std;

use serde_json::Value;
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr,
};
use std::{rc::Rc, string::String};

use crate::{Error, FIELD_ORDER, Proof, Rule, Status, VerifyingKey, WeRegret, WeRegretClient};

// Real proofs, made from the emails in circuits/fixtures.
const VK: &str = include_str!("../../../circuits/fixtures/verifying_key.json");
const FLIGHT: &str = include_str!("../../../circuits/fixtures/flight.claim.json");
const CONCERT: &str = include_str!("../../../circuits/fixtures/concert.claim.json");

fn json(s: &str) -> Value {
    serde_json::from_str(s).unwrap()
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
    text(v).bytes().fold(U256::from_u32(env, 0), |acc, d| {
        acc.mul(&ten).add(&U256::from_u32(env, (d - b'0') as u32))
    })
}
fn bytes(env: &Env, s: &str) -> Bytes {
    Bytes::from_slice(env, s.as_bytes())
}

/// The proofs are bound to a real account, and an account has to exist before it
/// can hold a token.
fn create_account(env: &Env, address: &Address) {
    let xdr::ScAddress::Account(account_id) = address.into() else { panic!("not an account") };
    let key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount { account_id: account_id.clone() });
    let entry = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id,
            balance: 1_000_000_000,
            seq_num: xdr::SequenceNumber(0),
            num_sub_entries: 0,
            inflation_dest: None,
            flags: 0,
            home_domain: Default::default(),
            thresholds: xdr::Thresholds([1; 4]),
            signers: Default::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    };
    env.host().add_ledger_entry(&Rc::new(key), &Rc::new(entry), None).unwrap();
}

/// What a payer writes in a rule, and the holder's proof for it.
struct Claim {
    holder: Address,
    nullifier: U256,
    proof: Proof,
    sender_key_hash: U256,
    prefix: Bytes,
    suffix: Bytes,
    reference: String,
}

fn load(env: &Env, source: &str) -> Claim {
    let v = json(source);
    Claim {
        holder: Address::from_str(env, text(&v["claimant"])),
        nullifier: u256(env, &v["nullifier"]),
        proof: Proof {
            a: g1(env, &v["proof"]["a"]),
            b: g2(env, &v["proof"]["b"]),
            c: g1(env, &v["proof"]["c"]),
        },
        sender_key_hash: u256(env, &v["senderKeyHash"]),
        prefix: bytes(env, text(&v["prefix"])),
        suffix: bytes(env, text(&v["suffix"])),
        reference: text(&v["reference"]).into(),
    }
}

const PAYOUT: i128 = 50;
const FUNDS: i128 = 120; // enough for two covers
const EXPIRY: u64 = 1_000;

struct Setup {
    env: Env,
    client: WeRegretClient<'static>,
    token: TokenClient<'static>,
    payer: Address,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let v = json(VK);
        let mut ic = Vec::new(&env);
        for point in v["ic"].as_array().unwrap() {
            ic.push_back(g1(&env, point));
        }
        let vk = VerifyingKey {
            alpha: g1(&env, &v["alpha"]),
            beta: g2(&env, &v["beta"]),
            gamma: g2(&env, &v["gamma"]),
            delta: g2(&env, &v["delta"]),
            ic,
        };
        let client = WeRegretClient::new(&env, &env.register(WeRegret, (vk,)));
        let asset = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        let setup =
            Setup { token: TokenClient::new(&env, &asset), payer: Address::generate(&env), client, env };
        setup.asset().mint(&setup.payer, &FUNDS);
        setup
    }

    fn asset(&self) -> StellarAssetClient<'static> {
        StellarAssetClient::new(&self.env, &self.token.address)
    }

    /// Lets the holder receive the token, as a wallet does with a trustline.
    fn accept_token(&self, holder: &Address) {
        create_account(&self.env, holder);
        self.asset().trust(holder);
    }

    fn rule_from(&self, c: &Claim, payer: &Address, payout: i128) -> Rule {
        Rule {
            payer: payer.clone(),
            token: self.token.address.clone(),
            payout,
            sender_key_hash: c.sender_key_hash.clone(),
            prefix: c.prefix.clone(),
            suffix: c.suffix.clone(),
        }
    }

    fn rule(&self, c: &Claim) -> BytesN<32> {
        self.client.create_rule(&self.rule_from(c, &self.payer, PAYOUT))
    }

    fn cover(&self, rule: &BytesN<32>, holder: &Address, reference: &str) -> BytesN<32> {
        self.client.open_cover(rule, holder, &bytes(&self.env, reference), &EXPIRY)
    }

    /// Balances of the payer, the contract and `holder`.
    fn balances(&self, holder: &Address) -> [i128; 3] {
        [&self.payer, &self.client.address, holder].map(|a| self.token.balance(a))
    }

    fn claim_error(&self, cover: &BytesN<32>, nullifier: &U256, proof: &Proof) -> Error {
        self.client.try_claim(cover, nullifier, proof).unwrap_err().unwrap()
    }
}

#[test]
fn genuine_email_pays_the_holder_once() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    s.accept_token(&c.holder);
    let rule = s.rule(&c);
    let id = s.cover(&rule, &c.holder, &c.reference);
    assert_eq!(s.balances(&c.holder), [FUNDS - PAYOUT, PAYOUT, 0]);

    s.client.claim(&id, &c.nullifier, &c.proof);
    assert_eq!(s.client.get_cover(&id).status, Status::Paid);
    assert_eq!(s.balances(&c.holder), [FUNDS - PAYOUT, 0, PAYOUT]);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::CoverClosed);

    // A second cover for the same thing needs a second email.
    let reference = bytes(&s.env, &c.reference);
    let second = s.client.open_cover(&rule, &c.holder, &reference, &(EXPIRY + 1));
    assert_eq!(s.claim_error(&second, &c.nullifier, &c.proof), Error::EmailAlreadyUsed);
    assert_eq!(s.balances(&c.holder), [FUNDS - 2 * PAYOUT, PAYOUT, PAYOUT]);
}

#[test]
fn a_failed_payment_leaves_the_claim_open() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let id = s.cover(&s.rule(&c), &c.holder, &c.reference);
    // The holder does not accept the token yet, so the transfer fails.
    assert!(s.client.try_claim(&id, &c.nullifier, &c.proof).is_err());
    assert_eq!(s.client.get_cover(&id).status, Status::Open);

    s.accept_token(&c.holder);
    s.client.claim(&id, &c.nullifier, &c.proof);
    assert_eq!(s.token.balance(&c.holder), PAYOUT);
}

#[test]
fn a_paid_cover_cannot_be_opened_again() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    s.accept_token(&c.holder);
    let rule = s.rule(&c);
    let id = s.cover(&rule, &c.holder, &c.reference);
    s.client.claim(&id, &c.nullifier, &c.proof);

    assert_eq!(s.rule(&c), rule); // creating a rule twice is harmless
    let reference = bytes(&s.env, &c.reference);
    let again = s.client.try_open_cover(&rule, &c.holder, &reference, &EXPIRY);
    assert_eq!(again, Err(Ok(Error::CoverExists)));
    assert_eq!(s.client.get_cover(&id).status, Status::Paid);
}

#[test]
fn ids_do_not_depend_on_what_others_do() {
    let [first, second] = [Setup::new(), Setup::new()].map(|s| {
        let c = load(&s.env, FLIGHT);
        (s, c)
    });
    let (s, c) = &second;
    s.client.create_rule(&s.rule_from(c, &Address::generate(&s.env), 1)); // another payer
    assert_eq!(first.0.rule(&first.1).to_array(), s.rule(c).to_array());
}

#[test]
fn a_new_kind_of_email_only_needs_a_rule() {
    let s = Setup::new();
    s.accept_token(&load(&s.env, FLIGHT).holder);
    for source in [FLIGHT, CONCERT] {
        let c = load(&s.env, source);
        let id = s.cover(&s.rule(&c), &c.holder, &c.reference);
        s.client.claim(&id, &c.nullifier, &c.proof);
        assert_eq!(s.client.get_cover(&id).status, Status::Paid);
    }
}

#[test]
fn a_stranger_cannot_burn_an_email_with_their_own_rule() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    s.accept_token(&c.holder);
    let real = s.cover(&s.rule(&c), &c.holder, &c.reference);

    let stranger = Address::generate(&s.env);
    s.asset().mint(&stranger, &1);
    let dust_rule = s.client.create_rule(&s.rule_from(&c, &stranger, 1));
    let dust = s.cover(&dust_rule, &c.holder, &c.reference);
    s.client.claim(&dust, &c.nullifier, &c.proof);

    s.client.claim(&real, &c.nullifier, &c.proof);
    assert_eq!(s.balances(&c.holder), [FUNDS - PAYOUT, 0, 1 + PAYOUT]);
}

#[test]
fn only_the_payer_opens_covers() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let rule = s.rule(&c);
    s.cover(&rule, &c.holder, &c.reference);
    let signers: std::vec::Vec<_> = s.env.auths().into_iter().map(|(who, _)| who).collect();
    assert_eq!(signers, [s.payer.clone()]);

    s.env.set_auths(&[]);
    let reference = bytes(&s.env, &c.reference);
    assert!(s.client.try_open_cover(&rule, &c.holder, &reference, &EXPIRY).is_err());
}

#[test]
fn a_cover_needs_its_full_payout() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let rule = s.client.create_rule(&s.rule_from(&c, &s.payer, FUNDS + 1));
    let reference = bytes(&s.env, &c.reference);
    assert!(s.client.try_open_cover(&rule, &c.holder, &reference, &EXPIRY).is_err());
    assert_eq!(s.token.balance(&s.client.address), 0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn an_expired_cover_goes_back_to_the_payer() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    s.accept_token(&c.holder);
    let id = s.cover(&s.rule(&c), &c.holder, &c.reference);

    s.env.ledger().set_timestamp(EXPIRY - 1);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::CoverNotExpired)));

    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::CoverExpired);
    s.client.refund(&id);
    assert_eq!(s.client.get_cover(&id).status, Status::Refunded);
    assert_eq!(s.balances(&c.holder), [FUNDS, 0, 0]);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::CoverClosed)));
}

#[test]
fn a_paid_cover_cannot_be_refunded() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    s.accept_token(&c.holder);
    let id = s.cover(&s.rule(&c), &c.holder, &c.reference);
    s.env.ledger().set_timestamp(EXPIRY - 1);
    s.client.claim(&id, &c.nullifier, &c.proof);
    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::CoverClosed)));
}

#[test]
fn invalid_rules_and_covers_are_rejected() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    for payout in [0, -1] {
        let rule = s.rule_from(&c, &s.payer, payout);
        assert_eq!(s.client.try_create_rule(&rule), Err(Ok(Error::InvalidPayout)));
    }
    let long = bytes(&s.env, &"x".repeat(124));
    let mut rule = s.rule_from(&c, &s.payer, PAYOUT);
    rule.prefix = long.clone();
    assert_eq!(s.client.try_create_rule(&rule), Err(Ok(Error::SubjectTooLong)));

    let id = s.rule(&c);
    let open = |reference: &Bytes, expiry: u64| {
        s.client.try_open_cover(&id, &c.holder, reference, &expiry).unwrap_err().unwrap()
    };
    assert_eq!(open(&long, EXPIRY), Error::SubjectTooLong);
    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(open(&bytes(&s.env, &c.reference), EXPIRY), Error::InvalidExpiry);
}

#[test]
fn another_reference_is_rejected() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let id = s.cover(&s.rule(&c), &c.holder, "WR999 on 2026-12-28");
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::InvalidProof);
}

#[test]
fn a_copied_proof_is_useless_to_someone_else() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let id = s.cover(&s.rule(&c), &Address::generate(&s.env), &c.reference);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::InvalidProof);
}

#[test]
fn another_sender_is_rejected() {
    let s = Setup::new();
    let mut c = load(&s.env, FLIGHT);
    c.sender_key_hash = load(&s.env, CONCERT).sender_key_hash;
    let id = s.cover(&s.rule(&c), &c.holder, &c.reference);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::InvalidProof);
}

#[test]
fn altered_proofs_and_nullifiers_are_rejected() {
    let s = Setup::new();
    let c = load(&s.env, FLIGHT);
    let id = s.cover(&s.rule(&c), &c.holder, &c.reference);

    // Valid curve points, wrong proof.
    let swapped = Proof { a: c.proof.c.clone(), b: c.proof.b.clone(), c: c.proof.a.clone() };
    assert_eq!(s.claim_error(&id, &c.nullifier, &swapped), Error::InvalidProof);

    let one = U256::from_u32(&s.env, 1);
    assert_eq!(s.claim_error(&id, &c.nullifier.add(&one), &c.proof), Error::InvalidProof);

    // Same field element, different integer: would let one email be used twice.
    let order = U256::from_be_bytes(&s.env, &Bytes::from_array(&s.env, &FIELD_ORDER));
    assert_eq!(s.claim_error(&id, &c.nullifier.add(&order), &c.proof), Error::InvalidNullifier);
}
