# Postpaid

*Escrow on Stellar, released by an email.*

A payer deposits in escrow in a Stellar contract and chooses the email that releases the money: who sends it and its exact subject, such as “Approved: milestone 2”. Once that email is sent, the receiver drops it on a link and gets paid. A long job can have several milestones: one deposit, one signature and one email for each. Whoever approves needs no wallet and no account: a link opens the email already written. The payer and the receiver can use a wallet that opens with a fingerprint or a face, with nothing to install.

**No email ends up on the blockchain.** The addresses, the subjects and the messages never reach Stellar, only fingerprints and a zero-knowledge proof made on the receiver's computer.

**Who it is for:** anyone who pays when somebody else confirms something by email, such as a client who approves work, a supplier who confirms a delivery or a company that announces a cancellation. The payer chooses any approver and any subject, without a new circuit or contract.

> **Testnet demo.** Everything below works on Stellar Testnet with test XLM. Not audited and not for real funds. See [What is not done](#what-is-not-done).

## How it works

| Who | What they do |
|---|---|
| **Payer** | Writes the email addresses of the approver and the receiver, and the amount and the last day of each milestone. The app suggests the subjects. Signs once, with a fingerprint if they want, and all the money moves into the contract. Sends each person the link of their own page, in an email that is already written. |
| **Receiver** | Opens the link, creates a wallet with a fingerprint or brings one, and confirms it with an email of their own that names it. Then drops each approval on the page. No extension or fees needed. |
| **Approver** | Opens their link, taps *Approve* and sends the email that appears, or writes it on their own. Mail servers already sign what they send (DKIM), so there is nothing to install. |
| **Contract** | Holds the money, checks each proof and pays that milestone. Only an email sent after the deposit and before its last day counts. What nobody collects in time can be refunded to the payer. |

1. The payer's browser reads from DNS the keys that sign for the approver's mail service. If it does not know where that service publishes them, it takes the key from a past email of the approver.
2. `deposit` stores the escrow and takes the money. Its id is the hash of its content.
3. The receiver sends an email, to anyone, with the subject `Send my Postpaid money to <wallet>`, and drops the received copy on the page. `set_wallet` checks the proof and stores that wallet. A newer email changes it, and the same one works for other escrows. If the payer wrote a Stellar address, this step does not exist.
4. When an approval arrives, the receiver's browser finds its milestone, asks the contract whether it can still release it and makes a Groth16 proof: *the holder of this key signed an email from this address with this subject on this date, and this wallet presents it*.
5. `release` checks that the email was sent after the deposit and before the last day of the milestone, takes the approver, the subject and the wallet from its own storage, checks the proof with Stellar's native BN254 pairing, marks the email as used and pays. The other milestones keep waiting.

### The wallet that opens with a fingerprint

It is a smart account: a contract on Stellar that obeys a [passkey](https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets). The device keeps the key and signs with the fingerprint, the face or the PIN, and the contract checks that signature (secp256r1). The app uses Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit) and the contracts that its authors deployed on testnet. The *My wallet* page shows its balance and sends XLM to any Stellar address.

The kit has a public index to find a wallet from another device, but it does not have yet the transaction that created each wallet. `web/src/passkey.ts` finds it in the history of Stellar, and the kit checks it before it opens the wallet. The escrow contract did not change: for it, this wallet is one more address.

### What is public and what is private

| Public on Stellar | Only in the link |
|---|---|
| Amounts, dates and token | Name of the job |
| Wallets of the payer and the receiver | Email addresses of the approver and the receiver |
| Fingerprints of the people and the subjects | Exact subjects |
| Date and time zone of each email that was used | The secret code of the escrow |

A fingerprint is a Poseidon hash of the data and a random 31-byte code. Without the code, nobody can try addresses until one matches, or notice that two escrows have the same approver. The circuit computes the same fingerprints from the signed email, so the contract compares them without learning what they hide.

The code and the readable data travel in the link after the `#`, which browsers do not send to any server. The page checks them against the fingerprints in the contract: a link with other subjects does not open, and one that names other people shows a warning. The browser asks Google's or Cloudflare's public DNS for the keys of a mail domain, never for an address. The recipients, the message and the attachments stay on the receiver's computer.

| Function | Who can call it |
|---|---|
| `deposit(escrow)` | Anyone, as the payer of their own money. An escrow has 1 to 20 milestones |
| `set_wallet(id, wallet, email)` | Anyone; the email itself names the wallet, and only the receiver can sign it |
| `release(id, milestone, email)` | Anyone; it only pays the receiver of the escrow |
| `refund(id, milestone)` | Anyone, once the time to collect that milestone ends; it only pays the payer |
| `get(id)` | Anyone |

