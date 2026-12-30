use postpaid::{Escrow, Milestone, Postpaid, PostpaidClient, Receiver, Status};
use signed_email::VerifyingKey;
use soroban_sdk::{
    Address, BytesN, Env, IntoVal, U256, Val, Vec,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    symbol_short,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec,
};

use crate::{Together, TogetherClient};

const FUNDS: i128 = 1_000;

struct Setup {
    env: Env,
    together: TogetherClient<'static>,
    postpaid: PostpaidClient<'static>,
    token: TokenClient<'static>,
    payer: Address,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        // Deposits never read the key.
        let g1 = || Bn254G1Affine::from_bytes(BytesN::from_array(&env, &[0; 64]));
        let g2 = || Bn254G2Affine::from_bytes(BytesN::from_array(&env, &[0; 128]));
        let key = VerifyingKey { alpha: g1(), beta: g2(), gamma: g2(), delta: g2(), ic: vec![&env, g1()] };
        let postpaid = PostpaidClient::new(&env, &env.register(Postpaid, (key,)));
        let together = TogetherClient::new(&env, &env.register(Together, (postpaid.address.clone(),)));
        let asset = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        let payer = Address::generate(&env);
        StellarAssetClient::new(&env, &asset).mint(&payer, &FUNDS);
        Setup { token: TokenClient::new(&env, &asset), together, postpaid, payer, env }
    }

    /// An escrow for the owner of an email address, whose fingerprint is `person`.
    fn escrow(&self, person: u32, amount: i128) -> Escrow {
        let number = |value| U256::from_u32(&self.env, value);
        Escrow {
            payer: self.payer.clone(),
            receiver: Receiver::Email(vec![&self.env, number(person)]),
            token: self.token.address.clone(),
            approver: vec![&self.env, number(1)],
            milestones: vec![&self.env, Milestone { amount, subject: number(person), email_by: 100, refund_from: 200 }],
        }
    }

    fn list(&self, escrows: &[Escrow]) -> Vec<Val> {
        let mut list = Vec::new(&self.env);
        for escrow in escrows {
            list.push_back(escrow.clone().into_val(&self.env));
        }
        list
    }
}

#[test]
fn one_signature_opens_an_escrow_for_each_person() {
    let s = Setup::new();
    let escrows = [s.escrow(10, 300), s.escrow(11, 200)];
    let list = s.list(&escrows);
    let ids = s.together.deposit(&s.payer, &list);

    // The payer signed once, and that signature shows every deposit.
    let auths = s.env.auths();
    let [(who, AuthorizedInvocation { function, sub_invocations })] = auths.as_slice() else { panic!("not one signature") };
    assert_eq!(who, &s.payer);
    let call = (s.together.address.clone(), symbol_short!("deposit"), (s.payer.clone(), list).into_val(&s.env));
    assert_eq!(function, &AuthorizedFunction::Contract(call));
    assert_eq!(sub_invocations.len(), 2);

    assert_eq!(ids.len(), 2);
    for (id, amount) in ids.iter().zip([300, 200]) {
        let record = s.postpaid.get(&id);
        assert_eq!(record.escrow.payer, s.payer);
        assert_eq!(record.escrow.milestones.get_unchecked(0).amount, amount);
        assert_eq!(record.outcomes.get_unchecked(0).status, Status::Open);
    }
    let balance = |of: &Address| s.token.balance(of);
    assert_eq!([balance(&s.payer), balance(&s.postpaid.address), balance(&s.together.address)], [500, 500, 0]);
}

#[test]
fn one_bad_escrow_stops_them_all() {
    let s = Setup::new();
    for bad in [s.escrow(11, 0), s.escrow(11, FUNDS), s.escrow(10, 300)] {
        assert!(s.together.try_deposit(&s.payer, &s.list(&[s.escrow(10, 300), bad])).is_err());
        assert_eq!(s.token.balance(&s.payer), FUNDS);
    }
}

#[test]
fn nobody_can_spend_the_money_of_somebody_else() {
    let s = Setup::new();
    let thief = Address::generate(&s.env);
    let list = s.list(&[s.escrow(10, 300)]);
    // The thief signs for themselves, but the escrow names another payer.
    let args = (thief.clone(), list.clone()).into_val(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &thief,
        invoke: &MockAuthInvoke { contract: &s.together.address, fn_name: "deposit", args, sub_invokes: &[] },
    }]);
    assert!(s.together.try_deposit(&thief, &list).is_err());
    assert_eq!(s.token.balance(&s.payer), FUNDS);
}
