# Postpaid

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated choice for the demo. HTML, CSS and TypeScript with Vite let a judge run it locally or open a static build. A small mailbox on a server makes the proofs.

## Users

- **Payer:** deposits money that an email will release. Wants to set it up in minutes, sign once and get a refund if nothing happens.
- **Receiver:** has a link and, one day, an email. May have no wallet, no XLM and no idea of what a proof is. Their email address is enough to be paid: they choose a wallet later, with an email of their own that is already written.
- **Hackathon judge:** plays the three roles alone in one browser, in the demo.

The approver releases a milestone with an email. Their link opens it already written. They need no wallet, no account and nothing to install.

## Product Purpose

Postpaid is for following up on work and paying for it by email, one person or many. Underneath, it is escrow on Stellar that an email releases, a general-purpose engine: an escrow has an approver, a receiver and one or more milestones, each with its amount and the exact subject of the email that releases it. No email address, subject or message reaches the ledger.

## Positioning

One circuit and one contract serve any approver and subject. The contract holds the deposit, checks a zero-knowledge proof made for one wallet and pays each milestone once. The same circuit proves the email with which the receiver names a wallet. There is no admin.

## Operating Context

Everyone can work from any device, and nobody downloads anything. The links are the only thing they exchange, and they carry the private data. A wallet that opens with a fingerprint is offered first, and Varial is the alternative.

## Capabilities and Constraints

People write to the mailbox of Postpaid. It checks the signature against DNS, makes the proof and sends it from a throwaway testnet account. If it does not answer, the browser of the receiver can do the same from the file of the email, after a download of 244 MB. Only the sender, the subject and the date are proved, and only the date is public. The email must be sent after the deposit. Everything runs on testnet.

## Brand Commitments

The name joins *post*, the mail that approves, and *paid*, what happens next. The app speaks English and Spanish, in plain words. The repository is in English for the hackathon audience. Identify simulations clearly.

## Evidence on Hand

The signed emails, public keys, proofs and verification key live in `circuits/fixtures`. The contract ID and transaction hashes come from `deployments/testnet.json`.

## Product Principles

- Ask each person only for what nobody else can provide. Read the rest from the email, and write for them what the app already knows: subjects, addresses and links.
- Use the names that escrow already has: deposit, approver, receiver, milestone, release and refund. In Spanish: depositar en garantía, quien paga, quien aprueba, quien recibe, hito, liberar y reembolsar.
- Each person has one name and one page. The first sentence of the page says which one they are.
- One step at a time. Each page shows the whole path, opens only the current step and gives it one main button. Help lives inside its step, and only shows when it is needed.
- Say each thing once, in one short sentence.
- The service and the demo do not mix. Everything simulated lives in the bar of the demo, which real people never see. The tag of the test network is always visible.
- Describe the escrow first. Keep specific use cases inside examples. They do not define product categories, audiences or navigation.
- Make the original evidence easy to inspect.
- Distinguish what the mailbox or the browser verifies from what the network confirms.
- Say who can read what. The mailbox reads the emails that people send to it; Stellar never does.
- Keep private information off the network.