There is no admin: nobody can change an escrow or move its money elsewhere. One circuit and one contract serve any approver and subject.

An address is enough with Gmail, Outlook, Yahoo, iCloud, Proton, Fastmail and many company domains on Google or Microsoft. The receiver can also be a Stellar address or a Stellar name ([SEP-2](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md)) such as `ana*lobstr.co`, where the server of that domain says whose wallet it is.

## How to run

You need Node.js 22.12 or newer and npm.

```sh
cd web && npm ci && npm run prover && npm run dev
```

`npm run prover` downloads the proving files once (244 MB). Without them everything works except using an email.

Open the local URL that Vite prints. No wallet, keys or environment variables are needed. Use `localhost` and not `127.0.0.1`, where browsers do not allow passkeys. The app is in English and Spanish.

**Try the whole flow alone.** Press **Try the demo** on the home. A dark bar at the top marks everything that is simulated and lets you see the page of each person.

1. The deposit is already filled in: *Continue*, *Continue*, **Deposit 100 XLM**. A test wallet pays.
2. **See it as the receiver**, then *Simulate the email of Ana* in the bar. The browser proves which wallet Ana chose, and the contract stores it.
3. In the bar, open the page of **The approver** and press **Approve 100 XLM**.
4. **See it as the receiver** again, then *Simulate the approval of Dana*. The browser makes the proof and the contract pays Ana.

Steps 2 and 4 need the prover files. **Paid examples**, in the bar when the demo starts, checks two saved proofs and their transactions without them.

**Use it with real people.** Press **Deposit in escrow**. The form asks who receives and who approves, then how much and until when, and then shows the agreement in words. It pays from a wallet that opens with your fingerprint, face or PIN and that starts with test XLM, or with Varial (formerly Freighter). After the deposit, the page of each person shows one step at a time. If you approve yourself, choose *Me*. To see what everyone else sees, open a link without its last part: `#/escrow/<id>`.

### Prover files

