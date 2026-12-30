extern crate std;

use serde_json::Value;
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, Ledger as _, storage::Persistent as _},
    token::{StellarAssetClient, TokenClient},
    xdr,
};
use std::rc::Rc;

use signed_email::{Email, FIELD_ORDER, MAX_SIGNERS, Proof, VerifyingKey};

use crate::{
    CLOCK_SLACK, DataKey, Error, Escrow, MAX_MILESTONES, Milestone, Outcome, Postpaid, PostpaidClient, Receiver, Status, date,
};

// Real proofs, made from the emails in circuits/fixtures.
const VK: &str = include_str!("../../../circuits/fixtures/verifying_key.json");
const FLIGHT: &str = include_str!("../../../circuits/fixtures/flight.claim.json");
const CONCERT: &str = include_str!("../../../circuits/fixtures/concert.claim.json");
/// A receiver who goes by email names the wallet of the other proofs, and a
/// second later another one.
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

fn order(env: &Env) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_array(env, &FIELD_ORDER))
}

const AMOUNT: i128 = 50;
const FUNDS: i128 = 120; // enough for two escrows
/// Time to collect after the last moment to send the email.
const GRACE: u64 = 1_000;

/// A genuine email in circuits/fixtures, and the proof about it for a wallet.
#[derive(Clone)]
struct Fixture {
    email: Email,
    sent_at: u64,
    subject: U256,
    wallet: Address,
}

/// The same escrow with its first milestone changed.
fn with(escrow: &Escrow, change: impl FnOnce(&mut Milestone)) -> Escrow {
    let mut escrow = escrow.clone();
    let mut first = escrow.milestones.get_unchecked(0);
    change(&mut first);
    escrow.milestones.set(0, first);
    escrow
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

    fn fixture(&self, source: &str) -> Fixture {
        let (env, v) = (&self.env, json(source));
        let proof = Proof {
            a: g1(env, &v["proof"]["a"]),
            b: g2(env, &v["proof"]["b"]),
            c: g1(env, &v["proof"]["c"]),
        };
        Fixture {
            email: Email {
                signer: u256(env, &v["signer"]),
                nullifier: u256(env, &v["nullifier"]),
                date: bytes(env, text(&v["date"])),
                proof,
            },
            sent_at: v["sentAt"].as_u64().unwrap(),
            subject: u256(env, &v["subjectHash"]),
            wallet: Address::from_str(env, text(&v["claimant"])),
        }
    }

    /// The escrow that the email in `source` releases, and that email.
    fn load(&self, source: &str) -> (Escrow, Fixture) {
        let approval = self.fixture(source);
        let escrow = Escrow {
            payer: self.payer.clone(),
            receiver: Receiver::Wallet(approval.wallet.clone()),
            token: self.token.address.clone(),
            approver: vec![&self.env, approval.email.signer.clone()],
            milestones: vec![
                &self.env,
                Milestone {
                    amount: AMOUNT,
                    subject: approval.subject.clone(),
                    email_by: approval.sent_at + 1,
                    refund_from: approval.sent_at + GRACE,
                },
            ],
        };
        (escrow, approval)
    }

    /// An escrow for the owner of the email address in `WALLET`.
    fn load_to_email(&self) -> (Escrow, Fixture) {
        let (escrow, approval) = self.load(FLIGHT);
        let receiver = Receiver::Email(vec![&self.env, self.fixture(WALLET).email.signer]);
        (Escrow { receiver, ..escrow }, approval)
    }

    fn number(&self, value: u32) -> U256 {
        U256::from_u32(&self.env, value)
    }

    fn signers(&self, count: u32) -> Vec<U256> {
        let mut signers = Vec::new(&self.env);
        for i in 0..count {
            signers.push_back(self.number(i));
        }
        signers
    }

    /// Lets a wallet receive the token, as people do with a trustline.
    fn accept_token(&self, wallet: &Address) {
        create_account(&self.env, wallet);
        self.asset().trust(wallet);
    }

    fn release(&self, id: &BytesN<32>, f: &Fixture) {
        self.client.release(id, &0, &f.email);
    }

    fn release_error(&self, id: &BytesN<32>, f: &Fixture) -> Error {
        self.client.try_release(id, &0, &f.email).unwrap_err().unwrap()
    }

    fn set_wallet(&self, id: &BytesN<32>, f: &Fixture) -> Result<(), Error> {
        match self.client.try_set_wallet(id, &f.wallet, &f.email) {
            Ok(_) => Ok(()),
            Err(error) => Err(error.unwrap()),
        }
    }

    fn named(&self, id: &BytesN<32>) -> Option<Address> {
        self.client.get(id).wallet
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn deposit_error(&self, escrow: &Escrow) -> Error {
        self.client.try_deposit(escrow).unwrap_err().unwrap()
    }

    fn status(&self, id: &BytesN<32>) -> Status {
        self.client.get(id).outcomes.get_unchecked(0).status
    }

    /// Balances of the payer, the contract and `wallet`.
    fn balances(&self, wallet: &Address) -> [i128; 3] {
        [&self.payer, &self.client.address, wallet].map(|a| self.token.balance(a))
    }
}

#[test]
fn genuine_email_pays_the_receiver_once() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let id = s.client.deposit(&escrow);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT, AMOUNT, 0]);

    s.release(&id, &c);
    assert_eq!(s.status(&id), Status::Paid);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT, 0, AMOUNT]);
    assert_eq!(s.release_error(&id, &c), Error::Closed);

    // Another escrow for the same subject needs another email.
    let second = s.client.deposit(&with(&escrow, |m| m.refund_from += 1));
    assert_eq!(s.release_error(&second, &c), Error::EmailAlreadyUsed);
    assert_eq!(s.balances(&c.wallet), [FUNDS - 2 * AMOUNT, AMOUNT, AMOUNT]);
}

