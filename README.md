# Postpaid

*Approve a payment by sending an email.*

A payer deposits money in a Stellar contract and names the email that releases it: who sends it and its exact subject, such as “Approved: milestone 2”. Once that email is sent, the receiver drops it on a link and gets paid. A long job can be paid in stages: one deposit, one signature and one email per milestone. Whoever approves needs no wallet and no account, and whoever gets paid only needs to give their email address. The email never leaves the receiver's computer: the contract only sees a zero-knowledge proof.

**Who it is for:** anyone who pays when somebody else confirms something by email, such as a client who approves work, a supplier who confirms a delivery or a company that announces a cancellation. The payer chooses any sender and any subject, without a new circuit or contract.

> **Testnet demo.** Everything below works on Stellar Testnet with test XLM. Not audited and not for real funds. See [What is not done](#what-is-not-done).

## How it works

| Who | What they do |
|---|---|
| **Payer** | Writes the email address of the receiver and chooses a past email from the sender. For each milestone, writes the subject to wait for, the amount and the last day. Signs once, and all the money moves into the contract. |
| **Sender** | Sends a normal email. Mail servers already sign what they send (DKIM), so there is nothing to install. |
| **Receiver** | The first time, chooses a wallet by sending an email that names it. Then opens the payer's link and drops the approval. No extension or fees needed. |
| **Contract** | Holds the money, checks the proof and pays that milestone. Only an email sent after the deposit and before its last day counts. What nobody collects in time can go back to the payer. |

1. The payer's browser reads the past email, checks its signature against the sender's DNS record and takes the sender's address and key from it.
2. `create` stores the payment and takes the deposit. Its id, the hash of its content, is the link.
3. The receiver's browser checks the email, finds its milestone, asks the contract whether it can still release it, and makes a Groth16 proof: *the holder of this key signed an email from this address with this subject on this date, and this receiver presents it*. The recipient and the message stay private.
4. `claim` checks that the email was sent after the deposit and before the last day of the milestone, takes the sender, the subject and the receiver's wallet from its own storage, checks the proof with Stellar's native BN254 pairing, marks the email as used and pays. The other milestones keep waiting.

### Paying an email address

The payer can write `ana@gmail.com` instead of a Stellar address. If Ana already chose a wallet, the money goes there. If not, it waits in the contract until she does.

1. Ana sends an email, to anyone, with the subject `Send my Postpaid money to G…`. Her mail service signs it, as it signs everything.
2. Whoever has the received copy drops it on the **Get paid** page. The browser proves it with the same circuit as an approval.
3. `link` builds that subject from the wallet, checks the proof and stores the wallet for that address. Only a newer email from the same address can change it.

No server decides whose wallet it is. The payer's browser reads the keys that the domain publishes in DNS and names them in the payment, and `wallet_of` only answers for those keys, so an email signed with any other key is useless. It works from the address alone with Gmail, Outlook, Yahoo, iCloud, Proton, Fastmail and many company domains on Google or Microsoft.

The same field accepts Stellar's own names ([SEP-2](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md)), such as `ana*lobstr.co`. There, the server of that domain says whose wallet it is.

| Function | Who can call it |
|---|---|
| `create(payment)` | Anyone, as the payer of their own money. A payment has 1 to 20 milestones |
| `claim(id, milestone, nullifier, date, proof)` | Anyone; it only pays the receiver named in the payment |
| `link(email, key_hash, wallet, nullifier, date, proof)` | Anyone; the email itself names the wallet |
| `wallet_of(email, key_hashes)` | Anyone |
| `refund(id, milestone)` | Anyone, once the time to collect that milestone ends; it only pays the payer |
| `get(id)` | Anyone |

There is no admin: nobody can change a payment or move its money elsewhere. One circuit and one contract serve any sender and subject.

## How to run

You need Node.js 22.12 or newer and npm.

```sh
cd web && npm ci && npm run prover && npm run dev
```

`npm run prover` downloads the proving files once (243 MB). Without them everything works except new claims.

Open the local URL that Vite prints. No wallet, keys or environment variables are needed: the app can create a funded testnet wallet in the browser. Varial (formerly Freighter) can also sign the deposit. The app is in English and Spanish.

**Try the whole flow alone:**

1. **Promise a payment**, then *Use a simulated sender*. The browser signs emails as a made-up person.
2. Write an amount. *Add a milestone* if you want more than one.
3. As the receiver, *Use a simulated email*, then **Deposit** with the *Test wallet*.
4. On the payment page, **Choose my wallet**, *Use a test one* and *Simulate this email*. The browser proves the email and the contract stores the wallet.
5. Back on the payment, **Simulate the next approval**. The browser makes the proof and the contract pays that milestone. Steps 4 and 5 need the prover files.

`ana@mailbox.example` is already linked on testnet: write it as the receiver to see its wallet appear. To use a real sender, choose an `.eml` file of an email that you received. **Paid examples**, at the foot of the page, checks two saved proofs and their transactions without the prover files.

### Prover files

The proof is made in the browser, which needs the proving key: 243 MB the first time, kept afterwards. The files are too large for git, so they are in a [release](https://github.com/CoKeFish/stellar-hacks-full-orbit/releases) of this repository. `npm run prover` downloads the ones that match the deployed contract and checks their hashes. **A claim only works with the key of its contract.** The app looks for them in `web/public/prover/`, or in the address given by `VITE_PROVER_URL`.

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
LIVE_TESTNET=1 npm test                                                              # two people, a real proof, testnet
```

The circuit tests need `setup.sh`, and the live one needs the prover files. The web app is a static site: `npm run build` writes it to `web/dist/`, and `web/Dockerfile` serves it with the proving files.

## Testnet examples

Two independent payers on the same contract, [`CD7FLI5C…`](https://stellar.expert/explorer/testnet/contract/CD7FLI5CNNQJJBTZEBUJKLP7T2UNEYFKCDVDJAI6EJT3CMK4A2AGRNVB). Each deposited 100 test XLM once, for two milestones. The first paid a Stellar address. The second paid `ana@mailbox.example` before it had a wallet, and [`00797e55…`](https://stellar.expert/explorer/testnet/tx/00797e55cc71fa06783b0c61c8ebe2780dafdc00ea871ff6e40fddd6460ce7e9) linked one later. `scripts/testnet-check.sh` made these transactions and also checks what must be rejected: a claim before the receiver has a wallet, a link that is not newer, an email from before the deposit, the milestone of another subject, a second claim and an early refund. All ids are in [`deployments/testnet.json`](deployments/testnet.json).

| Example | First milestone: 50 test XLM to the receiver | Second milestone: expired and returned |
|---|---|---|
| Flight cancelled, to a wallet | [`cf3065de…`](https://stellar.expert/explorer/testnet/tx/cf3065de15de1afe23b08e75ecccee386b115fd09c833093fc2fa65fdb4303a4) | [`f225c686…`](https://stellar.expert/explorer/testnet/tx/f225c68636e6f920b92c2a79f2399e4c36d74e8be0303b2138882e75ba179690) |
| Concert cancelled, to an email address | [`0ea55f93…`](https://stellar.expert/explorer/testnet/tx/0ea55f9387586f916eade039faee120e2a2f8ffd2db8c8a9167e42c163818915) | [`04ee4fc9…`](https://stellar.expert/explorer/testnet/tx/04ee4fc9f95611aaf95b3ea4d960eec7fee841a39f93c4f8bcf0feef009ad3c9) |

## What is not done

- **Someone else's email can release a payment.** The proof does not cover the recipient. With a generic subject, the receiver could use an email that was sent to another person in the same period. The app suggests a subject with a unique reference. Avoid senders that let the receiver choose the subject, such as automatic replies.
- **An approval is all or nothing.** There is no way to dispute or change a milestone after the deposit: it is paid by its email or it goes back to the payer.
- **Linking an email makes it public.** The address and its wallet can be read together on Stellar. Whoever prefers otherwise can give a Stellar address.
- **An email address is as safe as its mailbox.** Whoever can send from it, or runs its mail service, can choose its wallet.
- **Linking was tested with simulated mailboxes**, not yet with a person's Gmail or Outlook account from end to end. The copy in the sent folder usually has no signature, so the received copy is needed.
- **When a mail service changes its key**, links signed with the old one stop being found, and the person sends a new email. A payment that waits for an address without a wallet goes back to the payer if the key changes first.
- **DNS does not list keys.** The app tries the names that common mail services use. For other domains, the receiver gives a Stellar address.
- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated by this repo's scripts. The simulated sender's key lives in your browser.
- **The date is the one the sender's server signed.** The contract trusts it, as it trusts the sender. It becomes public in the claim.
- **The contract does not check who owns a key.** It cannot read DNS. The payment page does, and warns the receiver when the sender does not publish the key in the payment.
- **If the sender changes its key** before the email is sent, the email cannot release the payment. The payer can take the money back.
- **Only the sender and the subject are proved**, not the message. Subjects with accents or symbols must match a past email exactly.
- **Someone pays the network fee.** On testnet it is a throwaway account that the browser creates. Mainnet would need a sponsor or the receiver's own wallet.
- **Proving needs a computer.** The browser uses hundreds of megabytes of memory. Phones are not tested.
- **Varial is integrated but only the test wallet has automated tests.**
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 1,015 bytes, sender addresses up to 93 and subjects up to 124.
- **Selling insurance needs a license.** This is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- `contracts/postpaid/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [Varial SDK](https://github.com/stellar/freighter) (Apache-2.0), [poseidon-lite](https://github.com/vimwitch/poseidon-lite) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [Rokkitt](https://github.com/googlefonts/RokkittFont), [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) and [Courier Prime](https://github.com/quoteunquoteapps/CourierPrime) (OFL-1.1). The sky illustration was generated for this demo with OpenAI ImageGen.

## Related work

[Sorostamp](https://github.com/ffarinas/sorostamp) and [Solvent](https://github.com/karagozemin/Solvent) proved DKIM emails on Stellar before this project. [Veya](https://github.com/kaleababayneh/veya) and [No Fake Alert](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert) release money with the emails of specific banks. Here the payer chooses any sender and subject, and the proof is made in the receiver's browser. [Trustless Work](https://github.com/Trustless-Work) offers escrows with milestones on Stellar, where whoever approves signs with a wallet: here they only send an email. [Federation](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md) and [Soroban Domains](https://sorobandomains.org) already give names to Stellar wallets, through a trusted server or a name that people register. On Ethereum, [Email Wallet](https://docs.zk.email/email-wallet/) sends tokens to email addresses with zkEmail. No code was taken from them.

## License

[GPL-3.0](LICENSE). The circuits and the browser prover build on circomlib and snarkjs, which use the same license.