The proof is made in the browser, which needs the proving key: 244 MB the first time, kept afterwards. The files are too large for git, so they are in a [release](https://github.com/CoKeFish/stellar-hacks-full-orbit/releases) of this repository. `npm run prover` downloads the ones that match the deployed contract and checks their hashes. **A proof only works with the key of its contract.** The app looks for them in `web/public/prover/`, or in the address given by `VITE_PROVER_URL`.

To create your own key and a contract that matches it, use Docker with 8 GB of memory:

```sh
docker compose build
docker compose run --rm tools bash -c '
  for k in payer1 payer2 holder; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs $(stellar keys address holder) $(stellar keys address payer2)   # example emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 1.2 GB, then creates the key and the prover files
  node scripts/prove.mjs $(stellar keys address holder)
  cd ../contracts && stellar contract build'
docker compose run --rm tools scripts/testnet-check.sh   # deploys, and updates the examples and deployments/testnet.json
```

### Tests

```sh
docker compose run --rm tools bash -c 'cd contracts && cargo test'                  # contract, with real proofs
docker compose run --rm tools node circuits/scripts/test-circuit.mjs                 # genuine and forged emails
docker compose run --rm tools node circuits/scripts/test-real-emails.mjs             # emails signed by iCloud and Outlook
cd web && npx playwright install chromium && npm test                                # screens, offline
LIVE_TESTNET=1 npm test                                                              # several people and devices, real proofs, testnet
```

The circuit tests need `setup.sh`, and the live one needs the prover files. The web app is a static site: `npm run build` writes it to `web/dist/`, and `web/Dockerfile` serves it with the proving files.

## Testnet examples

Two independent payers on the same contract, [`CBU4KGFF…`](https://stellar.expert/explorer/testnet/contract/CBU4KGFFG7WM5L5ADPZKX3JG6YA7TPACQ2MVFGFM4J6AHHBAHD7A5ADE). Each deposited 100 test XLM once, for two milestones. The first pays a Stellar address. The second pays an email address, whose owner named a wallet when the money was already in escrow: [`5bf822ea…`](https://stellar.expert/explorer/testnet/tx/5bf822ea2997b0fe0c3a640a64754399786c3ccda1fbb7574867f5b4d6a787f6).

| Example | First milestone: 50 test XLM to the receiver | Second milestone: expired and refunded |
|---|---|---|
| Flight cancelled, to a wallet | [`076abc0d…`](https://stellar.expert/explorer/testnet/tx/076abc0d828e6637326a07c10ef088c1f3449fa179c2b7139e3ab0d3b7664c43) | [`83655f85…`](https://stellar.expert/explorer/testnet/tx/83655f85d5419cc56ed976082ef4c15585f6ebbd7eb4aba976d5b426280190e5) |
| Concert cancelled, to an email address | [`5b2a80ab…`](https://stellar.expert/explorer/testnet/tx/5b2a80abf718b911ff3a0bde2f99ddb17be7d6af6cd7632628aeddd46c6e958b) | [`ac69b7e5…`](https://stellar.expert/explorer/testnet/tx/ac69b7e590725c72a31b794eb1200649d78c35ac8c9038422db2442e201bd91c) |

`scripts/testnet-check.sh` made these transactions. It also checks that no email address or subject can be read in the escrow, and that the contract rejects a release before the receiver has a wallet, a wallet named by someone else or by the same email again, an email from before the deposit, the milestone of another subject, a second release and an early refund. All ids are in [`deployments/testnet.json`](deployments/testnet.json).

## What is not done

- **Someone else's email can release the money.** The proof does not cover the recipient. With a generic subject, the receiver could use an email that the approver sent to another person in the same period. The app suggests a subject with a unique reference. Avoid approvers that let the receiver choose the subject, such as automatic replies.
- **An approval is all or nothing.** There is no way to dispute or change a milestone after the deposit: it is paid by its email or it is refunded to the payer.
- **The link is the key to the private data.** Whoever has it can read the addresses and subjects of that escrow. Without it nobody can collect, although the payer can still get a refund when the time ends. The browser of the payer keeps a copy.
- **The fingerprint wallet is only for testnet.** The kit [has not had an independent audit](https://github.com/stellar/smart-account-kit#readme). There is no recovery: if the passkey is lost, so is the wallet. The passkey belongs to the address of the site, so a wallet made on `localhost` does not open on another domain. It was tested with Chrome's simulated reader, also on a second device, but not on real phones.
- **Collecting is still manual.** The receiver has to download the approval as a file and drop it on the page. A mailbox that collects on its own is the next step.
- **Wallets are public.** Stellar shows which wallet paid which, as in any payment. Two escrows that pay the same wallet can be related.
- **An email address is as safe as its mailbox.** Whoever can send from it, or runs its mail service, can choose its wallet or approve.
- **It was tested with simulated mailboxes**, not yet with a person's Gmail or Outlook account from end to end. The circuit does accept emails signed by iCloud and Outlook. The copy in the sent folder usually has no signature, so the received copy is needed.
- **DNS does not list keys.** The app tries the names that common mail services use. For other domains, the payer needs a past email of the approver, and the receiver gives a Stellar address.
- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated by this repo's scripts. The keys of the simulated people live in your browser.
- **The date is the one the mail server signed.** The contract trusts it, as it trusts the approver. It becomes public when the email is used.
- **The contract does not check who owns a key.** It cannot read DNS. The page of the escrow does, and warns the receiver when the domain does not publish the key.
- **If a mail service changes its keys** between the deposit and the email, that email does not work and the payer gets a refund when the time ends.
- **Only the sender, the subject and the date are proved**, not the message. Subjects with accents or symbols must match a past email exactly.
- **Someone pays the network fee.** On testnet it is a throwaway account that the browser creates. Mainnet would need a sponsor or the receiver's own wallet.
- **Proving needs a computer.** The browser uses hundreds of megabytes of memory. Phones are not tested.
- **Varial is integrated but has no automated tests.** They pay with the fingerprint wallet and with the test wallet of the demo.
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 1,015 bytes, sender addresses up to 93 and subjects up to 124.
- **Selling insurance needs a license.** This is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/postpaid/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [Smart Account Kit](https://github.com/stellar/smart-account-kit) (Apache-2.0), [Varial SDK](https://github.com/stellar/freighter) (Apache-2.0), [poseidon-lite](https://github.com/vimwitch/poseidon-lite) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [Rokkitt](https://github.com/googlefonts/RokkittFont), [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) and [Courier Prime](https://github.com/quoteunquoteapps/CourierPrime) (OFL-1.1). The sky illustration was generated for this demo with OpenAI ImageGen.

## Related work

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. [Veya](https://github.com/kaleababayneh/veya) and [No Fake Alert](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert) release money with the emails of specific banks. Here the payer chooses any approver and subject, no address is published, and the proof is made in the receiver's browser. [Trustless Work](https://github.com/Trustless-Work) offers escrows with milestones on Stellar, where whoever approves signs with a wallet: here they only send an email. [Federation](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md) and [Soroban Domains](https://sorobandomains.org) already give names to Stellar wallets, through a trusted server or a name that people register. On Ethereum, [Email Wallet](https://docs.zk.email/email-wallet/) sends tokens to email addresses with zkEmail. No code was taken from them.

## License

[GPL-3.0](LICENSE). The circuits and the browser prover build on circomlib and snarkjs, which use the same license.
