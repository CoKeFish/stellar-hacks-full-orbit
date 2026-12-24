extern crate std;

use serde_json::Value;
use soroban_sdk::{
    Address, Bytes, BytesN, Env, String, U256, Vec, vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr,
};
use std::rc::Rc;

use crate::{
    CLOCK_SLACK, Error, FIELD_ORDER, Holder, Key, Link, MAX_KEYS, MAX_MILESTONES, Milestone, Outcome, Payment, Postpaid, PostpaidClient, Proof, Status,
    VerifyingKey, date,
};

// Real proofs, made from the emails in circuits/fixtures.
const VK: &str = include_str!("../../../circuits/fixtures/verifying_key.json");
const FLIGHT: &str = include_str!("../../../circuits/fixtures/flight.claim.json");
const CONCERT: &str = include_str!("../../../circuits/fixtures/concert.claim.json");
/// The owner of an email address chooses the wallet of the holder, and a second
/// later another one.
const WALLET: &str = include_str!("../../../circuits/fixtures/wallet.claim.json");
const MOVED: &str = include_str!("../../../circuits/fixtures/moved.claim.json");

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

fn wallet(holder: &Holder) -> Address {
    let Holder::Wallet(wallet) = holder else { panic!("not a wallet") };
    wallet.clone()
}

const AMOUNT: i128 = 50;
const FUNDS: i128 = 120; // enough for two payments
/// Time to collect after the last moment to send the email.
const GRACE: u64 = 1_000;

/// A genuine email in circuits/fixtures and the holder's proof about it.
#[derive(Clone)]
struct Claim {
    nullifier: U256,
    date: Bytes,
    sent_at: u64,
    proof: Proof,
}

/// The same payment with its first milestone changed.
fn with(payment: &Payment, change: impl FnOnce(&mut Milestone)) -> Payment {
    let mut payment = payment.clone();
    let mut first = payment.milestones.get_unchecked(0);
    change(&mut first);
    payment.milestones.set(0, first);
    payment
}

/// An email that links an address to a wallet, and the proof about it.
struct Linking {
    email: Bytes,
    key: Key,
    wallet: Address,
    claim: Claim,
}

struct Setup {
    env: Env,
    client: PostpaidClient<'static>,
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
        let client = PostpaidClient::new(&env, &env.register(Postpaid, (vk,)));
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
        let sent_at = v["sentAt"].as_u64().unwrap();
        let payment = Payment {
            payer: self.payer.clone(),
            holder: Holder::Wallet(Address::from_str(env, text(&v["claimant"]))),
            token: self.token.address.clone(),
            name: String::from_str(env, "Trip"),
            sender: bytes(env, text(&v["sender"])),
            sender_key: self.key(&v),
            milestones: vec![
                env,
                Milestone {
                    amount: AMOUNT,
                    subject: bytes(env, text(&v["subject"])),
                    email_by: sent_at + 1,
                    claim_by: sent_at + GRACE,
                },
            ],
        };
        (payment, self.proof(&v))
    }

    fn key(&self, v: &Value) -> Key {
        Key { name: String::from_str(&self.env, text(&v["keyName"])), hash: u256(&self.env, &v["senderKeyHash"]) }
    }

    fn proof(&self, v: &Value) -> Claim {
        let env = &self.env;
        let proof = Proof {
            a: g1(env, &v["proof"]["a"]),
            b: g2(env, &v["proof"]["b"]),
            c: g1(env, &v["proof"]["c"]),
        };
        let (date, sent_at) = (bytes(env, text(&v["date"])), v["sentAt"].as_u64().unwrap());
        Claim { nullifier: u256(env, &v["nullifier"]), date, sent_at, proof }
    }

    fn linking(&self, source: &str) -> Linking {
        let v = json(source);
        Linking {
            email: bytes(&self.env, text(&v["sender"])),
            key: self.key(&v),
            wallet: Address::from_str(&self.env, text(&v["claimant"])),
            claim: self.proof(&v),
        }
    }

    fn link(&self, l: &Linking) -> Result<(), Error> {
        let Claim { nullifier, date, proof, .. } = &l.claim;
        match self.client.try_link(&l.email, &l.key.hash, &l.wallet, nullifier, date, proof) {
            Ok(_) => Ok(()),
            Err(error) => Err(error.unwrap()),
        }
    }

    fn wallet_of(&self, email: &str, keys: &[&Key]) -> Option<Address> {
        let mut hashes = Vec::new(&self.env);
        for key in keys {
            hashes.push_back(key.hash.clone());
        }
        self.client.wallet_of(&bytes(&self.env, email), &hashes).map(|link: Link| link.wallet)
    }

    /// Lets the holder receive the token, as a wallet does with a trustline.
    fn accept_token(&self, holder: &Holder) {
        create_account(&self.env, &wallet(holder));
        self.asset().trust(&wallet(holder));
    }

    fn claim(&self, id: &BytesN<32>, c: &Claim) {
        self.client.claim(id, &0, &c.nullifier, &c.date, &c.proof);
    }

    fn claim_error(&self, id: &BytesN<32>, c: &Claim) -> Error {
        self.client.try_claim(id, &0, &c.nullifier, &c.date, &c.proof).unwrap_err().unwrap()
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn create_error(&self, payment: &Payment) -> Error {
        self.client.try_create(payment).unwrap_err().unwrap()
    }

    fn status(&self, id: &BytesN<32>) -> Status {
        self.client.get(id).outcomes.get_unchecked(0).status
    }

    /// Balances of the payer, the contract and `holder`.
    fn balances(&self, holder: &Holder) -> [i128; 3] {
        [&self.payer, &self.client.address, &wallet(holder)].map(|a| self.token.balance(a))
    }
}

