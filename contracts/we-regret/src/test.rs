extern crate std;

use serde_json::Value;
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::Address as _,
};
use std::string::String;

use crate::{Error, FIELD_ORDER, Proof, Rule, VerifyingKey, WeRegret, WeRegretClient};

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

struct Claim {
    holder: Address,
    nullifier: U256,
    proof: Proof,
    rule: Rule,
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
        rule: Rule {
            sender_key_hash: u256(env, &v["senderKeyHash"]),
            prefix: bytes(env, text(&v["prefix"])),
            suffix: bytes(env, text(&v["suffix"])),
        },
        reference: text(&v["reference"]).into(),
    }
}

fn setup() -> (Env, WeRegretClient<'static>) {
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
    let id = env.register(WeRegret, (Address::generate(&env), vk));
    let client = WeRegretClient::new(&env, &id);
    (env, client)
}

fn cover(env: &Env, client: &WeRegretClient, c: &Claim, holder: &Address, reference: &str) -> u32 {
    let rule = client.add_rule(&c.rule);
    client.open_cover(holder, &rule, &bytes(env, reference))
}

#[test]
fn genuine_email_is_accepted_once() {
    let (env, client) = setup();
    let c = load(&env, FLIGHT);
    let id = cover(&env, &client, &c, &c.holder, &c.reference);
    client.claim(&id, &c.nullifier, &c.proof);
    assert!(client.get_cover(&id).claimed);
    assert_eq!(client.try_claim(&id, &c.nullifier, &c.proof), Err(Ok(Error::AlreadyClaimed)));

    let second = cover(&env, &client, &c, &c.holder, &c.reference);
    assert_eq!(client.try_claim(&second, &c.nullifier, &c.proof), Err(Ok(Error::EmailAlreadyUsed)));
}

#[test]
fn a_new_kind_of_email_only_needs_a_rule() {
    let (env, client) = setup();
    for source in [FLIGHT, CONCERT] {
        let c = load(&env, source);
        let id = cover(&env, &client, &c, &c.holder, &c.reference);
        client.claim(&id, &c.nullifier, &c.proof);
        assert!(client.get_cover(&id).claimed);
    }
}

#[test]
fn another_flight_is_rejected() {
    let (env, client) = setup();
    let c = load(&env, FLIGHT);
    let id = cover(&env, &client, &c, &c.holder, "WR999 on 2026-12-28");
    assert_eq!(client.try_claim(&id, &c.nullifier, &c.proof), Err(Ok(Error::InvalidProof)));
}

#[test]
fn a_copied_proof_is_useless_to_someone_else() {
    let (env, client) = setup();
    let c = load(&env, FLIGHT);
    let id = cover(&env, &client, &c, &Address::generate(&env), &c.reference);
    assert_eq!(client.try_claim(&id, &c.nullifier, &c.proof), Err(Ok(Error::InvalidProof)));
}

#[test]
fn another_sender_is_rejected() {
    let (env, client) = setup();
    let mut c = load(&env, FLIGHT);
    c.rule.sender_key_hash = load(&env, CONCERT).rule.sender_key_hash;
    let id = cover(&env, &client, &c, &c.holder, &c.reference);
    assert_eq!(client.try_claim(&id, &c.nullifier, &c.proof), Err(Ok(Error::InvalidProof)));
}

#[test]
fn altered_proofs_and_nullifiers_are_rejected() {
    let (env, client) = setup();
    let c = load(&env, FLIGHT);
    let id = cover(&env, &client, &c, &c.holder, &c.reference);

    // Valid curve points, wrong proof.
    let swapped = Proof { a: c.proof.c.clone(), b: c.proof.b.clone(), c: c.proof.a.clone() };
    assert_eq!(client.try_claim(&id, &c.nullifier, &swapped), Err(Ok(Error::InvalidProof)));

    let one = U256::from_u32(&env, 1);
    assert_eq!(client.try_claim(&id, &c.nullifier.add(&one), &c.proof), Err(Ok(Error::InvalidProof)));

    // Same field element, different integer: would let one email be used twice.
    let order = U256::from_be_bytes(&env, &Bytes::from_array(&env, &FIELD_ORDER));
    assert_eq!(client.try_claim(&id, &c.nullifier.add(&order), &c.proof), Err(Ok(Error::InvalidNullifier)));
}
