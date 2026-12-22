# We Regret

*Get paid when the email says "we regret to inform you."*

A cancelled flight, a cancelled concert: the proof is already in your inbox, signed by the company that let you down. We Regret lets a Stellar contract check that email without seeing it. You prove in zero knowledge that a given sender signed a given Subject, and the contract accepts the claim.

> **Status: feasibility stage.** The path from signed email to on-chain check works on testnet. Claims are recorded, but **no funds move yet**, and there is no web app. See [What is not done](#what-is-not-done).

## How it works

1. Mail servers sign the emails they send (DKIM). The signature covers the Subject.
2. A **rule** in the contract names a sender, by the hash of its DKIM key, and the Subject it must write: `prefix + reference + suffix`.
3. A **cover** ties a holder to a rule and a reference, such as `WR123 on 2026-12-28`.
4. The holder proves in zero knowledge that the email carries the sender's signature over that exact Subject. The recipient and the rest of the email stay private.
5. The contract builds the expected Subject itself, checks the proof with Stellar's native BN254 pairing, and marks the email as used.

A new kind of email needs a new rule, not a new circuit. The flight and the concert below use the same circuit and the same contract.

## Verify on testnet

Contract and transactions are in [`deployments/testnet.json`](deployments/testnet.json).

| Claim | Transaction |
|---|---|
| Flight cancelled | [`2054bb79…`](https://stellar.expert/explorer/testnet/tx/2054bb79980ac595767200bd7c9eb470773055878f14c0689899c5d9dd820c80) |
| Concert cancelled | [`ab241ab2…`](https://stellar.expert/explorer/testnet/tx/ab241ab299f1c77176a20c2d0c7c3d98f5d65ff7399228758d9e7d1152b191f7) |

Rejected claims leave no transaction: they fail in simulation. `scripts/testnet-check.sh` reproduces them.

## How to run

You need Docker; creating the keys was tested with 8 GB of memory. Everything runs in one toolbox container.

```sh
docker compose build
docker compose run --rm tools bash -c "cd contracts && cargo test && stellar contract build"
```

To repeat the testnet run with your own accounts, first create them and make proofs for your holder:

```sh
docker compose run --rm tools bash -c '
  for k in admin holder; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs          # test emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 600 MB, then creates the keys
  node scripts/test-circuit.mjs
  node scripts/prove.mjs $(stellar keys address holder)'
docker compose run --rm tools scripts/testnet-check.sh
```

## What is not done

- **The emails are synthetic.** They come from reserved `.example` domains and are signed with keys generated in this repo's scripts. No real airline or ticket seller sent them.
- **No payout.** The contract records a claim and emits an event. It holds no funds.
- **No protection against late covers.** Nothing yet stops someone from opening a cover after learning of the cancellation.
- **Sender keys are registered by an admin**, who is trusted to copy them from DNS correctly.
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 640 bytes with padding, and Subjects up to 124 bytes.
- **Not audited.** Testnet only. Selling insurance needs a license; this is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/we-regret/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. No code was taken from them.