#[test]
fn any_sender_and_subject_work_with_the_same_contract() {
    let s = Setup::new();
    s.accept_token(&s.load(FLIGHT).1.wallet);
    for source in [FLIGHT, CONCERT] {
        let (escrow, c) = s.load(source);
        let id = s.client.deposit(&escrow);
        s.release(&id, &c);
        assert_eq!(s.status(&id), Status::Paid);
    }
}

#[test]
fn a_failed_transfer_leaves_the_milestone_open() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    let id = s.client.deposit(&escrow);
    // The receiver does not accept the token yet, so the transfer fails.
    assert!(s.client.try_release(&id, &0, &c.email).is_err());
    assert_eq!(s.status(&id), Status::Open);

    s.accept_token(&c.wallet);
    s.release(&id, &c);
    assert_eq!(s.token.balance(&c.wallet), AMOUNT);
}

#[test]
fn a_stranger_cannot_burn_an_email_with_their_own_escrow() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let real = s.client.deposit(&escrow);

    let stranger = Address::generate(&s.env);
    s.asset().mint(&stranger, &1);
    let dust = s.client.deposit(&Escrow { payer: stranger, ..with(&escrow, |m| m.amount = 1) });
    s.release(&dust, &c);

    s.release(&real, &c);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT, 0, 1 + AMOUNT]);
}

#[test]
fn only_the_payer_can_deposit_their_money() {
    let s = Setup::new();
    let (escrow, _) = s.load(FLIGHT);
    s.client.deposit(&escrow);
    let signers: std::vec::Vec<_> = s.env.auths().into_iter().map(|(who, _)| who).collect();
    assert_eq!(signers, [s.payer.clone()]);

    s.env.set_auths(&[]);
    assert!(s.client.try_deposit(&with(&escrow, |m| m.refund_from += 1)).is_err());
}

