import { poseidon2 } from 'poseidon-lite/poseidon2'
import { fromLink, toLink, type Details, type Person } from './details'

// Payments to several people that one person approves. On Stellar each one has
// an escrow of their own, which ends alone: contracts/together only opens them
// with one signature. What keeps them together is this list, which travels in a
// link, like the details of an escrow.

/**
 * What fits in one transaction of Stellar, also with the longest details. On
 * testnet, a wallet that a fingerprint opens paid 40 people with two milestones,
 * and 30 with three milestones and eight keys for each address. More did not fit.
 */
export const MAX_PEOPLE = 30
export const MAX_PARTS = 3

/** Someone who gets paid, what for, and the escrow where their money waits. */
export type Member = { id: string; name: string; email: string; job: string }
export type Group = {
  name: string
  /** Each escrow has a code that comes from this one. From one of them, nobody gets the others. */
  secret: bigint
  /** How the subjects of the approvals start. */
  reference: string
  approver: Person
  milestones: number
  people: Member[]
  /** The names of the DKIM keys of each domain. */
  keys: { [domain: string]: string[] }
}
/** Before the deposit, nobody has an escrow yet. */
export type Draft = Omit<Group, 'people'> & { people: Omit<Member, 'id'>[] }

export const domainIn = (email: string) => email.split('@').pop()!
/** Not the id of any escrow, so nobody takes one for the other. */
export const idOf = ({ people }: Group) => people[0].id.slice(0, 16)

/** The details of the escrow of one person, as their link has them. */
export function detailsOf({ name, secret, reference, approver, milestones, people, keys }: Draft, index: number): Details {
  const { email, job } = people[index]
  const subject = `${reference}-${index + 1}`
  return {
    name: job || name,
    approver,
    receiver: { email, keys: keys[domainIn(email)] },
    code: poseidon2([secret, index]) % 2n ** 248n, // it has to fit in a link, as any other code
    subjects: milestones === 1 ? [subject] : Array.from({ length: milestones }, (_, part) => `${subject}-${part + 1}`),
  }
}

const CENT = 100_000n
/** Divides an amount in equal parts without fractions of a cent. The last one has the rest. */
export function split(amount: bigint, parts: number) {
  const exact = amount / BigInt(parts)
  const each = exact > CENT ? exact - (exact % CENT) : exact
  return Array.from({ length: parts }, (_, part) => (part < parts - 1 ? each : amount - each * BigInt(parts - 1)))
}

type Packed = [
  name: string,
  secret: string,
  reference: string,
  approver: string[],
  milestones: number,
  people: [name: string, email: string, job: string][],
  keys: Group['keys'],
]
const ID = 32

export function packGroup({ name, secret, reference, approver, milestones, people, keys }: Group) {
  const ids = Uint8Array.from(
    people
      .map(({ id }) => id)
      .join('')
      .match(/../g)!,
    pair => parseInt(pair, 16),
  )
  const packed: Packed = [
    name,
    secret.toString(16),
    reference,
    [approver.email, ...approver.keys],
    milestones,
    people.map(({ name, email, job }) => [name, email, job]),
    keys,
  ]
  return `${toLink(ids)}.${toLink(new TextEncoder().encode(JSON.stringify(packed)))}`
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(isText)
/** Undefined if the text is not whole. As in any link, nothing in it is trusted yet. */
export function unpackGroup(text: string): Group | undefined {
  try {
    const [ids, rest] = text.split('.').map(fromLink)
    const [name, secret, reference, approver, milestones, people, keys]: Packed = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(rest),
    )
    if (
      !isText(name) ||
      !isText(reference) ||
      !/^[0-9a-f]{1,62}$/.test(secret) ||
      !isList(approver) ||
      !Number.isInteger(milestones) ||
      milestones < 1 ||
      milestones > MAX_PARTS ||
      !Array.isArray(people) ||
      !people.length ||
      people.length > MAX_PEOPLE ||
      ids.length !== people.length * ID ||
      !people.every(person => isList(person) && person.length === 3 && isList(keys[domainIn(person[1])]))
    )
      return undefined
    const id = (index: number) =>
      Array.from(ids.subarray(index * ID, (index + 1) * ID), byte => byte.toString(16).padStart(2, '0')).join('')
    return {
      name,
      secret: BigInt('0x' + secret),
      reference,
      approver: { email: approver[0], keys: approver.slice(1) },
      milestones,
      keys,
      people: people.map(([name, email, job], index) => ({ id: id(index), name, email, job })),
    }
  } catch {
    return undefined
  }
}
