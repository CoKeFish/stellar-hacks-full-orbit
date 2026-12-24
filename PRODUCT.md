# Postpaid

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated choice for the demo. HTML, CSS and TypeScript with Vite let a judge run it locally or open a static build. Verification runs in the browser.

## Users

- **Payer:** promises money that an email will release. Wants to set it up in minutes, sign once and know the money comes back if nothing happens.
- **Receiver:** has a link and, one day, an email. May have no wallet, no XLM and no idea of what a proof is. Their email address is enough to be paid: they choose a wallet later, once, with an email of their own.
- **Hackathon judge:** plays both roles alone in one browser with a simulated sender.

The sender of the email approves the payment by writing it. They need no wallet, no account and nothing to install.

## Product Purpose

Postpaid lets an email approve a payment. It is a general-purpose engine for conditional payments on Stellar. A payment names the sender and one or more milestones, each with its amount and the exact subject of the email that releases it. The recipient and message body stay off the ledger.

## Positioning

One circuit and one contract serve any sender and subject. The contract holds the deposit, checks a zero-knowledge proof made for one receiver and pays each milestone once. The same circuit proves the email that links an address to a wallet. There is no admin.

## Operating Context

The payer can work from any device. The receiver needs a computer to download the email and make the proof. The link is the only thing they exchange.

## Capabilities and Constraints

The browser reads the email, checks the signature against DNS, makes the proof and sends the claim from a throwaway testnet account. The first proof downloads 243 MB. Only the sender, the subject and the date are proved. The email must be sent after the deposit. Everything runs on testnet.

## Brand Commitments

The name joins *post*, the mail that approves, and *paid*, what happens next. The app speaks English and Spanish, in plain words. The repository is in English for the hackathon audience. Identify simulations clearly.

## Evidence on Hand

The signed emails, public keys, proofs and verification key live in `circuits/fixtures`. The contract ID and transaction hashes come from `deployments/testnet.json`.

## Product Principles

- Ask each person only for what nobody else can provide. Read the rest from the email.
- Describe the payment first. Keep specific use cases inside examples. They do not define product categories, audiences or navigation.
- Make the original evidence easy to inspect.
- Distinguish what the browser verifies from what the network confirms.
- Keep private information off the network.
