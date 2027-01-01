import type { samples as preparedSamples } from '../samples'
import key from '../../circuits/fixtures/verifying_key.json' with { type: 'json' }
import deployment from '../../deployments/testnet.json' with { type: 'json' }

type Samples = typeof preparedSamples
declare const __SAMPLES__: Samples
export const samples = __SAMPLES__
export type Claim = Samples[keyof Samples]
export const contract = deployment.contract
export const amount = Number(deployment.amount) / 1e7 // test XLM, seven decimals
export const explorer = 'https://stellar.expert/explorer/testnet'

// Reverse the existing Soroban point encoding. G2 puts the imaginary
// component first on Stellar and the real component first in snarkjs.
const word = (hex: string, index: number) => BigInt('0x' + hex.slice(64 * index, 64 * (index + 1))).toString()
const g1 = (hex: string) => [word(hex, 0), word(hex, 1), '1']
const g2 = (hex: string) => [
  [word(hex, 1), word(hex, 0)],
  [word(hex, 3), word(hex, 2)],
  ['1', '0'],
]

const verifyingKey = {
  protocol: 'groth16',
  curve: 'bn128',
  nPublic: key.ic.length - 1,
  vk_alpha_1: g1(key.alpha),
  vk_beta_2: g2(key.beta),
  vk_gamma_2: g2(key.gamma),
  vk_delta_2: g2(key.delta),
  IC: key.ic.map(g1),
}

// Same little-endian 31-byte words as push_text in the contract.
function textSignals(text: string, words: number) {
  const bytes = new TextEncoder().encode(text)
  if (bytes.length > 31 * words) throw new Error('Text too long')
  return Array.from({ length: words }, (_, i) =>
    bytes
      .slice(i * 31, (i + 1) * 31)
      .reduceRight((word, byte) => word * 256n + BigInt(byte), 0n)
      .toString(),
  )
}

/** Computes the fingerprints again from the email, and checks the proof about them. */
export async function verifyProof({ claim, claimant }: Claim) {
  const [{ groth16 }, { keysOf }, { signerOf, subjectHash }] = await Promise.all([import('snarkjs'), import('./mail'), import('./details')])
  const code = BigInt(claim.code)
  const [key] = await keysOf(claim.sender)
  const signals = [
    claim.nullifier,
    signerOf(claim.sender, key.hash, code),
    subjectHash(claim.subject, code),
    0,
    0,
    0,
    0,
    ...textSignals(claim.date, 2),
    claimant,
    0,
  ].map(String)
  const { a, b, c } = claim.proof
  return groth16.verify(verifyingKey, signals, {
    protocol: 'groth16',
    curve: 'bn128',
    pi_a: g1(a),
    pi_b: g2(b),
    pi_c: g1(c),
  })
}

type Operation = {
  transaction_successful: boolean
  transaction_hash: string
  type: string
  parameters?: { value: string }[]
  asset_balance_changes?: { type: string; asset_type: string; from?: string; to?: string; amount: string }[] | null
}

// The record must be this exact release and must show the money reaching the receiver.
export async function checkRecord({ transaction, parameters, claim }: Claim, signal: AbortSignal) {
  const response = await fetch(`https://horizon-testnet.stellar.org/transactions/${transaction}/operations`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw new Error('Testnet record unavailable')
  const records: Operation[] = (await response.json())._embedded.records
  return records.some(
    op =>
      op.type === 'invoke_host_function' &&
      op.transaction_successful === true &&
      op.transaction_hash === transaction &&
      op.parameters?.length === parameters.length &&
      parameters.every((expected, index) => op.parameters?.[index].value === expected) &&
      op.asset_balance_changes?.some(
        change =>
          change.type === 'transfer' &&
          change.asset_type === 'native' &&
          change.from === contract &&
          change.to === claim.claimant &&
          Number(change.amount) === amount,
      ),
  )
}
