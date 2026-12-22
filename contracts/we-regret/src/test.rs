extern crate std;

use serde_json::Value;
use soroban_sdk::{
    Address, Bytes, BytesN, Env, String, U256, Vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr,
};
use std::rc::Rc;

use crate::{Error, FIELD_ORDER, Payment, Proof, Status, VerifyingKey, WeRegret, WeRegretClient};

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

const AMOUNT: i128 = 50;
const FUNDS: i128 = 120; // enough for two payments
const EXPIRY: u64 = 1_000;

/// A genuine email in circuits/fixtures and the holder's proof about it.
struct Claim {
    nullifier: U256,
    proof: Proof,
}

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
        let token = TokenClient::new(&env, &asset);
        let setup = Setup { payer: Address::generate(&env), token, client, env };
        setup.asset().mint(&setup.payer, &FUNDS);
        setup
    }

    fn asset(&self) -> StellarAssetClient<'static> {
        StellarAssetClient::new(&self.env, &self.token.address)
    }

    /// The payment that the email in `source` releases, and the proof for it.
    fn load(&self, source: &str) -> (Payment, Claim) {
        let (env, v) = (&self.env, json(source));
        let payment = Payment {
            payer: self.payer.clone(),
            holder: Address::from_str(env, text(&v["claimant"])),
            token: self.token.address.clone(),
            amount: AMOUNT,
            sender: bytes(env, text(&v["sender"])),
            key_name: String::from_str(env, text(&v["keyName"])),
            sender_key_hash: u256(env, &v["senderKeyHash"]),
            subject: bytes(env, text(&v["subject"])),
            expires_at: EXPIRY,
        };
        let proof = Proof {
            a: g1(env, &v["proof"]["a"]),
            b: g2(env, &v["proof"]["b"]),
            c: g1(env, &v["proof"]["c"]),
        };
        (payment, Claim { nullifier: u256(env, &v["nullifier"]), proof })
    }

    /// Lets the holder receive the token, as a wallet does with a trustline.
    fn accept_token(&self, holder: &Address) {
        create_account(&self.env, holder);
        self.asset().trust(holder);
    }

    fn claim(&self, id: &BytesN<32>, c: &Claim) {
        self.client.claim(id, &c.nullifier, &c.proof);
    }

    fn claim_error(&self, id: &BytesN<32>, nullifier: &U256, proof: &Proof) -> Error {
        self.client.try_claim(id, nullifier, proof).unwrap_err().unwrap()
    }

    fn create_error(&self, payment: &Payment) -> Error {
        self.client.try_create(payment).unwrap_err().unwrap()
    }

    fn status(&self, id: &BytesN<32>) -> Status {
        self.client.get(id).status
    }

    /// Balances of the payer, the contract and `holder`.
    fn balances(&self, holder: &Address) -> [i128; 3] {
        [&self.payer, &self.client.address, holder].map(|a| self.token.balance(a))
    }
}

#[test]
fn genuine_email_pays_the_holder_once() {
    let s = Setup::new();
    let (mut payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, AMOUNT, 0]);

    s.claim(&id, &c);
    assert_eq!(s.status(&id), Status::Paid);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, 0, AMOUNT]);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::Closed);

    // Another payment for the same subject needs another email.
    payment.expires_at += 1;
    let second = s.client.create(&payment);
    assert_eq!(s.claim_error(&second, &c.nullifier, &c.proof), Error::EmailAlreadyUsed);
    assert_eq!(s.balances(&payment.holder), [FUNDS - 2 * AMOUNT, AMOUNT, AMOUNT]);
}

#[test]
fn any_sender_and_subject_work_with_the_same_contract() {
    let s = Setup::new();
    s.accept_token(&s.load(FLIGHT).0.holder);
    for source in [FLIGHT, CONCERT] {
        let (payment, c) = s.load(source);
        let id = s.client.create(&payment);
        s.claim(&id, &c);
        assert_eq!(s.status(&id), Status::Paid);
    }
}

#[test]
fn a_failed_payment_leaves_the_claim_open() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let id = s.client.create(&payment);
    // The holder does not accept the token yet, so the transfer fails.
    assert!(s.client.try_claim(&id, &c.nullifier, &c.proof).is_err());
    assert_eq!(s.status(&id), Status::Open);

    s.accept_token(&payment.holder);
    s.claim(&id, &c);
    assert_eq!(s.token.balance(&payment.holder), AMOUNT);
}

