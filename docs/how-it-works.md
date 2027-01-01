# How it works

The short version is in the [README](../README.md#how-it-works).

## What each person does

| Who | What they do |
|---|---|
| **Payer** | Answers three questions, one at a time: who receives, who approves and how much. The app suggests the dates and the subjects. One button creates the wallet, if there is none yet, and moves all the money into the contract. Postpaid then sends each person their link by email. The next time, choosing the same people is a tap. |
| **Receiver** | Opens the link, creates a wallet with a fingerprint or brings one, and confirms it with an email of their own that names it, already written. The money arrives alone after each approval. No extension or fees needed. In the next escrow of the same payer, that wallet is chosen by itself. |
| **Receiver, when the job is done** | Sends a normal email that says what they did, with their files attached. This step is optional: an approval does not wait for it. |
| **Approver** | Opens their link, taps *Approve* and sends the email that appears, or writes it on their own. Mail servers already sign what they send (DKIM), so there is nothing to install. It can be the payer, who then approves from their own page. |
| **Mailbox** | Gets those emails at `pay@postpaid.suchima.com`, proves each one and sends the proof. It cannot take the money or send it anywhere else. |
| **Contract** | Holds the money, checks each proof and pays that milestone. Only an email sent after the deposit and before its last day counts. What nobody collects in time can be refunded to the payer. |

## From the deposit to the payment

1. The payer's browser reads from DNS the keys that sign for the approver's mail service. If it does not know where that service publishes them, it takes the key from a past email of the approver.
2. `deposit` stores the escrow and takes the money. Its id is the hash of its content.
3. The receiver sends the mailbox an email with the subject `Send my Postpaid money to <wallet>`. `set_wallet` checks its proof and stores that wallet. A newer email changes it. If the payer wrote a Stellar address, this step does not exist.
4. The approver sends the mailbox their email, with a copy to the receiver. The mailbox finds the milestone, asks the contract whether it can still release it and makes a Groth16 proof: *the holder of this key signed an email from this address with this subject on this date, and this wallet presents it*.
5. `release` checks that the email was sent after the deposit and before the last day of the milestone, takes the approver, the subject and the wallet from its own storage, checks the proof with Stellar's native BN254 pairing, marks the email as used and pays. The other milestones keep waiting.

## The mailbox

`web/mailbox` is a mail server and a small web server with one job queue, where the simulated people of the demo let the real emails go first. It answers each email before it accepts it: if the signature, the sender, the subject or the date is wrong, the mail service of the sender returns the message with the reason. An approval that arrives before the receiver has a wallet waits for it. Proofs are made one at a time by [rapidsnark](https://github.com/iden3/rapidsnark), with less than 1 GB of memory. On the public server an email takes about 15 seconds, from the proof to the payment, with up to three processors. That server has no ADX instructions, which the fast arithmetic of rapidsnark needs, so [`web/mailbox/rapidsnark`](../web/mailbox/rapidsnark) rewrites the slow one. The image is only built if a comparison with the original finds no difference.

It proves an example before it opens, so a server that cannot make proofs never takes an email.

**What it can do.** The proof is tied to the wallet that the receiver chose, and the contract checks it. A dishonest mailbox could read the headers of the emails or ignore them, but not take the money, send it to another wallet or approve anything. That holds while nobody forges proofs, which the person who made the [proving key](limits.md) could do.

**What it keeps.** The link of each escrow, until nothing is left to pay, which it checks every hour, and the headers of an email, until it is used. It stores the message and the attachments of only one kind of email: the ones that deliver a job. They are encrypted with the code of the escrow, which the mailbox forgets with the link: after that, only whoever has the link can read them. The files are deleted after 90 days; the text stays. The headers of one email stay: the last one with which someone chose a wallet, for each payer. The contract accepts it in any later escrow for that address, so in the next one of the same payer the mailbox proves it again and that person does nothing. In the escrow of another payer it stays quiet: anyone could deposit a cent for an address only to see its wallet. A newer email changes the wallet.

**It can write to people too.** With an account in a mail service, it sends each person their link after the deposit, and the payer sends nothing. It only writes to the addresses in the escrow, with a limit per day, and not to a payer who also approves. Every email to one person about the same escrow goes in one thread, and an answer goes to the other person, not to the mailbox. The two that wait for a delivery are the exception: their answer is the delivery. It keeps when it wrote, never what people say to each other.

**The payer can ask for the news.** They send an email from their own address, already written, and the mailbox answers in one thread when something is delivered, paid, about to expire or ready for a refund. Another email stops it, and every notice has a link for that. Nobody else can sign them up or stop them: the mailbox only takes that email if the domain of its address signed it. The one at `postpaid.suchima.com` writes from `postpaid@codanda.com`. In a mailbox without that account, or past the limit, the payer sends an email that the app wrote.

**It is optional.** The page of the receiver also takes the email as a file. If the mailbox does not answer, that browser makes the proof, with the [prover files](development.md#prover-files). Anyone can run another mailbox: see [Run your own mailbox](development.md#run-your-own-mailbox).

## What was delivered

The receiver writes a normal email, from any mail app: what they did, and their files attached. It is an answer to the email that Postpaid sent them when they chose their wallet, or a new one to the mailbox. There is no code to copy and no page to open.

1. Their mail service signs the email (DKIM). That signature covers the headers and a hash of the body, so it also covers the text and the files.
2. The mailbox checks the signature, the hash of the body, and that the sender is the receiver of an escrow. It knows which job it is by the thread, by the name of the job in the subject, or because that person has only one. If there is a doubt, it returns the email with the reason. The milestone is the first one that waits, unless the subject names another.
3. It keeps the whole email encrypted with the secret code of the escrow, and tells whoever approves in the thread that they already have.
4. It computes a fingerprint (SHA-256) of the id of the escrow, its code, the milestone and the signed headers, and writes it in a transaction on Stellar, as its memo. Nobody can read the delivery there or relate it to the escrow, and its date cannot be changed later.

**Anyone with the link can check it without trusting the mailbox.** The page checks the signature of the email and that it is from the receiver that the contract knows, computes the fingerprint, and looks for the memo on Stellar. Then it gets the email itself, checks that its text and its files are the ones that were signed, and lets people download them. If something does not match, it says so.

Another email corrects the one before, and both stay. An automatic answer, such as the one of someone on vacation, delivers nothing. The files can take 14 MB in each email and 60 MB in each escrow, which takes 20 emails; for more, a link in the text is enough.

A delivery moves no money: only the email of whoever approves does.

## Several people at once

*Pay several people* takes a list, one line for each person: name, email, amount and, if there is one, the job. One person approves all of them, and everyone has the same dates.

On Stellar, each person has an escrow of their own, the same as any other: it is approved, paid or refunded alone. [`together`](../contracts/together/src/lib.rs) calls `deposit` once for each one, so one signature opens all of them or none. It has no admin and never holds money. With several milestones, each one pays an equal part.

**The payer** has a page to follow up. For each person it shows the job and the amount, who has to act now and until when, and a history with the date and the transaction of each step. What is about to expire comes first. From there the payer can write to someone, get a refund of what expired, or ask Postpaid for a reminder, which goes in the thread of its first email, once a day. The page of a single escrow has the same history and reminders.

**Whoever approves** gets one email for the whole list, and one page. Each person still needs an email of their own, because one email releases one milestone.

**Each receiver** gets their own link and sees nothing about the others: the code of each escrow comes from a secret that only the payer and the approver have.

One transaction of Stellar has a maximum size. With the fingerprint wallet, on testnet, 40 people with two milestones [fit](https://stellar.expert/explorer/testnet/tx/986f5ff7a549386c258c3fdb5bf3476e19edcf3c1b1522d9f00f91d65254111c) and 45 did not, so the app stops at 30 people with [three milestones](https://stellar.expert/explorer/testnet/tx/7d91fa24d9e3866f05dba5d5a563b873718214236452cc0ed4b6668b0eb41bf7).

## The wallet that opens with a fingerprint

It is a smart account: a contract on Stellar that obeys a [passkey](https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets). The device keeps the key and signs with the fingerprint, the face or the PIN, and the contract checks that signature (secp256r1). The app uses Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit) and the contracts that its authors deployed on testnet. The *My wallet* page shows its balance and sends USDC or XLM to any Stellar address.

The kit has a public index to find a wallet from another device, but it does not have yet the transaction that created each wallet. `web/src/passkey.ts` finds it in the history of Stellar, and the kit checks it before it opens the wallet. The escrow contract did not change: for it, this wallet is one more address.

## Signing in is optional

Whoever opens a wallet with a fingerprint is also signed in: on another device, *Sign in* brings their wallet, their escrows and the people in them. Nobody has to, and whoever only approves never sees it.

There is no password and no user name. While the passkey signs, it also gives a secret that only it can compute ([PRF](https://www.w3.org/TR/webauthn-3/#prf-extension)). The browser derives a key from it, encrypts the list and leaves it in the mailbox, which stores bytes that it cannot read under a name that says nothing. It takes 5,000 of them, and 20 new ones a day from the same network. On a device whose passkeys have no PRF, everything stays in that browser and the page says so.

## USDC and XLM

The contract takes any Stellar token. The app offers USDC and XLM, and shows any other token as unknown. A classic Stellar account has to accept USDC before it can receive it, so the app checks that before the deposit and before a wallet is chosen, and the mailbox holds an approval until the money can arrive. The wallets with a fingerprint need nothing. Test USDC is the one that [Circle issues on testnet](https://developers.circle.com/stablecoins/usdc-contract-addresses); the app buys it with test XLM on Stellar's own exchange.

## Approve a Trustless Work escrow by email

[Trustless Work](https://www.trustlesswork.com) already runs escrows with milestones on Stellar, but whoever approves there needs a wallet. A second contract, [`approver`](../contracts/approver/src/lib.rs), lets them do it with an email, while Trustless Work keeps the money and its own rules.

1. The payer creates the escrow in Trustless Work and names the address of `approver` as its *approver* and its *release signer*.
2. The admin of that escrow says who approves, once, with `set_approver`. Only a fingerprint of the email address is stored.
3. That person sends an email with the subject `Approve milestone 1 of <escrow>`. The mailbox proves it, and `approve` checks the proof and calls `approve_and_release_milestones` in the escrow, which pays the receiver.

**Try it:** open [With Trustless Work](https://postpaid-stellar.vercel.app/#/trustless) and press *Try it with an example*. It creates a real escrow with their public factory on testnet, deposits 100 USDC and opens the page of whoever approves. The people are simulated; the escrow, the money and the proof are not.

`approver` has no admin, never holds money and uses the same circuit and key as the main contract. Both share the check of an email in [`contracts/signed-email`](../contracts/signed-email/src/lib.rs), which any other Soroban contract can use too.

**Its limits.** It works with multi-release escrows of Trustless Work V2, which is in beta, and only with the version that their testnet factory creates today; the app rejects the others. On mainnet that function takes other arguments, so `approver` would need a change. It was tested against their contracts on testnet, not with their app or their API. The subject of these emails is public, because it only names the escrow and the milestone. Trustless Work keeps 0.3% of each payment.

## What is public and what is private

| Public on Stellar | Only in the link |
|---|---|
| Amounts, dates and token | Name of the job |
| Wallets of the payer and the receiver | Email addresses of the approver and the receiver |
| Fingerprints of the people and the subjects | Exact subjects |
| Date and time zone of each email that was used | What was delivered |
| Fingerprint of each delivery, without saying of which escrow | The secret code of the escrow |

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