#[test]
fn an_escrow_needs_its_full_amount() {
    let s = Setup::new();
    let (escrow, _) = s.load(FLIGHT);
    assert!(s.client.try_deposit(&with(&escrow, |m| m.amount = FUNDS + 1)).is_err());
    assert_eq!(s.token.balance(&s.client.address), 0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn an_expired_milestone_goes_back_to_the_payer() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let id = s.client.deposit(&escrow);

    let refund_from = escrow.milestones.get_unchecked(0).refund_from;
    s.at(refund_from - 1);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::NotExpired)));

    s.at(refund_from);
    assert_eq!(s.release_error(&id, &c), Error::Expired);
    s.client.refund(&id, &0);
    assert_eq!(s.status(&id), Status::Refunded);
    assert_eq!(s.balances(&c.wallet), [FUNDS, 0, 0]);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::Closed)));
}

/// Stellar puts away what nobody paid to keep. Whoever uses it next brings it back.
#[test]
fn an_archived_escrow_is_still_paid_and_refunded() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let paid = s.client.deposit(&escrow);
    let refunded = s.client.deposit(&with(&escrow, |m| m.refund_from += 1));
    let ledgers_left = |id: &BytesN<32>| {
        s.env.as_contract(&s.client.address, || s.env.storage().persistent().get_ttl(&DataKey::Escrow(id.clone())))
    };
    s.env.ledger().set_sequence_number(s.env.ledger().sequence() + ledgers_left(&paid) + 1);

    s.release(&paid, &c);
    assert_eq!(s.status(&paid), Status::Paid);
    s.at(escrow.milestones.get_unchecked(0).refund_from + 1);
    s.client.refund(&refunded, &0);
    assert_eq!(s.status(&refunded), Status::Refunded);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT, 0, AMOUNT]);
}

#[test]
fn a_paid_escrow_cannot_be_refunded_or_opened_again() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let id = s.client.deposit(&escrow);
    s.release(&id, &c);
    assert_eq!(s.deposit_error(&escrow), Error::AlreadyExists);
    s.at(escrow.milestones.get_unchecked(0).refund_from);
    assert_eq!(s.client.try_refund(&id, &0), Err(Ok(Error::Closed)));
    assert_eq!(s.status(&id), Status::Paid);
}

#[test]
fn ids_do_not_depend_on_what_others_do() {
    let [quiet, busy] = [Setup::new(), Setup::new()];
    let other = Address::generate(&busy.env);
    busy.asset().mint(&other, &1);
    let (escrow, _) = busy.load(FLIGHT);
    busy.client.deposit(&Escrow { payer: other, ..with(&escrow, |m| m.amount = 1) });
    let id = busy.client.deposit(&escrow);
    assert_eq!(quiet.client.deposit(&quiet.load(FLIGHT).0).to_array(), id.to_array());
}

#[test]
fn invalid_escrows_are_rejected() {
    let s = Setup::new();
    let (escrow, _) = s.load(FLIGHT);
    for amount in [0, -1] {
        assert_eq!(s.deposit_error(&with(&escrow, |m| m.amount = amount)), Error::InvalidAmount);
    }
    assert_eq!(s.deposit_error(&with(&escrow, |m| m.subject = order(&s.env))), Error::InvalidSubject);
    assert_eq!(s.deposit_error(&with(&escrow, |m| m.refund_from = m.email_by - 1)), Error::InvalidExpiry);
    s.at(escrow.milestones.get_unchecked(0).email_by);
    assert_eq!(s.deposit_error(&escrow), Error::InvalidExpiry);
}

#[test]
fn one_deposit_covers_milestones_that_end_on_their_own() {
    let s = Setup::new();
    let (mut escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let approved = escrow.milestones.get_unchecked(0);
    let subject = s.number(7);
    escrow.milestones.push_front(Milestone { amount: 7, subject, ..approved.clone() });
    let id = s.client.deposit(&escrow);
    assert_eq!(s.env.auths().len(), 1);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT - 7, AMOUNT + 7, 0]);

    // The email only releases the milestone that it names.
    assert_eq!(s.release_error(&id, &c), Error::InvalidProof);
    s.at(c.sent_at);
    s.client.release(&id, &1, &c.email);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT - 7, 7, AMOUNT]);
    let missing = s.client.try_release(&id, &2, &c.email);
    assert_eq!(missing, Err(Ok(Error::NotFound)));

    // Only what nobody collected goes back.
    s.at(approved.refund_from);
    assert_eq!(s.client.try_refund(&id, &1), Err(Ok(Error::Closed)));
    s.client.refund(&id, &0);
    assert_eq!(s.balances(&c.wallet), [FUNDS - AMOUNT, 0, AMOUNT]);
    let outcomes = s.client.get(&id).outcomes;
    assert_eq!(outcomes.get_unchecked(0), Outcome { status: Status::Refunded, at: approved.refund_from });
    assert_eq!(outcomes.get_unchecked(1), Outcome { status: Status::Paid, at: c.sent_at });
}

