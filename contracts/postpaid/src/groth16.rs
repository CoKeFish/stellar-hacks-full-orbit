//! Groth16 verification over BN254, using the protocol's native pairing.

use soroban_sdk::{
    Env, Vec, contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec,
};

#[contracttype]
#[derive(Clone)]
pub struct VerifyingKey {
    pub alpha: Bn254G1Affine,
    pub beta: Bn254G2Affine,
    pub gamma: Bn254G2Affine,
    pub delta: Bn254G2Affine,
    pub ic: Vec<Bn254G1Affine>,
}

#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: Bn254G1Affine,
    pub b: Bn254G2Affine,
    pub c: Bn254G1Affine,
}

/// Checks `e(-A, B) * e(alpha, beta) * e(IC(public), gamma) * e(C, delta) == 1`.
pub fn verify(env: &Env, vk: &VerifyingKey, proof: &Proof, public: &Vec<Bn254Fr>) -> bool {
    if public.len() + 1 != vk.ic.len() {
        return false;
    }
    let bn = env.crypto().bn254();
    let mut acc = vk.ic.get_unchecked(0);
    for (signal, point) in public.iter().zip(vk.ic.iter().skip(1)) {
        acc = bn.g1_add(&acc, &bn.g1_mul(&point, &signal));
    }
    let g1 = vec![env, -proof.a.clone(), vk.alpha.clone(), acc, proof.c.clone()];
    let g2 = vec![
        env,
        proof.b.clone(),
        vk.beta.clone(),
        vk.gamma.clone(),
        vk.delta.clone(),
    ];
    bn.pairing_check(g1, g2)
}
