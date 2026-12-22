# We Regret

*Use a signed email as proof for a payment.*

We Regret is a general-purpose engine for conditional payments on Stellar. A payer defines a rule for who must sign an email and what the subject must say. The claimant proves that the email satisfies the rule without publishing the recipient or the message body.

> **Testnet demo.** The web app verifies two existing claims from synthetic emails. **No funds move.** See [What is not done](#what-is-not-done).

## How it works

1. Mail servers sign the emails they send (DKIM). The signature covers the Subject.
2. A **rule** in the contract identifies a sender by the hash of its DKIM key and defines the required subject as `prefix + reference + suffix`.
3. A **cover** ties a holder to a rule and a reference, such as an order number.
4. The holder proves in zero knowledge that the email carries the sender's signature over that exact Subject. The recipient and the rest of the email stay private.
5. The contract builds the expected Subject itself, checks the proof with Stellar's native BN254 pairing, and marks the email as used.

New payment conditions use the same circuit and contract with different rules.

## Testnet examples

These two examples illustrate different rules. The contract and transactions are in [`deployments/testnet.json`](deployments/testnet.json).

| Claim | Transaction |
|---|---|
| Flight cancelled | [`2054bb79…`](https://stellar.expert/explorer/testnet/tx/2054bb79980ac595767200bd7c9eb470773055878f14c0689899c5d9dd820c80) |
| Concert cancelled | [`ab241ab2…`](https://stellar.expert/explorer/testnet/tx/ab241ab299f1c77176a20c2d0c7c3d98f5d65ff7399228758d9e7d1152b191f7) |

Rejected claims leave no transaction: they fail in simulation. `scripts/testnet-check.sh` reproduces them.

## How to run

### Try the web demo

From the repository root, use Node.js 22.12 or newer and npm. No wallet, Docker, private keys or environment variables are needed.

```sh
cd web && npm ci && npm run dev
```

Open the local URL printed by Vite. Select **Try an example**, pick a message, inspect the original email and select **Verify claim**. The browser verifies the saved Groth16 proof against the subject, sender key hash, email nullifier and claimant. It then fetches the public transaction's operations from Stellar Testnet Horizon and matches the contract, method, cover ID, nullifier and proof. **View transaction** opens the original receipt. If Horizon is unreachable or testnet history expires, the local proof check and the lookup have separate results.

Select **Choose an .eml file** or drop one onto the file control to preview its sender and subject locally. The browser reads up to 64 KiB to find the headers and never uploads the file. Only a complete match with a supplied example, allowing for line ending differences, can use its saved proof. All other previews are unverified. The browser does not create a new proof or submit a claim.

In `web/`, run `npm run build` to create the static site in `dist/` and `npm run preview` to serve it. For browser tests, run `npx playwright install chromium` once, then `npm test`. Tests use the real proof verifier and simulated Horizon responses. Use `LIVE_TESTNET=1 npm test` to check both successful claims against live testnet records.

### Reproduce the circuit and contract run

You need Docker for this step. Key creation was tested with 8 GB of memory. Everything runs in one toolbox container.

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

- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated in this repo's scripts.
- **Read-only web demo.** The web build uses the fixtures and deployment from the same testnet run. If you regenerate them, finish the testnet run and rebuild the site. The sample cover IDs follow the order in `scripts/testnet-check.sh`.
- **No payout.** The contract records a claim and emits an event. It holds no funds.
- **No protection against late covers.** A holder can currently open a cover after the payment condition is already met.
- **Sender keys are registered by an admin**, who is trusted to copy them from DNS correctly.
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 640 bytes with padding, and Subjects up to 124 bytes.
- **Not audited.** Testnet only. Selling insurance needs a license; this is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/we-regret/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [PostalMime](https://github.com/postalsys/postal-mime) (MIT-0), [Vite](https://github.com/vitejs/vite) (MIT), [Public Sans](https://github.com/uswds/public-sans) and [Source Serif 4](https://github.com/adobe-fonts/source-serif) (OFL-1.1). The sky illustration was generated for this demo with OpenAI ImageGen.

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. No code was taken from them.