#[test]
fn milestones_are_few_and_have_different_subjects() {
    let s = Setup::new();
    let (escrow, _) = s.load(FLIGHT);
    let first = escrow.milestones.get_unchecked(0);
    let numbered = |count: u32| {
        let mut milestones = Vec::new(&s.env);
        for i in 0..count {
            milestones.push_back(Milestone { amount: 1, subject: s.number(i), ..first.clone() });
        }
        Escrow { milestones, ..escrow.clone() }
    };
    assert_eq!(s.deposit_error(&numbered(0)), Error::InvalidMilestones);
    assert_eq!(s.deposit_error(&numbered(MAX_MILESTONES + 1)), Error::InvalidMilestones);
    s.client.deposit(&numbered(MAX_MILESTONES));

    let two = |second: Milestone| {
        Escrow { milestones: vec![&s.env, first.clone(), second], ..escrow.clone() }
    };
    let alike = Milestone { refund_from: first.refund_from + 1, ..first.clone() };
    assert_eq!(s.deposit_error(&two(alike)), Error::InvalidSubject);
    let huge = Milestone { amount: i128::MAX, subject: s.number(7), ..first.clone() };
    assert_eq!(s.deposit_error(&two(huge)), Error::InvalidAmount);
}

#[test]
fn a_proof_only_fits_its_own_escrow() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    let other = s.load(CONCERT).0;
    let mismatched = [
        ("subject", Escrow { milestones: other.milestones, ..escrow.clone() }, Error::InvalidProof),
        ("wallet", Escrow { receiver: Receiver::Wallet(Address::generate(&s.env)), ..escrow.clone() }, Error::InvalidProof),
        ("approver", Escrow { approver: other.approver.clone(), ..escrow.clone() }, Error::UnknownSigner),
    ];
    for (what, escrow, error) in mismatched {
        s.asset().mint(&s.payer, &AMOUNT);
        let id = s.client.deposit(&escrow);
        assert_eq!(s.release_error(&id, &c), error, "{what}");
    }

    // Saying that the expected person sent it does not help.
    s.asset().mint(&s.payer, &AMOUNT);
    let id = s.client.deposit(&with(&Escrow { approver: other.approver.clone(), ..escrow }, |m| m.refund_from += 1));
    let signer = other.approver.get_unchecked(0);
    let posing = Fixture { email: Email { signer, ..c.email }, ..c };
    assert_eq!(s.release_error(&id, &posing), Error::InvalidProof);
}

#[test]
fn altered_proofs_and_nullifiers_are_rejected() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    let id = s.client.deposit(&escrow);

    // Valid curve points, wrong proof.
    let altered = |email| Fixture { email, ..c.clone() };
    let Proof { a, b, c: point } = c.email.proof.clone();
    let swapped = altered(Email { proof: Proof { a: point, b, c: a }, ..c.email.clone() });
    assert_eq!(s.release_error(&id, &swapped), Error::InvalidProof);

    let with_nullifier = |nullifier| altered(Email { nullifier, ..c.email.clone() });
    let next = with_nullifier(c.email.nullifier.add(&s.number(1)));
    assert_eq!(s.release_error(&id, &next), Error::InvalidProof);

    // Same field element, different integer: would let one email be used twice.
    let same = with_nullifier(c.email.nullifier.add(&order(&s.env)));
    assert_eq!(s.release_error(&id, &same), Error::InvalidNullifier);
}

