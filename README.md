# We Regret

*Promise a payment. Let a signed email release it.*

We Regret is a general-purpose engine for conditional payments on Stellar. A payer deposits money and chooses which email releases it: who sends it and its exact subject. When the email arrives, the receiver drops it on a link and gets paid. Nobody has to approve it, and the email never leaves the receiver's computer: the contract only sees a zero-knowledge proof.

> **Testnet demo.** Everything below works on Stellar Testnet with test XLM. Not audited and not for real funds. See [What is not done](#what-is-not-done).

## How it works

| Who | What they do |
|---|---|
| **Payer** | Chooses a past email from the sender, writes the subject to wait for, and signs once. The money moves into the contract. |
| **Sender** | Nothing new. Mail servers already sign what they send (DKIM). The sender does not join or even know. |
| **Receiver** | Opens the payer's link and drops the email. No wallet or fees needed. |
| **Contract** | Holds the money, checks the proof and pays. If no email comes before the deadline, the money goes back to the payer. |

1. The payer's browser reads the past email, checks its signature against the sender's DNS record and takes the sender's address and key from it.
2. `create` stores the payment and takes the deposit. Its id, the hash of its content, is the link.
3. The receiver's browser checks the email, asks the contract whether it can still release the payment, and makes a Groth16 proof: *the holder of this key signed an email from this address with this subject, and this receiver presents it*. The recipient and the message stay private.
4. `claim` rebuilds every public input except the email's nullifier from its own storage, checks the proof with Stellar's native BN254 pairing, marks the email as used and pays.

| Function | Who can call it |
|---|---|
| `create(payment)` | Anyone, as the payer of their own money |
| `claim(id, nullifier, proof)` | Anyone; it only pays the receiver named in the payment |
| `refund(id)` | Anyone, after the deadline; it only pays the payer |
| `get(id)` | Anyone |

There is no admin: nobody can change a payment or move its money elsewhere. One circuit and one contract serve any sender and subject.

## How to run

You need Node.js 22.12 or newer and npm.

```sh
cd web && npm ci && npm run dev
```

Open the local URL that Vite prints. No wallet, keys or environment variables are needed: the app can create a funded testnet wallet in the browser. Freighter also works for the deposit.

**Try the whole flow alone:**

1. **Promise a payment**, then *Use a simulated sender*. The browser signs emails as a made-up company.
2. *Use a test address of mine*, then **Deposit 50 XLM** with the *Test wallet*.
3. On the payment page, **Simulate the email arriving**. The browser makes the proof and the contract pays. This step needs the prover files.

To use a real sender, choose an `.eml` file of an email that you received. **Paid examples**, at the foot of the page, checks two saved proofs and their transactions without the prover files.

### Prover files

The proof is made in the browser, which needs the proving key: 241 MB the first time, kept afterwards. The files are too large for git, and **a claim on the deployed contract only works with the key that matches it**. The app looks for them in `web/public/prover/`, or in the address given by `VITE_PROVER_URL`.

To create your own key and a contract that matches it, use Docker with 8 GB of memory:

```sh
docker compose build
docker compose run --rm tools bash -c '
  for k in payer1 payer2 holder; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs          # example emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 1.2 GB, then creates the key and the prover files
  node scripts/prove.mjs $(stellar keys address holder)
  cd ../contracts && stellar contract build'
docker compose run --rm tools scripts/testnet-check.sh   # deploys and updates deployments/testnet.json
```

### Tests

```sh
docker compose run --rm tools bash -c 'cd contracts && cargo test'                  # contract, with real proofs
docker compose run --rm tools node circuits/scripts/test-circuit.mjs                 # genuine and forged emails
docker compose run --rm tools node circuits/scripts/test-real-emails.mjs             # emails signed by iCloud and Outlook
cd web && npx playwright install chromium && npm test                                # screens, offline
LIVE_TESTNET=1 npm test                                                              # two people, a real proof, testnet
```

The circuit tests need `setup.sh`, and the live one needs the prover files. The web app is a static site: `npm run build` writes it to `web/dist/`.

## Testnet examples

Two independent payers on the same contract, [`CDWXVYP5…`](https://stellar.expert/explorer/testnet/contract/CDWXVYP5FQJWBU5Y3MBHSQ6FJBJGPHVGXZOJR3POWT7SZHBXCHWZWAA6). `scripts/testnet-check.sh` made these transactions and also checks what must be rejected: another subject, a second claim and an early refund. All ids are in [`deployments/testnet.json`](deployments/testnet.json).

| Example | Receiver paid 50 test XLM | Unclaimed payment returned |
|---|---|---|
| Flight cancelled | [`5b9a9b9d…`](https://stellar.expert/explorer/testnet/tx/5b9a9b9d80f51dbb7b5dd24f4e6db72549bdfbc5ab9ed7ade884ddde7441d59a) | [`acb26a5c…`](https://stellar.expert/explorer/testnet/tx/acb26a5c8edb998544d1750482ac2898026064b13a56846b504cf4ada51c522a) |
| Concert cancelled | [`59bc2ca7…`](https://stellar.expert/explorer/testnet/tx/59bc2ca74f67f44f1ebe216cfe882ba8f97b4db8ea207367d7543c7d86c3b5ad) | [`a1a91bbb…`](https://stellar.expert/explorer/testnet/tx/a1a91bbbeaa7f96f64a0fb13ad75822bea5a58a006d7d50386b147d3462f683e) |

## What is not done

- **Known bugs in the web app, being fixed.** A crafted signing domain can make a sample email look signed by another company, so do not trust the green check yet. The app also labels every payment as XLM, although the contract accepts any token.
- **Someone else's email can release a payment.** The proof does not cover the recipient. If the subject is generic, the receiver can use an email that was sent to another person. Wait for a subject with a unique reference.
- **The deadline is for claiming, not for the arrival of the email.** An email that arrives in time but is claimed late does not pay.
- **No public demo or download of the prover files yet.** Until then, new claims need your own key and contract, as described above.
- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated by this repo's scripts. The simulated sender's key lives in your browser.
- **The contract does not check when an email was signed.** Only the payer can create a payment, so receivers cannot set one up after the fact, but an email from before the payment can release it if the sender and the subject match.
- **The contract does not check who owns a key.** It cannot read DNS. The payment page does, and warns the receiver when the sender does not publish the key in the payment.
- **If the sender changes its key** before the email arrives, the email cannot release the payment and the money goes back to the payer.
- **Only the sender and the subject are proved**, not the message. Subjects with accents or symbols must match a past email exactly.
- **Someone pays the network fee.** On testnet it is a throwaway account that the browser creates. Mainnet would need a sponsor or the receiver's own wallet.
- **Proving needs a computer.** The browser uses hundreds of megabytes of memory. Phones are not tested.
- **Freighter is integrated but only the test wallet has automated tests.**
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 1,015 bytes, sender addresses up to 93 and subjects up to 124.
- **Selling insurance needs a license.** This is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/we-regret/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [Freighter API](https://github.com/stellar/freighter) (Apache-2.0), [poseidon-lite](https://github.com/vimwitch/poseidon-lite) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [Public Sans](https://github.com/uswds/public-sans) and [Source Serif 4](https://github.com/adobe-fonts/source-serif) (OFL-1.1). The sky illustration was generated for this demo with OpenAI ImageGen.

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. No code was taken from them.

## License

[GPL-3.0](LICENSE). The circuits and the browser prover build on circomlib and snarkjs, which use the same license.