#[test]
fn genuine_email_pays_the_holder_once() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, AMOUNT, 0]);

    s.claim(&id, &c);
    assert_eq!(s.status(&id), Status::Paid);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, 0, AMOUNT]);
    assert_eq!(s.claim_error(&id, &c), Error::Closed);

    // Another payment for the same subject needs another email.
    let second = s.client.create(&with(&payment, |m| m.claim_by += 1));
    assert_eq!(s.claim_error(&second, &c), Error::EmailAlreadyUsed);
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
    assert!(s.client.try_claim(&id, &0, &c.nullifier, &c.date, &c.proof).is_err());
    assert_eq!(s.status(&id), Status::Open);

    s.accept_token(&payment.holder);
    s.claim(&id, &c);
    assert_eq!(s.token.balance(&wallet(&payment.holder)), AMOUNT);
}

#[test]
fn a_stranger_cannot_burn_an_email_with_their_own_payment() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let real = s.client.create(&payment);

    let stranger = Address::generate(&s.env);
    s.asset().mint(&stranger, &1);
    let dust = s.client.create(&Payment { payer: stranger, ..with(&payment, |m| m.amount = 1) });
    s.claim(&dust, &c);

    s.claim(&real, &c);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, 0, 1 + AMOUNT]);
}

#[test]
fn only_the_payer_can_promise_their_money() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    s.client.create(&payment);
    let signers: std::vec::Vec<_> = s.env.auths().into_iter().map(|(who, _)| who).collect();
    assert_eq!(signers, [s.payer.clone()]);

    s.env.set_auths(&[]);
    assert!(s.client.try_create(&with(&payment, |m| m.claim_by += 1)).is_err());
}

#[test]
fn a_payment_needs_its_full_amount() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    assert!(s.client.try_create(&with(&payment, |m| m.amount = FUNDS + 1)).is_err());
    assert_eq!(s.token.balance(&s.client.address), 0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn an_expired_payment_goes_back_to_the_payer() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);

    let claim_by = payment.milestones.get_unchecked(0).claim_by;
    s.at(claim_by - 1);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::NotExpired)));

    s.at(claim_by);
    assert_eq!(s.claim_error(&id, &c), Error::Expired);
    s.client.refund(&id, &0);
    assert_eq!(s.status(&id), Status::Refunded);
    assert_eq!(s.balances(&payment.holder), [FUNDS, 0, 0]);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::Closed)));
}

