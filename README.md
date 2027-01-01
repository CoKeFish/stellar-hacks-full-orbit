# Postpaid

*An email releases the money. Whoever approves needs no wallet, no account and no app.*

**[Try the demo](https://postpaid-stellar.vercel.app)** · **[Watch the video (2:21)](https://youtu.be/nX46cp5quPI)** · [DoraHacks](https://dorahacks.io/build/57607)

Postpaid is an escrow on Stellar for work that people already agree on by email. Take an agency that pays its freelancers when the client says yes. With Postpaid, the client says it in an email that opens already written, and that email moves the money.

1. **An email pays.** Whoever approves sends one with an exact subject, such as “Approved: 87UN-1”, and the receiver gets paid, in less than a minute if no other email is in line. A zero-knowledge proof of its signature reaches the contract, never the email.
2. **Pay one person or many.** Paste a list and sign once. The money, in USDC or XLM, waits in a Stellar contract.
3. **Follow up on one page.** For each person: what was agreed, who has to act now, until when and what was paid.
4. **The job is delivered with a normal email.** The receiver answers Postpaid and attaches the files. The fingerprint of that email is written on Stellar, so whoever has the link can check who delivered what, and when.

[![The home of Postpaid: follow up and pay by email](docs/images/home.jpg)](https://postpaid-stellar.vercel.app)

**Check it:**

1. Try [a whole payment](https://postpaid-stellar.vercel.app/#/demo), in about two minutes, or [four people and their follow-up](https://postpaid-stellar.vercel.app/#/demo/several), which takes longer: each email is proved alone. It is on testnet and with nothing to install. The people are simulated.
2. See [a payment approved from a real Gmail account](https://postpaid-stellar.vercel.app/#/escrow/008fa3d86f44219de6f19efbb33e8b88f4a4fb5f2e5f1440e649a2e01ceebc12/WyJQcnVlYmEgY29uIEdtYWlsIHJlYWwiLCIyNDgwYTA3ODQ0NWE4MmYwNzg4OGVhNTg1NTJjYmVjMGVkNmZhOWQ5YTFkNTg3ODExOGUzMTlmMGY5ZTA3MCIsWyJBcHJvYmFkbzogNFRKQi0xIl0sWyJyb3ltb25yb3lzaGFyZWRAZ21haWwuY29tIiwiMjAyNjA3MDcuX2RvbWFpbmtleS5nbWFpbC5jb20iLCIyMDI1MTEwNC5fZG9tYWlua2V5LmdtYWlsLmNvbSJdLFsicm95bW9ucm95c2hhcmVkQGdtYWlsLmNvbSIsIjIwMjYwNzA3Ll9kb21haW5rZXkuZ21haWwuY29tIiwiMjAyNTExMDQuX2RvbWFpbmtleS5nbWFpbC5jb20iXV0) of the author. The page says which mail service signed it, and checks that the fingerprint on Stellar is the one of that address and of a key that Gmail publishes.
3. The [deployed contract](https://stellar.expert/explorer/testnet/contract/CCFRRAVSAXMWF3VAGLKENL4M67E7MVY764EXE3FPCL35HEBPGYAVMGYY) is this code: [build it](#check-it-on-testnet) and compare the hash.

**Who it is for:** anyone who pays several people for work that somebody else confirms: an agency with freelancers, a shop with suppliers, a publisher with translators. It could start in the platforms that use Trustless Work, which [reports](https://partners.circle.com/partner/trustless-work) more than 1,200 escrows on Stellar mainnet: whoever approves there needs a wallet. No platform uses it yet.

**What is new.** The email itself releases the money, and the person who sends it can be anyone that the payer names, such as their client. The closest project is [Inbux](https://github.com/OyeyipoEmmanuel/inbux), from this same hackathon: its deals also hold money for a job that is delivered by email, between two Gmail accounts, and the payer releases it with an account and a passkey. [SwiftEx](https://dev.to/swiftex/how-we-built-zk-email-wallet-recovery-on-stellar-soroban-groth16-dkim-2558) already checks emails on Stellar with a proof like ours, to give a lost wallet back to its owner. [The whole comparison](docs/comparison.md) has thirteen projects.

> **Testnet only.** Not audited and not for real funds. See [What is not done](#what-is-not-done).

## How it works

1. **The payer** answers three questions: who receives, who approves and how much. One signature moves the money into the contract, for one or several milestones, and Postpaid sends each person their link.
2. **The receiver** creates a wallet with a fingerprint or brings one, and confirms it with an email that is already written.
3. **The approver** taps *Approve* and sends the email that appears.
4. **The mailbox** gets both emails. Mail servers already sign what they send (DKIM), and it turns that signature into a Groth16 proof: *the holder of this key signed an email from this address, with this subject, on this date*.
5. **The contract** checks the proof with Stellar's native BN254 pairing and pays. If nobody approved in time, a week later the payer gets a refund with one click.

**Who can move the money.** There is no admin, and nobody can change an escrow. Each proof is tied to the wallet that the receiver chose, so the mailbox cannot send the money elsewhere. One exception, for now: whoever made the test proving key [could forge proofs](#what-is-not-done). If the mailbox is down, the receiver can make the proof in the browser of a computer, which downloads 244 MB once.

**What everyone can see.** Amounts, dates and wallets. The addresses, the subjects of the approvals and the messages never reach Stellar, only their fingerprints. In Trustless Work the subject is public, and has no personal data.

**It also works** [inside Trustless Work](https://postpaid-stellar.vercel.app/#/trustless), where a second contract lets an email approve their milestones, and [inside Gmail](gmail/README.md), with a panel next to your emails. The panel is a prototype.

More in [How it works](docs/how-it-works.md): the mailbox, the wallet, the lists of people and the functions of the contract.

## How to run

You need Node.js 22.12 or newer and npm. Only the tests of the contracts need Docker.

```sh
cd web && npm ci && npm run dev
```

Open the local URL that Vite prints, with `localhost` and not `127.0.0.1`, where browsers do not allow passkeys. No wallet, keys or environment variables are needed.

**The whole payment, alone.** Press **Try the demo**. The people are simulated; the deposit, the proofs and the payment are real transactions on testnet.

1. The deposit is already filled in: *Continue*, *Continue*, **Deposit 100 USDC**.
2. **See it as the receiver**, then *Simulate the email of Ana* in the bar at the top.
3. *Optional:* deliver the job. Press *Write the email*, say what you did and send it.
4. In the bar, open the page of **The approver** and press **Approve 100 USDC**. The page shows the transaction in about a minute, or more if other emails are in line: it says how many.

**With real people.** Press **Deposit in escrow** and write their email addresses.

**Tests.** GitHub runs the first two on [every change](https://github.com/CoKeFish/stellar-hacks-full-orbit/actions/workflows/tests.yml).

```sh
(cd web && npx playwright install chromium && npm test)               # the screens and the mailbox
docker compose run --rm tools bash -c 'cd contracts && cargo test'    # the contracts, with real proofs
(cd web && npm run prover && LIVE_TESTNET=1 npm test)                 # whole payments on testnet; downloads 244 MB once
```

The last one skips the deliveries, the reminders and the other tests that need [a mailbox of your own](docs/development.md#tests).

To run your own mailbox, create your own proving key or deploy the contracts, see [Development](docs/development.md).

## Check it on testnet

| What | Where |
|---|---|
| The escrow contract | [`CCFRRAVS…`](https://stellar.expert/explorer/testnet/contract/CCFRRAVSAXMWF3VAGLKENL4M67E7MVY764EXE3FPCL35HEBPGYAVMGYY) |
| The contract that opens many escrows with one signature | [`CAXTWFM6…`](https://stellar.expert/explorer/testnet/contract/CAXTWFM6VWIBGOJHKGMWRR4OJWA46D6BIKE3JOTKOBBWK2RDRPLHTJOD) |
| The contract for Trustless Work | [`CBZF7K5M…`](https://stellar.expert/explorer/testnet/contract/CBZF7K5MSNAFA254GSCG2VFXZIXP7ZD2TWJL7Z6X3L2A4URINBDNATWE) |
| A real Gmail account chose a wallet, and another approved the payment | [`de2a301e…`](https://stellar.expert/explorer/testnet/tx/de2a301e6ad915c9669b84093b9de4e36c7364843f4e77446a58fec734c45f6c), [`bfdbaddb…`](https://stellar.expert/explorer/testnet/tx/bfdbaddb135dd0cb000829ec172f47768a972e443c9262e546859b218f7f3fd0) |
| A real Microsoft 365 account approved a payment | [`d60bfe80…`](https://stellar.expert/explorer/testnet/tx/d60bfe80ca490bc5c163c06fd3625820baa8d9ecfb56ba303b31d2a72abc1dd8) |
| One signature deposited for four people, and an email paid the first one. The people are simulated | [`a3fe4d80…`](https://stellar.expert/explorer/testnet/tx/a3fe4d80e4c2d0157ae8298f01e0dfd899db363c87e05844b88cbe7513164e3f), [`65ce25fd…`](https://stellar.expert/explorer/testnet/tx/65ce25fd7bbeabe978b6d919444f8d15f2755059ee0aba775e9214746993b944) |
| An email released a milestone of Trustless Work | [`cdc3b260…`](https://stellar.expert/explorer/testnet/tx/cdc3b260657f591066015270074fbbec7cb7e62684a7589d9701658d45a27cc3) |
| A real Gmail account delivered a file by answering an email, and another approved the payment | [`4bde2d75…`](https://stellar.expert/explorer/testnet/tx/4bde2d75271452f0d26398cbef67fc64b9faac3a62ffc4acda56a5d19e5c1c95), [`ca689013…`](https://stellar.expert/explorer/testnet/tx/ca689013b00586f9aa62571292cbc6a4d4201a34baf727c348b9dbc830cf9a69) |

To check that the contracts are this code, build them and compare the hashes with the ones that the explorer shows:

```sh
docker compose run --rm tools bash -c 'cd contracts && stellar contract build && sha256sum target/wasm32v1-none/release/{postpaid,approver,together}.wasm'
# 8a4e568cc0f37a1b18c96f08d26c7a24994b9f111667984ee8ea2ef9119bb93b  postpaid
# 0c700f24ddfb5a55c3fb12fc49cefbacf8d1d621a146ae9b71b95c70e9027bf3  approver
# 272c96b9ddcf152dfcf55664e92f7b51c6084299d967bc7f846b69d4eea3d830  together
```

The author made these tests with their own accounts, and in the Gmail one the same wallet paid and received. A transaction shows that the contract accepted an email, not which service signed it: the page of an escrow checks that. Only one is linked, at the top, because these links carry email addresses. More examples, such as a refund, are in [Development](docs/development.md#testnet-examples).

## What is not done

- **Nobody outside has used it.** That many people need this is our assumption: there were no interviews.
- **Nothing is audited**, and one person made the proving key. Whoever made it could forge proofs.
- **Not every address can approve.** Only Gmail and Microsoft 365 were tested with real accounts. Of [41 known companies](web/scripts/companies.mjs), the address was enough in 14, and 15 publish a key of 1024 bits, with which nobody can approve. For the rest, the payer needs a past email of that person. The home of the app says it for any address.
- **A generic subject is a risk.** The proof does not cover the recipient, so an email with the same subject that the approver sent to somebody else could release the money. The app asks for a unique reference.
- **An approval is all or nothing**, and there are no disputes. A delivery proves who said what and when, not that the work is good.
- **There is one mailbox, and its operator can see who approves what.** It proves one email at a time, about 15 seconds each, and writes up to 80 emails a day. Anyone can run another.
- **The approver has to write to the mailbox.** A notice that a company sends on its own does not arrive there: the receiver has to drop its file on the page.

The rest, with the details, is in [What is not done](docs/limits.md).

## Where things are

| Folder | What it has |
|---|---|
| [`contracts/`](contracts/) | `postpaid`, `together` (many escrows with one signature), `approver` (for Trustless Work) and `signed-email`, the check that `postpaid` and `approver` share. Any other Soroban contract can use it, under the license of this repository (GPL-3.0) and with subjects of up to 124 bytes. Here is [the smallest one](contracts/signed-email/tests/agreement.rs) |
| [`circuits/`](circuits/) | The circuit, and the scripts that create the key and test it |
| [`web/`](web/) | The app, in English and Spanish, and the mailbox in `web/mailbox` |
| [`gmail/`](gmail/) | The panel for Gmail |

## Third-party code

- **Circuit and proofs:** [zk-email-verify](https://github.com/zkemail/zk-email-verify) (MIT), [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0), [rapidsnark](https://github.com/iden3/rapidsnark) (LGPL-3.0), with [a change](web/mailbox/rapidsnark/fields.patch) to its arithmetic for processors without ADX. `contracts/signed-email/src/groth16.rs` follows Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- **Mailbox:** [smtp-server](https://github.com/nodemailer/smtp-server), [Nodemailer](https://github.com/nodemailer/nodemailer) and [postal-mime](https://github.com/postalsys/postal-mime), which the web uses too (MIT-0).
- **Web:** [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk), [Smart Account Kit](https://github.com/stellar/smart-account-kit) and [Varial SDK](https://github.com/stellar/freighter) (Apache-2.0), [SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn), [poseidon-lite](https://github.com/vimwitch/poseidon-lite) and [Vite](https://github.com/vitejs/vite) (MIT). Fonts: [Rokkitt](https://github.com/googlefonts/RokkittFont), [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) and [Courier Prime](https://github.com/quoteunquoteapps/CourierPrime) (OFL-1.1).
- **Trustless Work:** `contracts/approver` calls the public functions of [their contracts](https://github.com/Trustless-Work), whose repository has no license. Only their names and types are written here; no code was copied.
- **Pictures and voice:** the sky and the pictures were generated for this project with OpenAI ImageGen, and the voice of the video with ElevenLabs.

## License

[GPL-3.0](LICENSE)
