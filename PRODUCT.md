# We Regret

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated choice for the demo. HTML, CSS and TypeScript with Vite let a judge run it locally or open a static build. Verification runs in the browser.

## Users

A payer defines a payment condition. A claimant uses a signed email to show that the condition was met. Hackathon judges can inspect the mechanism with synthetic examples.

## Product Purpose

We Regret is a general-purpose engine for conditional payments on Stellar. A rule specifies which sender must sign which subject for a claim to qualify. The recipient and message body stay off the ledger.

## Positioning

The same circuit handles different payment conditions. A Soroban rule specifies the signing key and the required subject around a reference. The contract checks a zero-knowledge proof for a specific holder and pays once from the payer's deposit.

## Operating Context

The demo uses existing testnet claims. Judges should be able to inspect the evidence from a phone or a laptop without a wallet, proving setup or personal mail.

## Capabilities and Constraints

The browser can preview the sender and subject of a local email. Only bundled examples currently have saved proofs and testnet receipts. The application verifies those proofs and looks up the transactions. Those claims were paid in test XLM. Creating rules, generating fresh proofs and sending claims remain outside this web demo.

## Brand Commitments

We Regret takes its name from “We regret to inform you”. Use plain English for the hackathon audience and identify simulations clearly.

## Evidence on Hand

The signed emails, public keys, proofs and verification key live in `circuits/fixtures`. The contract ID and transaction hashes come from `deployments/testnet.json`.

## Product Principles

- Describe the payment rule first. Keep specific use cases inside examples. They do not define product categories, audiences or navigation.
- Make the original evidence easy to inspect.
- Distinguish what the browser verifies from what the network confirms.
- Keep private information off the network.
