//! The smallest contract that uses `signed-email`, to start another one from
//! it: the people on a list agree to something, each one with an email. Its
//! tests are the ones of the crate, with real proofs of circuits/fixtures.

use serde_json::Value;
use signed_email::{Email, FIELD_ORDER, MAX_SIGNERS, Proof, Rejection, Subject, VerifyingKey, are_signers, check, is_signal};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, contract, contracterror, contractimpl, contracttype,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::Address as _,
    vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Error {
    InvalidSigners = 1,
    NotOnTheList = 2,
    InvalidProof = 3,
    AlreadyUsed = 4,
}

#[contracttype]
pub enum DataKey {
    /// From `circuits/fixtures/verifying_key.json`, or from your own key.
    Key,
    /// The fingerprints of the people who can agree.
    People,
    /// The fingerprint of the Subject that their emails need.
    Subject,
    /// The emails that were already used.
    Used(U256),
}

#[contract]
pub struct Agreement;

#[contractimpl]
impl Agreement {
    pub fn __constructor(env: Env, key: VerifyingKey, people: Vec<U256>, subject: U256) -> Result<(), Error> {
        if !are_signers(&env, &people) || !is_signal(&env, &subject) {
            return Err(Error::InvalidSigners);
        }
        let store = env.storage().instance();
        store.set(&DataKey::Key, &key);
        store.set(&DataKey::People, &people);
        store.set(&DataKey::Subject, &subject);
        Ok(())
    }

    /// Anyone can hand in the proof: it only works for the `claimant` that it
    /// was made for. The contract has to remember which emails it used.
    pub fn agree(env: Env, email: Email, claimant: Address) -> Result<(), Error> {
        let store = env.storage().instance();
        let [key, people, subject] = [DataKey::Key, DataKey::People, DataKey::Subject];
        let (key, people, subject) = (store.get(&key).unwrap(), store.get(&people).unwrap(), store.get(&subject).unwrap());
        check(&env, &key, &people, Subject::Hidden(subject), &email, &claimant).map_err(|reason| match reason {
            Rejection::UnknownSigner => Error::NotOnTheList,
            Rejection::InvalidNullifier | Rejection::InvalidProof => Error::InvalidProof,
        })?;
        let used = DataKey::Used(email.nullifier);
        if env.storage().persistent().has(&used) {
            return Err(Error::AlreadyUsed);
        }
        env.storage().persistent().set(&used, &true);
        Ok(())
    }
}

const KEY: &str = include_str!("../../../circuits/fixtures/verifying_key.json");
/// Its Subject is hidden: only its fingerprint is known.
const HIDDEN: &str = include_str!("../../../circuits/fixtures/flight.claim.json");
/// Of someone else, about something else.
const OTHER: &str = include_str!("../../../circuits/fixtures/concert.claim.json");
/// This one shows its Subject.
const SHOWN: &str = include_str!("../../../circuits/fixtures/approval.claim.json");

fn json(source: &str) -> Value {
    serde_json::from_str(source).unwrap()
}
fn point<const N: usize>(env: &Env, value: &Value) -> BytesN<N> {
    let mut bytes = [0; N];
    hex::decode_to_slice(value.as_str().unwrap(), &mut bytes).unwrap();
    BytesN::from_array(env, &bytes)
}
fn g1(env: &Env, value: &Value) -> Bn254G1Affine {
    Bn254G1Affine::from_bytes(point(env, value))
}
fn g2(env: &Env, value: &Value) -> Bn254G2Affine {
    Bn254G2Affine::from_bytes(point(env, value))
}
fn number(env: &Env, value: &Value) -> U256 {
    let ten = U256::from_u32(env, 10);
    value.as_str().unwrap().bytes().fold(U256::from_u32(env, 0), |sum, digit| sum.mul(&ten).add(&U256::from_u32(env, (digit - b'0').into())))
}
fn text(env: &Env, value: &Value) -> Bytes {
    Bytes::from_slice(env, value.as_str().unwrap().as_bytes())
}

fn key(env: &Env) -> VerifyingKey {
    let key = json(KEY);
    let mut ic = Vec::new(env);
    for point in key["ic"].as_array().unwrap() {
        ic.push_back(g1(env, point));
    }
    VerifyingKey { alpha: g1(env, &key["alpha"]), beta: g2(env, &key["beta"]), gamma: g2(env, &key["gamma"]), delta: g2(env, &key["delta"]), ic }
}