#[test]
fn a_stranger_cannot_burn_an_email_with_their_own_payment() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let real = s.client.create(&payment);

    let stranger = Address::generate(&s.env);
    s.asset().mint(&stranger, &1);
    let dust = s.client.create(&Payment { payer: stranger, amount: 1, ..payment.clone() });
    s.claim(&dust, &c);

    s.claim(&real, &c);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, 0, 1 + AMOUNT]);
}

#[test]
fn only_the_payer_can_promise_their_money() {
    let s = Setup::new();
    let (mut payment, _) = s.load(FLIGHT);
    s.client.create(&payment);
    let signers: std::vec::Vec<_> = s.env.auths().into_iter().map(|(who, _)| who).collect();
    assert_eq!(signers, [s.payer.clone()]);

    s.env.set_auths(&[]);
    payment.expires_at += 1;
    assert!(s.client.try_create(&payment).is_err());
}

#[test]
fn a_payment_needs_its_full_amount() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    assert!(s.client.try_create(&Payment { amount: FUNDS + 1, ..payment }).is_err());
    assert_eq!(s.token.balance(&s.client.address), 0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn an_expired_payment_goes_back_to_the_payer() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);

    s.env.ledger().set_timestamp(EXPIRY - 1);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::NotExpired)));

    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::Expired);
    s.client.refund(&id);
    assert_eq!(s.status(&id), Status::Refunded);
    assert_eq!(s.balances(&payment.holder), [FUNDS, 0, 0]);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::Closed)));
}

#[test]
fn a_paid_payment_cannot_be_refunded_or_created_again() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);
    s.env.ledger().set_timestamp(EXPIRY - 1);
    s.claim(&id, &c);
    assert_eq!(s.create_error(&payment), Error::AlreadyExists);
    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::Closed)));
    assert_eq!(s.status(&id), Status::Paid);
}

#[test]
fn ids_do_not_depend_on_what_others_do() {
    let [quiet, busy] = [Setup::new(), Setup::new()];
    let other = Address::generate(&busy.env);
    busy.asset().mint(&other, &1);
    let (payment, _) = busy.load(FLIGHT);
    busy.client.create(&Payment { payer: other, amount: 1, ..payment.clone() });
    let id = busy.client.create(&payment);
    assert_eq!(quiet.client.create(&quiet.load(FLIGHT).0).to_array(), id.to_array());
}

#[test]
fn invalid_payments_are_rejected() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    for amount in [0, -1] {
        assert_eq!(s.create_error(&Payment { amount, ..payment.clone() }), Error::InvalidAmount);
    }
    for sender in ["", &"x".repeat(94)] {
        let sender = bytes(&s.env, sender);
        assert_eq!(s.create_error(&Payment { sender, ..payment.clone() }), Error::InvalidSender);
    }
    for subject in ["", &"x".repeat(125)] {
        let subject = bytes(&s.env, subject);
        assert_eq!(s.create_error(&Payment { subject, ..payment.clone() }), Error::InvalidSubject);
    }
    s.env.ledger().set_timestamp(EXPIRY);
    assert_eq!(s.create_error(&payment), Error::InvalidExpiry);
}

#[test]
fn a_proof_only_fits_its_own_payment() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let other = s.load(CONCERT).0;
    let mismatched = [
        ("subject", Payment { subject: other.subject.clone(), ..payment.clone() }),
        ("sender", Payment { sender: other.sender.clone(), ..payment.clone() }),
        ("key", Payment { sender_key_hash: other.sender_key_hash.clone(), ..payment.clone() }),
        ("holder", Payment { holder: Address::generate(&s.env), ..payment.clone() }),
    ];
    for (what, payment) in mismatched {
        s.asset().mint(&s.payer, &AMOUNT);
        let id = s.client.create(&payment);
        assert_eq!(s.claim_error(&id, &c.nullifier, &c.proof), Error::InvalidProof, "{what}");
    }
}

#[test]
fn altered_proofs_and_nullifiers_are_rejected() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let id = s.client.create(&payment);

    // Valid curve points, wrong proof.
    let swapped = Proof { a: c.proof.c.clone(), b: c.proof.b.clone(), c: c.proof.a.clone() };
    assert_eq!(s.claim_error(&id, &c.nullifier, &swapped), Error::InvalidProof);

    let one = U256::from_u32(&s.env, 1);
    assert_eq!(s.claim_error(&id, &c.nullifier.add(&one), &c.proof), Error::InvalidProof);

    // Same field element, different integer: would let one email be used twice.
    let order = U256::from_be_bytes(&s.env, &Bytes::from_array(&s.env, &FIELD_ORDER));
    assert_eq!(s.claim_error(&id, &c.nullifier.add(&order), &c.proof), Error::InvalidNullifier);
}