#[test]
fn a_paid_payment_cannot_be_refunded_or_created_again() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let id = s.client.create(&payment);
    s.claim(&id, &c);
    assert_eq!(s.create_error(&payment), Error::AlreadyExists);
    s.at(payment.milestones.get_unchecked(0).claim_by);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::Closed)));
    assert_eq!(s.status(&id), Status::Paid);
}

#[test]
fn ids_do_not_depend_on_what_others_do() {
    let [quiet, busy] = [Setup::new(), Setup::new()];
    let other = Address::generate(&busy.env);
    busy.asset().mint(&other, &1);
    let (payment, _) = busy.load(FLIGHT);
    busy.client.create(&Payment { payer: other, ..with(&payment, |m| m.amount = 1) });
    let id = busy.client.create(&payment);
    assert_eq!(quiet.client.create(&quiet.load(FLIGHT).0).to_array(), id.to_array());
}

#[test]
fn invalid_payments_are_rejected() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    for amount in [0, -1] {
        assert_eq!(s.create_error(&with(&payment, |m| m.amount = amount)), Error::InvalidAmount);
    }
    for sender in ["", &"x".repeat(94)] {
        let sender = bytes(&s.env, sender);
        assert_eq!(s.create_error(&Payment { sender, ..payment.clone() }), Error::InvalidSender);
    }
    for subject in ["", &"x".repeat(125)] {
        let subject = bytes(&s.env, subject);
        assert_eq!(s.create_error(&with(&payment, |m| m.subject = subject)), Error::InvalidSubject);
    }
    assert_eq!(s.create_error(&with(&payment, |m| m.claim_by = m.email_by - 1)), Error::InvalidExpiry);
    s.at(payment.milestones.get_unchecked(0).email_by);
    assert_eq!(s.create_error(&payment), Error::InvalidExpiry);
}

#[test]
fn one_deposit_covers_milestones_that_end_on_their_own() {
    let s = Setup::new();
    let (mut payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let approved = payment.milestones.get_unchecked(0);
    let subject = bytes(&s.env, "Something else");
    payment.milestones.push_front(Milestone { amount: 7, subject, ..approved.clone() });
    let id = s.client.create(&payment);
    assert_eq!(s.env.auths().len(), 1);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT - 7, AMOUNT + 7, 0]);

    // The email only releases the milestone that it names.
    assert_eq!(s.claim_error(&id, &c), Error::InvalidProof);
    s.at(c.sent_at);
    s.client.claim(&id, &1, &c.nullifier, &c.date, &c.proof);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT - 7, 7, AMOUNT]);
    let missing = s.client.try_claim(&id, &2, &c.nullifier, &c.date, &c.proof);
    assert_eq!(missing, Err(Ok(Error::NotFound)));

    // Only what nobody collected goes back.
    s.at(approved.claim_by);
    assert_eq!(s.client.try_refund(&id, &1), Err(Ok(Error::Closed)));
    s.client.refund(&id, &0);
    assert_eq!(s.balances(&payment.holder), [FUNDS - AMOUNT, 0, AMOUNT]);
    let outcomes = s.client.get(&id).outcomes;
    assert_eq!(outcomes.get_unchecked(0), Outcome { status: Status::Refunded, at: approved.claim_by });
    assert_eq!(outcomes.get_unchecked(1), Outcome { status: Status::Paid, at: c.sent_at });
}

#[test]
fn milestones_are_few_and_have_different_subjects() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    let first = payment.milestones.get_unchecked(0);
    let numbered = |count: u32| {
        let mut milestones = Vec::new(&s.env);
        for i in 0..count {
            let subject = Bytes::from_array(&s.env, &[b'a' + i as u8]);
            milestones.push_back(Milestone { amount: 1, subject, ..first.clone() });
        }
        Payment { milestones, ..payment.clone() }
    };
    assert_eq!(s.create_error(&numbered(0)), Error::InvalidMilestones);
    assert_eq!(s.create_error(&numbered(MAX_MILESTONES + 1)), Error::InvalidMilestones);
    s.client.create(&numbered(MAX_MILESTONES));

    let two = |second: Milestone| {
        Payment { milestones: vec![&s.env, first.clone(), second], ..payment.clone() }
    };
    let alike = Milestone { claim_by: first.claim_by + 1, ..first.clone() };
    assert_eq!(s.create_error(&two(alike)), Error::InvalidSubject);
    let huge = Milestone { amount: i128::MAX, subject: bytes(&s.env, "b"), ..first.clone() };
    assert_eq!(s.create_error(&two(huge)), Error::InvalidAmount);
}

