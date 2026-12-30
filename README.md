# Postpaid

*Escrow on Stellar, released by an email.*

A payer deposits in escrow in a Stellar contract and chooses the email that releases the money: who sends it and its exact subject, such as “Approved: milestone 2”. Once that email is sent, the receiver gets paid. A long job can have several milestones: one deposit, one signature and one email for each. The money can be USDC or XLM. Whoever approves needs no wallet and no account: a link opens the email already written. The payer and the receiver can use a wallet that opens with a fingerprint or a face, with nothing to install.

**No email ends up on the blockchain.** The addresses, the subjects of the approvals and the messages never reach Stellar, only fingerprints and a zero-knowledge proof. A mailbox makes the proof from the email that it gets, so nobody downloads or installs anything.

**Who it is for:** anyone who pays when somebody else confirms something by email, such as a client who approves work, a shop that confirms a delivery or an editor who accepts a translation. The payer chooses any approver and any subject, without a new circuit or contract. People who already use [Trustless Work](https://www.trustlesswork.com) can keep their escrow there and [approve it by email](#approve-a-trustless-work-escrow-by-email).

**What is new here:**

| On Stellar | What releases the money | Who can approve |
|---|---|---|
| **Postpaid** | An email that the person sends | Any address, with any subject, chosen by the payer |
| [Trustless Work](https://github.com/Trustless-Work) | A signature with a wallet | Whoever has a wallet. Postpaid adds the email |
| [Veya](https://github.com/kaleababayneh/veya), [No Fake Alert](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert) | The email of a bank about a transfer | The banks that they support |
| [Sorostamp](https://github.com/ffarinas/sorostamp), [Solvent](https://github.com/karagozemin/Solvent) | Nothing: they prove what an email says | Does not apply |

> **Testnet demo.** Everything below works on Stellar Testnet with test USDC and test XLM. Not audited and not for real funds. See [What is not done](#what-is-not-done).

**Try it now:** [postpaid-stellar.vercel.app](https://postpaid-stellar.vercel.app), with nothing to install. *Try the demo* goes through the whole payment with simulated people.

## How it works

| Who | What they do |
|---|---|
| **Payer** | Answers three questions, one at a time: who receives, who approves and how much. The app suggests the dates and the subjects. One button creates the wallet, if there is none yet, and moves all the money into the contract. Postpaid then sends each person their link by email. The next time, choosing the same people is a tap. |
| **Receiver** | Opens the link, creates a wallet with a fingerprint or brings one, and confirms it with an email of their own that names it, already written. The money arrives alone after each approval. No extension or fees needed. In the next escrow the same wallet is chosen by itself. |
| **Approver** | Opens their link, taps *Approve* and sends the email that appears, or writes it on their own. Mail servers already sign what they send (DKIM), so there is nothing to install. It can be the payer, who then approves from their own page. |
| **Mailbox** | Gets both emails at `pay@postpaid.suchima.com`, proves each one and sends the proof. It cannot take the money or send it anywhere else. |
| **Contract** | Holds the money, checks each proof and pays that milestone. Only an email sent after the deposit and before its last day counts. What nobody collects in time can be refunded to the payer. |

1. The payer's browser reads from DNS the keys that sign for the approver's mail service. If it does not know where that service publishes them, it takes the key from a past email of the approver.
2. `deposit` stores the escrow and takes the money. Its id is the hash of its content.
3. The receiver sends the mailbox an email with the subject `Send my Postpaid money to <wallet>`. `set_wallet` checks its proof and stores that wallet. A newer email changes it. If the payer wrote a Stellar address, this step does not exist.
4. The approver sends the mailbox their email, with a copy to the receiver. The mailbox finds the milestone, asks the contract whether it can still release it and makes a Groth16 proof: *the holder of this key signed an email from this address with this subject on this date, and this wallet presents it*.
5. `release` checks that the email was sent after the deposit and before the last day of the milestone, takes the approver, the subject and the wallet from its own storage, checks the proof with Stellar's native BN254 pairing, marks the email as used and pays. The other milestones keep waiting.

### The mailbox

`web/mailbox` is a mail server and a small web server with one job queue. It answers each email before it accepts it: if the signature, the sender, the subject or the date is wrong, the mail service of the sender returns the message with the reason. An approval that arrives before the receiver has a wallet waits for it. Proofs are made one at a time by [rapidsnark](https://github.com/iden3/rapidsnark), in ten to thirty seconds with two processors and less than 1 GB of memory.

It proves an example before it opens, so a server that cannot make proofs never takes an email.

**What it can do.** The proof is tied to the wallet that the receiver chose, and the contract checks it. A dishonest mailbox could read the headers of the emails or ignore them, but not take the money, send it to another wallet or approve anything. That holds while nobody forges proofs, which the person who made the [proving key](#what-is-not-done) could do.

**What it keeps.** The link of each escrow, until nothing is left to pay, and the headers of an email, until it is used. It never stores the message or the attachments. The headers of one email stay: the last one with which someone chose a wallet. The contract accepts it in any later escrow for that address, so the mailbox proves it again and that person does nothing. A newer email changes the wallet.

**It can write to people too.** With an account in a mail service, it sends each person their link after the deposit, and the payer sends nothing. It only writes to the addresses in the escrow, once, with a limit per day, and not to a payer who also approves. The one at `postpaid.suchima.com` writes from `postpaid@codanda.com`. In a mailbox without that account, or past the limit, the payer sends an email that the app wrote.

**It is optional.** The page of the receiver also takes the email as a file. If the mailbox does not answer, that browser makes the proof, with the [prover files](#prover-files). Anyone can run another mailbox: see [Run your own mailbox](#run-your-own-mailbox).

### The wallet that opens with a fingerprint

It is a smart account: a contract on Stellar that obeys a [passkey](https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets). The device keeps the key and signs with the fingerprint, the face or the PIN, and the contract checks that signature (secp256r1). The app uses Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit) and the contracts that its authors deployed on testnet. The *My wallet* page shows its balance and sends USDC or XLM to any Stellar address.

The kit has a public index to find a wallet from another device, but it does not have yet the transaction that created each wallet. `web/src/passkey.ts` finds it in the history of Stellar, and the kit checks it before it opens the wallet. The escrow contract did not change: for it, this wallet is one more address.

### Signing in is optional

Whoever opens a wallet with a fingerprint is also signed in: on another device, *Sign in* brings their wallet, their escrows and the people in them. Nobody has to, and whoever only approves never sees it.

There is no password and no user name. While the passkey signs, it also gives a secret that only it can compute ([PRF](https://www.w3.org/TR/webauthn-3/#prf-extension)). The browser derives a key from it, encrypts the list and leaves it in the mailbox, which stores bytes that it cannot read under a name that says nothing. On a device whose passkeys have no PRF, everything stays in that browser and the page says so.

### USDC and XLM

The contract takes any Stellar token. The app offers USDC and XLM, and shows any other token as unknown. A classic Stellar account has to accept USDC before it can receive it, so the app checks that before the deposit and before a wallet is chosen, and the mailbox holds an approval until the money can arrive. The wallets with a fingerprint need nothing. Test USDC is the one that [Circle issues on testnet](https://developers.circle.com/stablecoins/usdc-contract-addresses); the app buys it with test XLM on Stellar's own exchange.

### Approve a Trustless Work escrow by email

[Trustless Work](https://www.trustlesswork.com) already runs escrows with milestones on Stellar, but whoever approves there needs a wallet. A second contract, [`approver`](contracts/approver/src/lib.rs), lets them do it with an email, while Trustless Work keeps the money and its own rules.

1. The payer creates the escrow in Trustless Work and names the address of `approver` as its *approver* and its *release signer*.
2. The admin of that escrow says who approves, once, with `set_approver`. Only a fingerprint of the email address is stored.
3. That person sends an email with the subject `Approve milestone 1 of <escrow>`. The mailbox proves it, and `approve` checks the proof and calls `approve_and_release_milestones` in the escrow, which pays the receiver.

**Try it:** open [With Trustless Work](https://postpaid-stellar.vercel.app/#/trustless) and press *Try it with an example*. It creates a real escrow with their public factory on testnet, deposits 100 USDC and opens the page of whoever approves. The people are simulated; the escrow, the money and the proof are not.

`approver` has no admin, never holds money and uses the same circuit and key as the main contract. Both share the check of an email in [`contracts/signed-email`](contracts/signed-email/src/lib.rs), which any other Soroban contract can use too.

**Its limits.** It works with multi-release escrows of Trustless Work V2, which is in beta, and only with the version that their testnet factory creates today; the app rejects the others. On mainnet that function takes other arguments, so `approver` would need a change. It was tested against their contracts on testnet, not with their app or their API. The subject of these emails is public, because it only names the escrow and the milestone. Trustless Work keeps 0.3% of each payment.

### Inside Gmail

[`gmail/`](gmail/) is an add-on for Gmail, a panel next to the emails. The payer deposits for the person who wrote the open email. The receiver puts a request for a deposit in the email they are writing. The approver sees the money and gets the approval email already written.

It is a prototype that anyone can install as their own copy, in five steps: [how to install it](gmail/README.md#install-your-own-copy). It is not in the Google store. On December 29, 2026 it was installed in a real Gmail account, on a computer, and an approval sent from the panel [released 5 test USDC](https://stellar.expert/explorer/testnet/tx/f53a3465dfc56e68df08ded399fb331abbbd2c28c17102ea2869791a50b61177) in under a minute. It was not tried in the Gmail app for phones.

### What is public and what is private

| Public on Stellar | Only in the link |
|---|---|
| Amounts, dates and token | Name of the job |
| Wallets of the payer and the receiver | Email addresses of the approver and the receiver |
| Fingerprints of the people and the subjects | Exact subjects |
| Date and time zone of each email that was used | The secret code of the escrow |

A fingerprint is a Poseidon hash of the data and a random 31-byte code. Without the code, nobody can try addresses until one matches, or notice that two escrows have the same approver. The circuit computes the same fingerprints from the signed email, so the contract compares them without learning what they hide.

The code and the readable data travel in the link after the `#`, which browsers do not send to the server of the page. The app does give them to the mailbox, which needs them to make the proofs. The page checks them against the fingerprints in the contract: a link with other subjects does not open, and one that names other people shows a warning. The browser asks Google's or Cloudflare's public DNS for the keys of a mail domain, never for an address. The recipients, the message and the attachments never leave the mailbox, or the receiver's computer when it makes the proof.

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
cd web && npm ci && npm run dev
```

Open the local URL that Vite prints. No wallet, keys or environment variables are needed. Use `localhost` and not `127.0.0.1`, where browsers do not allow passkeys. The app is in English and Spanish.

**Try the whole flow alone.** Press **Try the demo** on the home. A dark bar at the top marks everything that is simulated and lets you see the page of each person.

1. The deposit is already filled in: *Continue*, *Continue*, **Deposit 100 USDC**. A test wallet pays.
2. **See it as the receiver**, then *Simulate the email of Ana* in the bar. The mailbox proves which wallet Ana chose, and the contract stores it.
3. In the bar, open the page of **The approver** and press **Approve 100 USDC**. The mailbox makes the proof and the contract pays Ana. The page shows the transaction.

**With two people.** The payer can also be the one who approves. Choose *Me* in “Who approves?”, or *The payer* under the example on the home before you press *Try the demo*. The payer then approves from their own page.

**Paid examples**, in the bar when the demo starts, checks two saved proofs in the browser, and their transactions.

**Use it with real people.** Press **Deposit in escrow**. The form asks who receives, who approves and how much. Each answer folds when it is done and can be changed. It shows the agreement in words next to the button. It pays from a wallet that opens with your fingerprint, face or PIN and that the app fills with test money, or with Varial (formerly Freighter). After the deposit, the page of each person shows one step at a time. If you approve yourself, choose *Me*. To see what everyone else sees, open a link without its last part: `#/escrow/<id>`.

### Run your own mailbox

The app uses the one at `postpaid.suchima.com`. To use another one, on a server with Docker, port 25 open and a domain that points to it:

```sh
cd web && npm run prover && cd ..                                                      # 244 MB, once
MAIL_HOST=pay.example.com docker compose -f web/mailbox/compose.yaml up -d --build
cd web && VITE_MAILBOX_URL=https://pay.example.com npm run dev
```

The compose file expects Traefik on a network called `coolify`. It needs no secrets: the service makes its own testnet account for the network fees. To let it send people their links, set `MAIL_RELAY` (such as `smtps://user:key@smtp.example.com`), `MAIL_FROM` and `APP_URL` in the environment of that command. With `VITE_MAILBOX_URL=` empty, the app works without a mailbox.

### Prover files

Only a mailbox needs them, or a browser that makes the proof on its own: 244 MB. The files are too large for git, so they are in a [release](https://github.com/CoKeFish/stellar-hacks-full-orbit/releases) of this repository. `npm run prover` downloads the ones that match the deployed contract and checks their hashes. **A proof only works with the key of its contract.** The app looks for them in `web/public/prover/` and then in the copy that [a workflow](.github/workflows/prover-files.yml) publishes in GitHub Pages, or only in the address given by `VITE_PROVER_URL`.

To create your own key and a contract that matches it, use Docker with 8 GB of memory:

```sh
docker compose build
docker compose run --rm tools bash -c '
  for k in payer1 payer2 holder admin; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs $(stellar keys address holder) $(stellar keys address payer2)   # example emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 1.2 GB, then creates the key and the prover files
  node scripts/prove.mjs $(stellar keys address holder)
  cd ../contracts && stellar contract build'
docker compose run --rm tools scripts/testnet-check.sh   # deploys, and updates the examples and deployments/testnet.json
```

`approver` uses the same key, so it needs its own deployment too. The last command creates an escrow in Trustless Work, checks everything against it and saves the ids:

```sh
docker compose run --rm tools bash -c '
  APPROVER=$(stellar contract deploy --wasm contracts/target/wasm32v1-none/release/approver.wasm --source admin --network testnet -- \
    --verifying_key "$(jq -c . circuits/fixtures/verifying_key.json)" \
    --fee_address GA6KH5VWPCHBOEF63X57SPX6T4H366YFFKKGCVDBTXT2N7JVL6PJCK7G)   # where Trustless Work gets its fee on testnet
  cd circuits && node scripts/trustless-work.mjs $APPROVER'
```

### Tests

```sh
docker compose run --rm tools bash -c 'cd contracts && cargo test'                  # both contracts, with real proofs
docker compose run --rm tools node circuits/scripts/test-circuit.mjs                 # genuine and forged emails
docker compose run --rm tools node circuits/scripts/test-real-emails.mjs             # emails signed by iCloud and Outlook
cd web && npx playwright install chromium && npm test                                # screens, offline
LIVE_TESTNET=1 npm test                                                              # several people and devices, real proofs, testnet
```

GitHub runs the first and the fourth on [every change](https://github.com/CoKeFish/stellar-hacks-full-orbit/actions/workflows/tests.yml). The circuit tests need `setup.sh`. In the live ones, the test that does without the mailbox needs the prover files, and three need a mailbox of your own: `MAILBOX_SMTP=host:port` is its mail server, `MAILBOX_RELAY=port` receives in your computer what it sends to people, and `MAILBOX_KEEPS=1` says that it runs with `KEEP_SIMULATED=1`. The web app is a static site: `npm run build` writes it to `web/dist/`.

## Testnet examples

Two independent payers on the same contract, [`CCFRRAVS…`](https://stellar.expert/explorer/testnet/contract/CCFRRAVSAXMWF3VAGLKENL4M67E7MVY764EXE3FPCL35HEBPGYAVMGYY). Each deposited 100 test XLM once, for two milestones. The first pays a Stellar address. The second pays an email address, whose owner named a wallet when the money was already in escrow: [`17c0b1b0…`](https://stellar.expert/explorer/testnet/tx/17c0b1b0048b4e0c4dc980d08ecfa47eff46becb5897f81ad1fc8a521407c714).

| Example | First milestone: 50 test XLM to the receiver | Second milestone: expired and refunded |
|---|---|---|
| Flight cancelled, to a wallet | [`46cb9a4d…`](https://stellar.expert/explorer/testnet/tx/46cb9a4dfa24991cfd9f3032e773d80fb308c683cb61fba1da479bcee6fa31d8) | [`0ef4a982…`](https://stellar.expert/explorer/testnet/tx/0ef4a982a87d41d8ac4b27e7c572b6975962b9bf0830b8fbbf4223844e8a8941) |
| Concert cancelled, to an email address | [`b5e21631…`](https://stellar.expert/explorer/testnet/tx/b5e21631979511ce40ec287f33f6cd66e5f64bbe4512a0453023de877b4c2431) | [`85f2a4a4…`](https://stellar.expert/explorer/testnet/tx/85f2a4a4424a569b0bca0abd1708a52feb51e78776aac88ef2d0b3e4ee780f4b) |

`scripts/testnet-check.sh` made these transactions. It also checks that no email address or subject can be read in the escrow, and that the contract rejects a release before the receiver has a wallet, a wallet named by someone else or by the same email again, an email from before the deposit, the milestone of another subject, a second release and an early refund. All ids are in [`deployments/testnet.json`](deployments/testnet.json).

**In Trustless Work**, with the contract [`CBZF7K5M…`](https://stellar.expert/explorer/testnet/contract/CBZF7K5MSNAFA254GSCG2VFXZIXP7ZD2TWJL7Z6X3L2A4URINBDNATWE):

| Step | Transaction |
|---|---|
| Their factory creates [the escrow](https://stellar.expert/explorer/testnet/contract/CCFSZ5U6SVXPMVUQECLVJRQPTPUDYQ342RQ7BNTUFXHVDGNGHJY3ADKX), for two milestones of 50 USDC | [`4d14dc0e…`](https://stellar.expert/explorer/testnet/tx/4d14dc0e047bc81175c075866987107a662a9a6638a160cf03b74d590e2cdb00) |
| Its admin says who approves | [`3b94b51e…`](https://stellar.expert/explorer/testnet/tx/3b94b51ede3ed635d50fe0f08d07f6d9222781d73866535788d1c15d853a0260) |
| The payer deposits 100 USDC | [`3ff0d9c6…`](https://stellar.expert/explorer/testnet/tx/3ff0d9c65af1a67d8af9571f1987c71377dc713daec69e9b8e78856021f5165a) |
| One email releases the first milestone: 49.85 USDC to the receiver and 0.15 to Trustless Work | [`cdc3b260…`](https://stellar.expert/explorer/testnet/tx/cdc3b260657f591066015270074fbbec7cb7e62684a7589d9701658d45a27cc3) |

`circuits/scripts/trustless-work.mjs` made them. It also checks that nobody else can say who approves, that it cannot change later, and that the email does not work before that, for the other milestone or twice. The second milestone stays open.

## What is not done

- **Someone else's email can release the money.** The proof does not cover the recipient. With a generic subject, the receiver could use an email that the approver sent to another person in the same period. The app suggests a subject with a unique reference. Avoid approvers that let the receiver choose the subject, such as automatic replies.
- **An approval is all or nothing.** There is no way to dispute or change a milestone after the deposit: it is paid by its email or it is refunded to the payer. An escrow in Trustless Work does have disputes, which its resolver settles there.
- **The link is the key to the private data.** Whoever has it can read the addresses and subjects of that escrow. Without it nobody can collect, although the payer can still get a refund when the time ends. The browser of the payer keeps a copy.
- **The fingerprint wallet is only for testnet.** The kit [has not had an independent audit](https://github.com/stellar/smart-account-kit#readme). There is no recovery: if the passkey is lost, so is the wallet. The passkey belongs to the address of the site, so a wallet made on `localhost` does not open on another domain. It was tested with a real fingerprint on one computer, in Brave, and with Chrome's simulated reader, also on a second device, but not on real phones. The same is true of signing in.
- **The mailbox writes to few people.** Deposits on testnet are free, so it sends at most 80 emails a day, and 5 to the same address. After that, the payer sends the links. Its emails reached the inbox of two real Gmail accounts; other services were not tried.
- **There is one mailbox, and it reads the headers.** If it is down, mail services try again for some days. The receiver can also drop the file of the email on the page: a computer then makes the proof, with 244 MB of [prover files](#prover-files) that GitHub Pages serves. Its operator can see who approves what. Only the way with the file, in a browser with the prover files, keeps that from everyone.
- **An approval has to be written to the mailbox.** A notice that a company sends to the receiver does not arrive there. The receiver has to download it and drop it on the page: forwarding it breaks its signature.
- **Wallets are public.** Stellar shows which wallet paid which, as in any payment. Two escrows that pay the same wallet can be related.
- **An email address is as safe as its mailbox.** Whoever can send from it, or runs its mail service, can choose its wallet or approve.
- **Only Gmail and Microsoft 365 were tested with real accounts**, on December 29, 2026. On the public site, a deposit of 5 USDC was signed with a real fingerprint and Postpaid sent the link by itself. One Gmail account [chose the wallet](https://stellar.expert/explorer/testnet/tx/de2a301e6ad915c9669b84093b9de4e36c7364843f4e77446a58fec734c45f6c) and another [approved the payment](https://stellar.expert/explorer/testnet/tx/bfdbaddb135dd0cb000829ec172f47768a972e443c9262e546859b218f7f3fd0), about 45 seconds each. Both accounts belong to the same person, and the same wallet paid and received. In another escrow, paid by a test wallet, a university account in Outlook (Microsoft 365) [approved the payment](https://stellar.expert/explorer/testnet/tx/d60bfe80ca490bc5c163c06fd3625820baa8d9ecfb56ba303b31d2a72abc1dd8) in 32 seconds. No other service was tested from end to end, although the circuit accepts emails signed by iCloud and by personal Outlook accounts. Every other test uses simulated mailboxes. The copy in the sent folder usually has no signature.
- **Nobody outside the project has used it yet.** On December 29, 2026, three simulated users, AI agents that only saw the screens of the public site, each finished their part on testnet: one paid, one received and one approved. The texts that confused them were changed after that. They are not real people.
- **DNS does not list keys.** The app tries the names that common mail services use, from a list in [`web/src/mail.ts`](web/src/mail.ts) that is updated by hand. If a service starts to sign with a new name, its emails do not work in new escrows until that list has it. For other domains, the payer needs a past email of the approver, and the receiver gives a Stellar address.
- **The examples are synthetic.** They come from reserved `.example` domains and are signed with keys generated by this repo's scripts. The keys of the simulated people live in your browser.
- **The date is the one the mail server signed.** The contract trusts it, as it trusts the approver. It becomes public when the email is used.
- **The contract does not check who owns a key.** It cannot read DNS. The page of the escrow does, and warns the receiver when the domain does not publish the key.
- **If a mail service changes its keys** between the deposit and the email, that email does not work and the payer gets a refund when the time ends.
- **Only the sender, the subject and the date are proved**, not the message. Subjects with accents or symbols must match a past email exactly.
- **In Trustless Work, who approves cannot change.** If that person loses their address, only a dispute there can move the money. Whoever made the link has the only copy of its secret code, in their browser.
- **Stellar archives what nobody pays to keep.** A new escrow lasts about a week there. After that it is not lost: whoever uses it next pays to bring it back. `docker compose run --rm tools node circuits/scripts/extend.mjs` keeps the contracts and the examples for 90 days more. It ran on December 29, 2026 ([transaction](https://stellar.expert/explorer/testnet/tx/0dad773684e3e317376e04c5d9ffde2b838123556d96f4996aec19441e74162a)).
- **Someone pays the network fee.** On testnet it is a throwaway account that the mailbox creates. Mainnet would need a sponsor or the receiver's own wallet.
- **Without the mailbox, proving needs a computer.** The browser uses hundreds of megabytes of memory.
- **Varial has no automated tests.** They pay with the fingerprint wallet and with the test wallet of the demo. By hand, a person deposited 5 XLM with the extension in Brave, and [an email released them](https://stellar.expert/explorer/testnet/tx/024a77b50f11411884684a192744d2ac0ddf426b96a005753e31af977490da3c). Paying in USDC with it was not tried.
- **Single-contributor trusted setup.** Whoever ran it could forge proofs. Not for real funds.
- **Limits:** RSA-2048 keys, "relaxed" DKIM headers up to 1,015 bytes, sender addresses up to 93 and subjects up to 124.
- **Selling insurance needs a license.** This is a technical demo.

## Third-party code

- [zk-email-verify](https://github.com/zkemail/zk-email-verify) circuits and helpers (MIT).
- [circomlib](https://github.com/iden3/circomlib) and [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0).
- [rapidsnark](https://github.com/iden3/rapidsnark) (LGPL-3.0), compiled by the image of the mailbox, [smtp-server](https://github.com/nodemailer/smtp-server) and [Nodemailer](https://github.com/nodemailer/nodemailer) (MIT-0).
- `contracts/signed-email/src/groth16.rs` follows the structure of Stellar's [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier).
- `contracts/approver` calls the public functions of the contracts of [Trustless Work](https://github.com/Trustless-Work), whose repository has no license: only their names and types are written here, and no code was copied.
- The web app uses the [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) (Apache-2.0), [Smart Account Kit](https://github.com/stellar/smart-account-kit) (Apache-2.0), [SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn) (MIT), [Varial SDK](https://github.com/stellar/freighter) (Apache-2.0), [poseidon-lite](https://github.com/vimwitch/poseidon-lite) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [Rokkitt](https://github.com/googlefonts/RokkittFont), [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk) and [Courier Prime](https://github.com/quoteunquoteapps/CourierPrime) (OFL-1.1). The sky and the pictures in `web/src/assets/art` were generated for this project with OpenAI ImageGen. The mail carrier walks in an animated SVG that moves its painted parts.

## Related work

The projects in the table at the top came before this one or were made at the same time. [OpenZeppelin](https://github.com/OpenZeppelin/stellar-contracts/tree/main/packages/zk-email) is building a registry of the keys that sign emails. With one, the contract could check whose key it is, which today only the page does. [Federation](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md) and [Soroban Domains](https://sorobandomains.org) already give names to Stellar wallets, through a trusted server or a name that people register. On Ethereum, [Email Wallet](https://docs.zk.email/email-wallet/) sends tokens to email addresses with zkEmail. No code was taken from them.

## License

[GPL-3.0](LICENSE). The circuits and the browser prover build on circomlib and snarkjs, which use the same license.