/// An email, the wallet that its proof is for, and the fingerprint of its Subject.
fn email(env: &Env, source: &str) -> (Email, Address, U256) {
    let claim = json(source);
    let proof = Proof { a: g1(env, &claim["proof"]["a"]), b: g2(env, &claim["proof"]["b"]), c: g1(env, &claim["proof"]["c"]) };
    let email = Email { signer: number(env, &claim["signer"]), nullifier: number(env, &claim["nullifier"]), date: text(env, &claim["date"]), proof };
    (email, Address::from_str(env, claim["claimant"].as_str().unwrap()), number(env, &claim["subjectHash"]))
}

/// The same number plus the order of the field: the circuit cannot tell them apart.
fn twin(env: &Env, value: &U256) -> U256 {
    value.add(&U256::from_be_bytes(env, &Bytes::from_array(env, &FIELD_ORDER)))
}

#[test]
fn someone_on_the_list_agrees_once_with_an_email() {
    let env = Env::default();
    let (email, claimant, subject) = email(&env, HIDDEN);
    let client = AgreementClient::new(&env, &env.register(Agreement, (key(&env), vec![&env, email.signer.clone()], subject)));
    assert_eq!(client.try_agree(&email, &Address::generate(&env)), Err(Ok(Error::InvalidProof)));
    client.agree(&email, &claimant);
    assert_eq!(client.try_agree(&email, &claimant), Err(Ok(Error::AlreadyUsed)));
}

#[test]
fn a_proof_says_only_what_its_email_said() {
    let env = Env::default();
    let (key, (real, claimant, subject), (other, ..)) = (key(&env), email(&env, HIDDEN), email(&env, OTHER));
    let people = vec![&env, other.signer.clone(), real.signer.clone()];
    let try_with = |email: &Email, subject: &U256| check(&env, &key, &people, Subject::Hidden(subject.clone()), email, &claimant);
    assert!(try_with(&real, &subject).is_ok());

    let changed = [
        Email { signer: other.signer.clone(), ..real.clone() },
        Email { nullifier: other.nullifier.clone(), ..real.clone() },
        Email { date: Bytes::from_slice(&env, b"Sat, 26 Dec 2026 07:48:57 +0000"), ..real.clone() },
        Email { proof: other.proof.clone(), ..real.clone() },
    ];
    for email in &changed {
        assert!(matches!(try_with(email, &subject), Err(Rejection::InvalidProof)));
    }
    assert!(matches!(try_with(&real, &U256::from_u32(&env, 1)), Err(Rejection::InvalidProof)));
    let shown = Subject::Shown(text(&env, &json(HIDDEN)["subject"]));
    assert!(matches!(check(&env, &key, &people, shown, &real, &claimant), Err(Rejection::InvalidProof)));
    let strangers = vec![&env, other.signer];
    assert!(matches!(check(&env, &key, &strangers, Subject::Hidden(subject), &real, &claimant), Err(Rejection::UnknownSigner)));
}

#[test]
fn an_email_can_show_its_subject() {
    let env = Env::default();
    let (key, (email, claimant, _)) = (key(&env), email(&env, SHOWN));
    let people = vec![&env, email.signer.clone()];
    let mut subject = text(&env, &json(SHOWN)["subject"]);
    assert!(check(&env, &key, &people, Subject::Shown(subject.clone()), &email, &claimant).is_ok());
    subject.set(0, b'X');
    assert!(matches!(check(&env, &key, &people, Subject::Shown(subject), &email, &claimant), Err(Rejection::InvalidProof)));
}

#[test]
fn the_same_email_has_no_second_name() {
    let env = Env::default();
    let (key, (real, claimant, subject)) = (key(&env), email(&env, HIDDEN));
    let people = vec![&env, real.signer.clone()];
    let again = Email { nullifier: twin(&env, &real.nullifier), ..real.clone() };
    assert!(matches!(check(&env, &key, &people, Subject::Hidden(subject), &again, &claimant), Err(Rejection::InvalidNullifier)));
    assert!(is_signal(&env, &real.nullifier) && !is_signal(&env, &again.nullifier));
}

#[test]
fn a_list_has_one_to_eight_real_fingerprints() {
    let env = Env::default();
    let list = |count: u32| {
        let mut people = Vec::new(&env);
        (0..count).for_each(|person| people.push_back(U256::from_u32(&env, person)));
        people
    };
    assert!(are_signers(&env, &list(1)) && are_signers(&env, &list(MAX_SIGNERS)));
    assert!(!are_signers(&env, &list(0)) && !are_signers(&env, &list(MAX_SIGNERS + 1)));
    assert!(!are_signers(&env, &vec![&env, twin(&env, &U256::from_u32(&env, 1))]));
}