#[test]
fn an_email_from_before_the_deposit_does_not_release_it() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let escrow = with(&escrow, |m| m.email_by += 10);

    s.at(c.sent_at + 1);
    let late = s.client.deposit(&escrow);
    assert_eq!(s.release_error(&late, &c), Error::EmailTooEarly);

    s.at(c.sent_at);
    let on_time = s.client.deposit(&with(&escrow, |m| m.refund_from += 1));
    s.release(&on_time, &c);
    assert_eq!(s.status(&on_time), Status::Paid);
}

#[test]
fn an_email_sent_in_time_can_be_collected_later() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    s.accept_token(&c.wallet);
    let missed = s.client.deposit(&with(&escrow, |m| m.email_by = c.sent_at));
    assert_eq!(s.release_error(&missed, &c), Error::EmailTooLate);

    let id = s.client.deposit(&escrow);
    s.at(escrow.milestones.get_unchecked(0).refund_from - 1);
    s.release(&id, &c);
    assert_eq!(s.status(&id), Status::Paid);
}

#[test]
fn the_date_of_an_email_cannot_be_changed() {
    let s = Setup::new();
    let (escrow, c) = s.load(FLIGHT);
    let id = s.client.deposit(&with(&escrow, |m| (m.email_by, m.refund_from) = (u64::MAX, u64::MAX)));
    let dated = |date| Fixture { email: Email { date, ..c.email.clone() }, ..c.clone() };
    let with_date = |date: &str| dated(bytes(&s.env, date));
    let other = with_date("Fri, 31 Dec 2027 00:00:00 +0000");
    assert_eq!(s.release_error(&id, &other), Error::InvalidProof);

    // Zeros at the end would give the same signals as the genuine date.
    let mut padded = c.email.date.clone();
    padded.push_back(0);
    for unreadable in [with_date(""), with_date("tomorrow"), with_date(&"1".repeat(63)), dated(padded)] {
        assert_eq!(s.release_error(&id, &unreadable), Error::InvalidDate);
    }
}

#[test]
fn an_escrow_for_an_email_waits_until_its_owner_names_a_wallet() {
    let s = Setup::new();
    let ana = s.fixture(WALLET);
    let (escrow, c) = s.load_to_email();
    assert!(c.wallet == ana.wallet);
    s.accept_token(&ana.wallet);
    // Any of the keys that the domain publishes can sign.
    let id = s.client.deposit(&Escrow { receiver: Receiver::Email(vec![&s.env, s.number(7), ana.email.signer.clone()]), ..escrow });

    assert_eq!(s.release_error(&id, &c), Error::NoWallet);
    s.at(ana.sent_at);
    assert_eq!(s.set_wallet(&id, &ana), Ok(()));
    s.release(&id, &c);
    assert_eq!(s.balances(&ana.wallet), [FUNDS - AMOUNT, 0, AMOUNT]);
}

#[test]
fn one_email_names_the_wallet_of_many_escrows() {
    let s = Setup::new();
    let ana = s.fixture(WALLET);
    // Long after it was sent, and once in each escrow.
    s.at(ana.sent_at + 100 * GRACE);
    let (escrow, _) = s.load_to_email();
    for amount in [1, 2] {
        let id = s.client.deposit(&with(&escrow, |m| (m.amount, m.email_by, m.refund_from) = (amount, u64::MAX, u64::MAX)));
        assert_eq!(s.named(&id), None);
        assert_eq!(s.set_wallet(&id, &ana), Ok(()));
        assert_eq!(s.named(&id), Some(ana.wallet.clone()));
    }
}

#[test]
fn an_escrow_without_a_wallet_goes_back() {
    let s = Setup::new();
    let (escrow, _) = s.load_to_email();
    let id = s.client.deposit(&escrow);
    s.at(escrow.milestones.get_unchecked(0).refund_from);
    s.client.refund(&id, &0);
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}

