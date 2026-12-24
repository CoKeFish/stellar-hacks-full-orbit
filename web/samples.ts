import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Address, nativeToScVal } from '@stellar/stellar-sdk/base'
import deployment from '../deployments/testnet.json' with { type: 'json' }
import flight from '../circuits/fixtures/flight.claim.json' with { type: 'json' }
import concert from '../circuits/fixtures/concert.claim.json' with { type: 'json' }

// Only these two public samples enter the web build. Keep the SDK, proving
// artifacts and the rest of the workspace out of the browser.
function sample(kind: keyof typeof deployment.claims, claim: typeof flight) {
  const { id, claim: transaction } = deployment.claims[kind]
  const raw = readFileSync(new URL(`../circuits/fixtures/${kind}.eml`, import.meta.url), 'utf8')
    .replace(/\r?\n/g, '\r\n')
  const { subject } = claim
  const sender = raw.match(/^From: (.+) <(.+)>\r?$/m)
  if (sender?.[2] !== claim.sender || raw.match(/^Subject: (.+)\r?$/m)?.[1] !== subject) {
    throw new Error(`Check the ${kind} email and the saved claim`)
  }

  // Mirror claimantSignal in circuits/scripts/soroban.mjs. Horizon returns
  // each operation parameter as a base64-encoded ScVal.
  const holder = new Address(claim.claimant).toScVal().toXDR()
  const claimant = BigInt('0x' + createHash('sha256').update(holder).digest('hex').slice(0, 62))
  const proof = Object.fromEntries(
    Object.entries(claim.proof).map(([key, hex]) => [key, Buffer.from(hex, 'hex')]),
  )
  const parameters = [
    new Address(deployment.contract).toScVal(),
    nativeToScVal('claim', { type: 'symbol' }),
    nativeToScVal(Buffer.from(id, 'hex')),
    nativeToScVal(0, { type: 'u32' }), // the first milestone
    nativeToScVal(claim.nullifier, { type: 'u256' }),
    nativeToScVal(Buffer.from(claim.date)),
    nativeToScVal(proof, { type: { a: ['symbol'], b: ['symbol'], c: ['symbol'] } }),
  ].map(value => value.toXDR('base64'))

  return {
    kind, raw, sender: sender[1], email: sender[2], subject,
    claimant: claimant.toString(), claim, parameters, transaction,
  }
}

export const samples = { flight: sample('flight', flight), concert: sample('concert', concert) }
