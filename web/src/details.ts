import { poseidon5 } from 'poseidon-lite/poseidon5'
import { signerInput, subjectInput } from '../../circuits/lib/email.ts'

// Stellar only has fingerprints of the addresses and subjects of an escrow. The
// readable part travels in its link, after the #, which browsers never send to
// a server.

/** An email address and the names of the DKIM keys that can sign for it. */
export type Person = { email: string; keys: string[] }
export type Details = {
  /** What the payer calls it. */
  name: string
  /** Makes the fingerprints impossible to guess. */
  code: bigint
  approver: Person
  /** Missing when the payer wrote a wallet. */
  receiver?: Person
  subjects: string[]
  /**
   * The hash of one of the keys of the approver, only for an escrow of
   * Trustless Work. Its subjects are public, so they do not show that a link is
   * true. This does, without asking anyone.
   */
  key?: bigint
}

/** The same hashes as the circuit. */
export const signerOf = (email: string, keyHash: bigint, code: bigint) => poseidon5(signerInput(email, keyHash, code))
export const subjectHash = (subject: string, code: bigint) => poseidon5(subjectInput(subject, code))
/** 31 random bytes, so it always fits in the field. */
export const newCode = () => crypto.getRandomValues(new Uint8Array(31)).reduce((all, byte) => all * 256n + BigInt(byte), 0n)

/** Any bytes as text that a link can carry. */
export const toLink = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
export const fromLink = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))

type Packed = [name: string, code: string, subjects: string[], approver: string[], receiver?: string[] | null, key?: string]

export function pack({ name, code, subjects, approver, receiver, key }: Details) {
  const list = ({ email, keys }: Person) => [email, ...keys]
  const packed: Packed = [name, code.toString(16), subjects, list(approver)]
  if (receiver) packed.push(list(receiver))
  else if (key !== undefined) packed.push(null, key.toString(16))
  return toLink(new TextEncoder().encode(JSON.stringify(packed)))
}

/** Undefined if the text is not whole. Anyone can write a link, so nothing in it is trusted yet. */
export function unpack(text: string): Details | undefined {
  try {
    const packed: Packed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromLink(text)))
    const [name, code, subjects, approver, receiver, key] = packed
    const strings = [subjects, approver, receiver ?? ['']]
    if (
      typeof name !== 'string' ||
      !/^[0-9a-f]{1,62}$/.test(code) ||
      (key !== undefined && !/^[0-9a-f]{1,64}$/.test(key)) ||
      !strings.every(list => Array.isArray(list) && list.length && list.every(item => typeof item === 'string'))
    )
      return undefined
    const person = ([email, ...keys]: string[]) => ({ email, keys })
    return {
      name,
      code: BigInt('0x' + code),
      subjects,
      approver: person(approver),
      ...(receiver && { receiver: person(receiver) }),
      ...(key && { key: BigInt('0x' + key) }),
    }
  } catch {
    return undefined
  }
}