#[test]
fn only_a_newer_email_changes_the_wallet() {
    let s = Setup::new();
    let [first, second] = [WALLET, MOVED].map(|source| s.fixture(source));
    // The same address with other capitals is the same person.
    assert!(json(WALLET)["sender"] != json(MOVED)["sender"]);
    assert!(first.email.signer == second.email.signer);
    let (escrow, c) = s.load_to_email();
    let id = s.client.deposit(&escrow);
    s.at(first.sent_at);
    assert_eq!(s.set_wallet(&id, &first), Ok(()));
    assert_eq!(s.set_wallet(&id, &first), Err(Error::EmailTooEarly));
    assert_eq!(s.set_wallet(&id, &second), Ok(()));
    assert_eq!(s.named(&id), Some(second.wallet));
    assert_eq!(s.set_wallet(&id, &first), Err(Error::EmailTooEarly));

    // A proof made for the old wallet is no longer good.
    assert_eq!(s.release_error(&id, &c), Error::InvalidProof);
}

#[test]
fn a_wallet_is_only_set_by_an_email_that_names_it() {
    let s = Setup::new();
    let ana = s.fixture(WALLET);
    s.at(ana.sent_at);
    let (escrow, approval) = s.load_to_email();
    let id = s.client.deposit(&escrow);
    let email = |change: fn(&mut Email, &Env)| {
        let mut forged = ana.clone();
        change(&mut forged.email, &s.env);
        forged
    };
    let forged = [
        ("wallet", Fixture { wallet: Address::generate(&s.env), ..ana.clone() }, Error::InvalidProof),
        ("date", email(|e, env| e.date = bytes(env, "Thu, 1 Jan 2026 00:00:00 +0000")), Error::InvalidProof),
        ("nullifier", email(|e, env| e.nullifier = order(env)), Error::InvalidNullifier),
        ("person", approval.clone(), Error::UnknownSigner),
        ("claimed person", Fixture { email: Email { signer: ana.email.signer.clone(), ..approval.email }, ..approval }, Error::InvalidProof),
    ];
    for (what, forged, error) in forged {
        assert_eq!(s.set_wallet(&id, &forged), Err(error), "{what}");
    }
    assert_eq!(s.named(&id), None);
}

#[test]
fn an_approval_does_not_name_a_wallet_even_from_the_receiver() {
    let s = Setup::new();
    let (escrow, approval) = s.load(FLIGHT);
    s.at(approval.sent_at);
    let id = s.client.deposit(&Escrow { receiver: Receiver::Email(escrow.approver.clone()), ..escrow });
    assert_eq!(s.set_wallet(&id, &approval), Err(Error::InvalidProof));
}

#[test]
fn the_wallet_that_the_payer_wrote_cannot_be_changed() {
    let s = Setup::new();
    let ana = s.fixture(WALLET);
    s.at(ana.sent_at);
    let id = s.client.deposit(&s.load(FLIGHT).0);
    assert_eq!(s.set_wallet(&id, &ana), Err(Error::InvalidReceiver));
}

#[test]
fn an_email_from_the_future_does_not_name_a_wallet() {
    let s = Setup::new();
    let ana = s.fixture(WALLET);
    let id = s.client.deposit(&s.load_to_email().0);
    s.at(ana.sent_at - CLOCK_SLACK - 1);
    assert_eq!(s.set_wallet(&id, &ana), Err(Error::EmailTooLate));
    s.at(ana.sent_at - CLOCK_SLACK);
    assert_eq!(s.set_wallet(&id, &ana), Ok(()));
}

#[test]
fn people_need_a_few_valid_fingerprints() {
    let s = Setup::new();
    let (escrow, _) = s.load(FLIGHT);
    for signers in [s.signers(0), s.signers(MAX_SIGNERS + 1), vec![&s.env, order(&s.env)]] {
        assert_eq!(s.deposit_error(&Escrow { approver: signers.clone(), ..escrow.clone() }), Error::InvalidApprover);
        assert_eq!(s.deposit_error(&Escrow { receiver: Receiver::Email(signers), ..escrow.clone() }), Error::InvalidReceiver);
    }
    let most = s.signers(MAX_SIGNERS);
    s.client.deposit(&Escrow { approver: most.clone(), receiver: Receiver::Email(most), ..escrow });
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
