# We Regret

*Use a signed email as proof for a payment.*

We Regret is a general-purpose engine for conditional payments on Stellar. Anyone can create a rule: who must sign an email, what its subject must say and how much that pays. The claimant proves that an email satisfies the rule without publishing the recipient or the message body, and the contract pays them.

> **Testnet demo.** The contract holds and pays test XLM. The web app checks two claims that were already paid; creating rules and sending new claims is done with scripts for now. The emails are synthetic. See [What is not done](#what-is-not-done).

## How it works

1. Mail servers sign the emails they send (DKIM). The signature covers the Subject.
2. A payer creates a **rule**. It identifies a sender by the hash of its DKIM key, defines the required subject as `prefix + reference + suffix`, and sets the token and the payout.
3. The payer opens a **cover** for a holder and a reference, such as an order number, with a deadline. The payout moves into the contract at that moment, so an open cover can always pay.
4. The holder proves in zero knowledge that the email carries the sender's signature over that exact Subject. The recipient and the rest of the email stay private.
5. The contract builds the expected Subject itself, checks the proof with Stellar's native BN254 pairing, marks the email as used for that rule, and pays the holder.
6. If nobody claims before the deadline, the payout goes back to the payer.

New payment conditions use the same circuit and contract with different rules. The contract has no admin: nobody can change a rule or move the funds of a cover.

| Function | Who can call it |
|---|---|
| `create_rule(rule)` | Anyone, as the payer |
| `open_cover(rule_id, holder, reference, expires_at)` | The rule's payer, who deposits the payout |
| `claim(cover_id, nullifier, proof)` | Anyone; it only pays the cover's holder |
| `refund(cover_id)` | Anyone, after the deadline; it only pays the payer |

## Testnet examples

Two independent payers, each with their own rule, on the same contract. The contract, covers and transactions are in [`deployments/testnet.json`](deployments/testnet.json).

| Example | Holder paid 50 test XLM | Expired cover refunded |
|---|---|---|
| Flight cancelled | [`1d2b37f4…`](https://stellar.expert/explorer/testnet/tx/1d2b37f42c8ecfe6127d9dd318f2ec0ab0eb77efaa7270226e8aa3017ba9f235) | [`4d21e0d1…`](https://stellar.expert/explorer/testnet/tx/4d21e0d1bc320328a09027104b1c29857f507e80b071ddbe02b75fd001b962c1) |
| Concert cancelled | [`a0ddd7dc…`](https://stellar.expert/explorer/testnet/tx/a0ddd7dce30a33286409b514def41b42bcbea48cf364d716fe7648d00383df87) | [`ff7bf586…`](https://stellar.expert/explorer/testnet/tx/ff7bf5864a8f809b31c6e8b18171688d48dedfc766ea62cc8fb7ced70a027864) |

Rejected claims leave no transaction: they fail in simulation. `scripts/testnet-check.sh` reproduces them.

## How to run

### Try the web demo

From the repository root, use Node.js 22.12 or newer and npm. No wallet, Docker, private keys or environment variables are needed.

```sh
cd web && npm ci && npm run dev
```

Open the local URL printed by Vite. Select **Try an example**, pick a message, inspect the original email and select **Verify claim**. The browser verifies the saved Groth16 proof against the subject, sender key hash, email nullifier and claimant. It then fetches the public transaction's operations from Stellar Testnet Horizon and matches the contract, method, cover ID, nullifier and proof, and the payout reaching the holder. **View transaction** opens the original receipt. If Horizon is unreachable or testnet history expires, the local proof check and the lookup have separate results.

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
  for k in payer1 payer2 holder; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs          # test emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 600 MB, then creates the keys
  node scripts/test-circuit.mjs
  node scripts/prove.mjs $(stellar keys address holder)'
docker compose run --rm tools scripts/testnet-check.sh
```

## What is not done

- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated in this repo's scripts.
- **Read-only web demo.** The web build uses the fixtures and deployment from the same testnet run. If you regenerate them, finish the testnet run and rebuild the site.
- **The contract does not check when an email was signed.** Only the payer can open a cover, so holders cannot cover themselves after the fact, but a payer who opens one late may pay for an email that already exists.
- **The contract does not check who owns a sender key.** The payer copies it from DNS into the rule. A holder should compare it with the sender's DNS record before relying on a cover. If the sender changes its key, the rule stops matching new emails.
- **Holders must be able to receive the token.** For anything other than XLM, an account needs a trustline first. A claim that cannot pay changes nothing and can be retried before the deadline.
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 640 bytes with padding, and Subjects up to 124 bytes.
- **Not audited.** Testnet only. Selling insurance needs a license; this is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/we-regret/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [PostalMime](https://github.com/postalsys/postal-mime) (MIT-0), [Vite](https://github.com/vitejs/vite) (MIT), [Public Sans](https://github.com/uswds/public-sans) and [Source Serif 4](https://github.com/adobe-fonts/source-serif) (OFL-1.1). The sky illustration was generated for this demo with OpenAI ImageGen.

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. No code was taken from them.