#[test]
fn a_proof_only_fits_its_own_payment() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let other = s.load(CONCERT).0;
    let mismatched = [
        ("subject", Payment { milestones: other.milestones.clone(), ..payment.clone() }),
        ("sender", Payment { sender: other.sender.clone(), ..payment.clone() }),
        ("key", Payment { sender_key: other.sender_key.clone(), ..payment.clone() }),
        ("holder", Payment { holder: Holder::Wallet(Address::generate(&s.env)), ..payment.clone() }),
    ];
    for (what, payment) in mismatched {
        s.asset().mint(&s.payer, &AMOUNT);
        let id = s.client.create(&payment);
        assert_eq!(s.claim_error(&id, &c), Error::InvalidProof, "{what}");
    }
}

#[test]
fn altered_proofs_and_nullifiers_are_rejected() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let id = s.client.create(&payment);

    // Valid curve points, wrong proof.
    let Proof { a, b, c: point } = c.proof.clone();
    let swapped = Claim { proof: Proof { a: point, b, c: a }, ..c.clone() };
    assert_eq!(s.claim_error(&id, &swapped), Error::InvalidProof);

    let with_nullifier = |nullifier| Claim { nullifier, ..c.clone() };
    let next = with_nullifier(c.nullifier.add(&U256::from_u32(&s.env, 1)));
    assert_eq!(s.claim_error(&id, &next), Error::InvalidProof);

    // Same field element, different integer: would let one email be used twice.
    let order = U256::from_be_bytes(&s.env, &Bytes::from_array(&s.env, &FIELD_ORDER));
    let same = with_nullifier(c.nullifier.add(&order));
    assert_eq!(s.claim_error(&id, &same), Error::InvalidNullifier);
}

#[test]
fn an_email_from_before_the_payment_does_not_release_it() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let payment = with(&payment, |m| m.email_by += 10);

    s.at(c.sent_at + 1);
    let late = s.client.create(&payment);
    assert_eq!(s.claim_error(&late, &c), Error::EmailTooEarly);

    s.at(c.sent_at);
    let on_time = s.client.create(&with(&payment, |m| m.claim_by += 1));
    s.claim(&on_time, &c);
    assert_eq!(s.status(&on_time), Status::Paid);
}

#[test]
fn an_email_sent_in_time_can_be_collected_later() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    s.accept_token(&payment.holder);
    let missed = s.client.create(&with(&payment, |m| m.email_by = c.sent_at));
    assert_eq!(s.claim_error(&missed, &c), Error::EmailTooLate);

    let id = s.client.create(&payment);
    s.at(payment.milestones.get_unchecked(0).claim_by - 1);
    s.claim(&id, &c);
    assert_eq!(s.status(&id), Status::Paid);
}

#[test]
fn the_date_of_an_email_cannot_be_changed() {
    let s = Setup::new();
    let (payment, c) = s.load(FLIGHT);
    let id = s.client.create(&with(&payment, |m| (m.email_by, m.claim_by) = (u64::MAX, u64::MAX)));
    let with_date = |date: &str| Claim { date: bytes(&s.env, date), ..c.clone() };
    let other = with_date("Fri, 31 Dec 2027 00:00:00 +0000");
    assert_eq!(s.claim_error(&id, &other), Error::InvalidProof);

    // Zeros at the end would give the same signals as the genuine date.
    let mut padded = c.date.clone();
    padded.push_back(0);
    let padded = Claim { date: padded, ..c.clone() };
    for unreadable in [with_date(""), with_date("tomorrow"), with_date(&"1".repeat(63)), padded] {
        assert_eq!(s.claim_error(&id, &unreadable), Error::InvalidDate);
    }
}

