import { poseidon5 } from 'poseidon-lite/poseidon5'
import { signerInput, subjectInput } from '../../circuits/lib/email.ts'

// Stellar only has fingerprints of the addresses and subjects of an escrow. The
// readable part travels in its link, after the #, which browsers never send to
// a server.

/** An email address and the names of the DKIM keys that can sign for it. */
export type Person = { email: string, keys: string[] }
export type Details = {
  /** What the payer calls it. */
  name: string
  /** Makes the fingerprints impossible to guess. */
  code: bigint
  approver: Person
  /** Missing when the payer wrote a wallet. */
  receiver?: Person
  subjects: string[]
}

/** The same hashes as the circuit. */
export const signerOf = (email: string, keyHash: bigint, code: bigint) => poseidon5(signerInput(email, keyHash, code))
export const subjectHash = (subject: string, code: bigint) => poseidon5(subjectInput(subject, code))
/** 31 random bytes, so it always fits in the field. */
export const newCode = () => crypto.getRandomValues(new Uint8Array(31)).reduce((all, byte) => all * 256n + BigInt(byte), 0n)

type Packed = [name: string, code: string, subjects: string[], approver: string[], receiver?: string[]]

export function pack({ name, code, subjects, approver, receiver }: Details) {
  const list = ({ email, keys }: Person) => [email, ...keys]
  const packed: Packed = [name, code.toString(16), subjects, list(approver)]
  if (receiver) packed.push(list(receiver))
  const bytes = new TextEncoder().encode(JSON.stringify(packed))
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Undefined if the text is not whole. Anyone can write a link, so nothing in it is trusted yet. */
export function unpack(text: string): Details | undefined {
  try {
    const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
    const packed: Packed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const [name, code, subjects, approver, receiver] = packed
    const strings = [subjects, approver, receiver ?? ['']]
    if (typeof name !== 'string' || !/^[0-9a-f]{1,62}$/.test(code)
      || !strings.every(list => Array.isArray(list) && list.length && list.every(item => typeof item === 'string'))) return undefined
    const person = ([email, ...keys]: string[]) => ({ email, keys })
    return { name, code: BigInt('0x' + code), subjects, approver: person(approver), ...receiver && { receiver: person(receiver) } }
  } catch {
    return undefined
  }
}
