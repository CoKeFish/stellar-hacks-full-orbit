import PostalMime from 'postal-mime'
import type { samples as preparedSamples } from '../samples'
import key from '../../circuits/fixtures/verifying_key.json'
import deployment from '../../deployments/testnet.json'

type Samples = typeof preparedSamples
declare const __SAMPLES__: Samples
export const samples = __SAMPLES__
export type Claim = Samples[keyof Samples]
export const contract = deployment.contract
export const payout = Number(deployment.payout) / 1e7 // test XLM, seven decimals
export const explorer = 'https://stellar.expert/explorer/testnet'

export type EmailPreview = Claim | Pick<Claim, 'sender' | 'email' | 'subject'>

// Only a complete example can use its saved proof. For all other messages
// parse the header block alone. Never render mail HTML or load attachments.
export async function readEmail(file: File): Promise<EmailPreview> {
  if (!/\.eml$/i.test(file.name)) throw new Error('Choose an email saved as an .eml file.')
  const head = await file.slice(0, 64 * 1024).text()
  if (file.size <= 64 * 1024) {
    const text = head.replace(/\r?\n/g, '\r\n')
    const match = Object.values(samples).find(sample => sample.raw === text)
    if (match) return match
  }

  const end = head.search(/\r?\n\r?\n/)
  if (end < 0) throw new Error('Cannot read the headers. Export the original email as an .eml file.')
  const { from, subject } = await PostalMime.parse(head.slice(0, end) + '\r\n\r\n')
  if (!from?.address || !subject?.trim()) throw new Error('This preview needs a sender address and a subject.')
  return { sender: from.name || from.address, email: from.name ? from.address : '', subject }
}

// Reverse the existing Soroban point encoding. G2 puts the imaginary
// component first on Stellar and the real component first in snarkjs.
const word = (hex: string, index: number) =>
  BigInt('0x' + hex.slice(64 * index, 64 * (index + 1))).toString()
const g1 = (hex: string) => [word(hex, 0), word(hex, 1), '1']
const g2 = (hex: string) => [
  [word(hex, 1), word(hex, 0)], [word(hex, 3), word(hex, 2)], ['1', '0'],
]

const verifyingKey = {
  protocol: 'groth16', curve: 'bn128', nPublic: key.ic.length - 1,
  vk_alpha_1: g1(key.alpha), vk_beta_2: g2(key.beta), vk_gamma_2: g2(key.gamma),
  vk_delta_2: g2(key.delta), IC: key.ic.map(g1),
}

// Same four little-endian 31-byte words as push_subject in the contract.
function subjectSignals(subject: string) {
  const bytes = new TextEncoder().encode(subject)
  if (bytes.length > 124) throw new Error('Subject too long')
  return Array.from({ length: 4 }, (_, i) => bytes.slice(i * 31, (i + 1) * 31)
    .reduceRight((word, byte) => word * 256n + BigInt(byte), 0n).toString())
}

export async function verifyProof({ claim, claimant, subject }: Claim) {
  const { groth16 } = await import('snarkjs')
  const signals = [claim.senderKeyHash, claim.nullifier, ...subjectSignals(subject), claimant]
  const { a, b, c } = claim.proof
  return groth16.verify(verifyingKey, signals, {
    protocol: 'groth16', curve: 'bn128', pi_a: g1(a), pi_b: g2(b), pi_c: g1(c),
  })
}

type Operation = {
  transaction_successful: boolean
  transaction_hash: string
  type: string
  parameters?: { value: string }[]
  asset_balance_changes?: { type: string; asset_type: string; from?: string; to?: string; amount: string }[] | null
}

// The record must be this exact claim and must show the payout reaching the holder.
export async function checkRecord({ transaction, parameters, claim }: Claim, signal: AbortSignal) {
  const response = await fetch(
    `https://horizon-testnet.stellar.org/transactions/${transaction}/operations`,
    { signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]), referrerPolicy: 'no-referrer' },
  )
  if (!response.ok) throw new Error('Testnet record unavailable')
  const records: Operation[] = (await response.json())._embedded.records
  return records.some(op =>
    op.type === 'invoke_host_function' && op.transaction_successful === true &&
    op.transaction_hash === transaction && op.parameters?.length === parameters.length &&
    parameters.every((expected, index) => op.parameters?.[index].value === expected) &&
    op.asset_balance_changes?.some(change =>
      change.type === 'transfer' && change.asset_type === 'native' && change.from === contract &&
      change.to === claim.claimant && Number(change.amount) === payout),
  )
}