#[test]
fn a_payment_to_an_email_waits_until_its_owner_chooses_a_wallet() {
    let s = Setup::new();
    let ana = s.linking(WALLET);
    let (payment, c) = s.load(FLIGHT);
    let to_wallet = payment.holder.clone();
    assert!(wallet(&to_wallet) == ana.wallet);
    s.accept_token(&to_wallet);
    let keys = vec![&s.env, s.load(CONCERT).0.sender_key, ana.key.clone()];
    let holder = Holder::Email(bytes(&s.env, "ana@mailbox.example"), keys);
    let id = s.client.create(&Payment { holder, ..payment });

    assert_eq!(s.claim_error(&id, &c), Error::NotLinked);
    s.at(ana.claim.sent_at);
    assert_eq!(s.link(&ana), Ok(()));
    s.claim(&id, &c);
    assert_eq!(s.balances(&to_wallet), [FUNDS - AMOUNT, 0, AMOUNT]);
}

#[test]
fn a_payment_to_an_email_that_nobody_linked_goes_back() {
    let s = Setup::new();
    let ana = s.linking(WALLET);
    let (payment, _) = s.load(FLIGHT);
    let id = s.client.create(&Payment { holder: Holder::Email(ana.email, vec![&s.env, ana.key]), ..payment.clone() });
    s.at(payment.milestones.get_unchecked(0).claim_by);
    s.client.refund(&id, &0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn only_a_newer_email_changes_the_wallet() {
    let s = Setup::new();
    let [first, second] = [WALLET, MOVED].map(|source| s.linking(source));
    let (payment, c) = s.load(FLIGHT);
    let holder = Holder::Email(first.email.clone(), vec![&s.env, first.key.clone()]);
    let id = s.client.create(&Payment { holder, ..payment });
    s.at(first.claim.sent_at);
    let current = || s.wallet_of("ana@mailbox.example", &[&first.key]);
    assert_eq!(current(), None);
    assert_eq!(s.link(&first), Ok(()));
    assert_eq!(current(), Some(first.wallet.clone()));
    assert_eq!(s.link(&first), Err(Error::EmailTooEarly));

    // The same address with other capitals is the same person.
    assert!(first.email != second.email);
    assert_eq!(s.link(&second), Ok(()));
    assert_eq!(current(), Some(second.wallet));
    assert_eq!(s.link(&first), Err(Error::EmailTooEarly));

    // A proof for the old wallet is no longer good for a payment that waits.
    assert_eq!(s.claim_error(&id, &c), Error::InvalidProof);
}

#[test]
fn a_wallet_is_only_linked_by_an_email_that_names_it() {
    let s = Setup::new();
    let ana = || s.linking(WALLET);
    s.at(ana().claim.sent_at);
    let (other, approval) = s.load(CONCERT);
    let forged = [
        ("wallet", Linking { wallet: Address::generate(&s.env), ..ana() }),
        ("email", Linking { email: bytes(&s.env, "bob@mailbox.example"), ..ana() }),
        ("key", Linking { key: other.sender_key.clone(), ..ana() }),
        ("subject", Linking { email: other.sender, key: other.sender_key, claim: approval, ..ana() }),
        ("date", Linking { claim: Claim { date: bytes(&s.env, "Thu, 1 Jan 2026 00:00:00 +0000"), ..ana().claim }, ..ana() }),
    ];
    for (what, linking) in forged {
        assert_eq!(s.link(&linking), Err(Error::InvalidProof), "{what}");
    }
    assert_eq!(s.link(&Linking { email: bytes(&s.env, &"x".repeat(94)), ..ana() }), Err(Error::InvalidSender));
    assert_eq!(s.wallet_of("ana@mailbox.example", &[&ana().key]), None);
}

#[test]
fn a_link_only_counts_for_the_key_that_signed_it() {
    let s = Setup::new();
    let ana = s.linking(WALLET);
    s.at(ana.claim.sent_at);
    assert_eq!(s.link(&ana), Ok(()));
    // Anyone can sign as Ana with a key of their own, so the payer names the keys.
    let genuine = s.load(CONCERT).0.sender_key;
    assert_eq!(s.wallet_of("ana@mailbox.example", &[&genuine]), None);
    assert_eq!(s.wallet_of("ANA@Mailbox.example", &[&genuine, &ana.key]), Some(ana.wallet));
    assert_eq!(s.wallet_of("bob@mailbox.example", &[&ana.key]), None);
    assert_eq!(s.wallet_of(&"x".repeat(94), &[&ana.key]), None);
}

#[test]
fn an_email_from_the_future_does_not_link_a_wallet() {
    let s = Setup::new();
    let ana = s.linking(WALLET);
    s.at(ana.claim.sent_at - CLOCK_SLACK - 1);
    assert_eq!(s.link(&ana), Err(Error::EmailTooLate));
    s.at(ana.claim.sent_at - CLOCK_SLACK);
    assert_eq!(s.link(&ana), Ok(()));
}

#[test]
fn a_payment_to_an_email_needs_an_address_and_some_keys() {
    let s = Setup::new();
    let (payment, _) = s.load(FLIGHT);
    let keys = |count: u32| {
        let mut keys = Vec::new(&s.env);
        for _ in 0..count {
            keys.push_back(payment.sender_key.clone());
        }
        keys
    };
    for (email, count) in [("", 1), (&"x".repeat(94), 1), ("ana@mailbox.example", 0), ("ana@mailbox.example", MAX_KEYS + 1)] {
        let holder = Holder::Email(bytes(&s.env, email), keys(count));
        assert_eq!(s.create_error(&Payment { holder, ..payment.clone() }), Error::InvalidHolder);
    }
    let holder = Holder::Email(bytes(&s.env, "ana@mailbox.example"), keys(MAX_KEYS));
    s.client.create(&Payment { holder, ..payment });
}

#[test]
fn dates_are_read_as_written() {
    for source in [FLIGHT, CONCERT] {
        let v = json(source);
        assert_eq!(date::parse(text(&v["date"]).as_bytes()), v["sentAt"].as_u64());
    }
    let readable = [
        ("Thu, 1 Jan 1970 00:00:00 +0000", 0),
        ("Tue, 29 Feb 2000 23:59:60 GMT", 951_868_800),
        ("23 Dec 2026 20:20 -0500", 1_798_075_200),
        ("Thu, 24 Dec 2026 06:50:05 +0530 (IST)", 1_798_075_205),
        ("Thu, 24 Dec 2026 01:20:05 +0000 (Coordinated Universal Time)", 1_798_075_205),
        ("Mon, 1 Mar 2100 00:00:00 UT", 4_107_542_400),
    ];
    for (text, expected) in readable {
        assert_eq!(date::parse(text.as_bytes()), Some(expected), "{text}");
    }
    for text in [
        "",
        "Wed, 23 Dec 2026",
        "Wed, 23 Dec 2026 20:20:05",
        "Wed, 23 dec 2026 20:20:05 +0000",
        "Wed, 23 Dec 26 20:20:05 +0000",
        "Mon, 29 Feb 2100 00:00:00 +0000",
        "Wed, 31 Nov 2026 00:00:00 +0000",
        "Wed, 0 Dec 2026 00:00:00 +0000",
        "Wed, 23 Dec 2026 24:00:00 +0000",
        "Wed, 23 Dec 2026 20:60:00 +0000",
        "Wed, 23 Dec 2026 20:20:05:01 +0000",
        "Wed, 23 Dec 2026 20:20:05 0000",
        "Wed, 23 Dec 2026 20:20:05 +1500",
        "Wed, 23 Dec 2026 20:20:05 EST",
        "Wed, 23 Dec 2026 20:20:05 +0000 2027",
        "Wed, 23 Dec 2026 20:20:05 +0000 (open",
        "Wed,  23 Dec 2026 20:20:05 +0000",
        "Wed, 23 Dec 1969 20:20:05 +0000",
        "Thu, 1 Jan 1970 00:00:00 +0001",
    ] {
        assert_eq!(date::parse(text.as_bytes()), None, "{text}");
    }
}
