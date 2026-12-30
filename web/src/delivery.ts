import { fromLink, signerOf, toLink, type Details } from './details'
import { decodeWords, keyHash, readSigned, type SignedEmail } from './mail'

// What the receiver hands in, so that everyone can follow it later: who, what
// and when. The receiver signs it with an email, as every other step, and its
// subject has the fingerprint of what they deliver. Stellar gets that
// fingerprint too, which says nothing to whoever does not have the link.

/** A file never leaves the computer of its owner. Its hash says if another copy is the same. */
export type File = { name: string, size: number, hash: string }
export type Content = { milestone: number, note: string, link: string, files: File[] }
/** That there is one, without saying what it is. The transaction has its fingerprint. */
export type Notice = { milestone: number, fingerprint: string, at: number, transaction?: string }
/** As the mailbox keeps it. Only the link of the escrow opens it, also for the mailbox. */
export type Delivery = Notice & { sealed: string }
/** For whoever has the link. */
export type Handed = Delivery & Content & {
  /** The email of the receiver of this escrow says it, and not only Postpaid. */
  genuine: boolean
}

export const MOST = { note: 500, link: 500, files: 5, name: 120 }

const toHex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
const hashOf = (bytes: Uint8Array) => crypto.subtle.digest('SHA-256', bytes as BufferSource)
const encode = (text: string) => new TextEncoder().encode(text)
export const hashFile = async (file: Blob) => toHex(await file.arrayBuffer().then(bytes => hashOf(new Uint8Array(bytes))))

/** Undefined if it is not a delivery, or has nothing in it. Anyone with the link can write one. */
export function readContent(value: unknown): Content | undefined {
  const { milestone, note, link, files } = (value ?? {}) as Content
  const isText = (text: unknown, most: number): text is string => typeof text === 'string' && text.length <= most
  if (!Number.isInteger(milestone) || milestone < 0 || !isText(note, MOST.note) || !isText(link, MOST.link) || link && !isLink(link)
    || !Array.isArray(files) || files.length > MOST.files
    || !files.every(({ name, size, hash }) => isText(name, MOST.name) && name && Number.isSafeInteger(size) && size >= 0 && /^[0-9a-f]{64}$/.test(hash))
    || !note.trim() && !link && !files.length) return undefined
  return { milestone, note, link, files: files.map(({ name, size, hash }) => ({ name, size, hash })) }
}
export const isLink = (text: string) => /^https?:\/\/[^\s]+$/.test(text) && URL.canParse(text)

/** The secret code of the escrow is part of it, so nobody can guess what it is about. */
export const fingerprintOf = async (id: string, code: bigint, { milestone, note, link, files }: Content) =>
  toHex(await hashOf(encode(JSON.stringify(['postpaid delivery', id, code.toString(16), milestone, note, link, files.map(({ name, size, hash }) => [name, size, hash])]))))

/** Half of a fingerprint already names only one thing, and it fits in a subject. */
export const shortOf = (fingerprint: string) => fingerprint.slice(0, 32)
/** Mail services write accents in other ways, which take a lot of space. */
const plain = (name: string) => name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 40)
export const subjectWith = (words: string, name: string, token: string) => `${plain(words)}: ${plain(name) || 'Postpaid'} (${shortOf(token)})`
/** The fingerprint in a subject, or undefined. */
export const tokenIn = (subject: string) => decodeWords(subject).match(/\(([0-9a-f]{32})\)$/)?.[1]

const keyFor = async (code: bigint) => crypto.subtle.importKey('raw', await hashOf(encode(`postpaid delivery key ${code.toString(16)}`)), 'AES-GCM', false, ['encrypt', 'decrypt'])
type Sealed = { content: Content, header: string, signature: string, modulus: string }

export async function sealDelivery(id: string, code: bigint, content: Content, { header, signature, modulus, sentAt }: SignedEmail): Promise<Delivery> {
  const inside: Sealed = { content, header, signature: signature.toString(16), modulus: modulus.toString(16) }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const closed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(code), encode(JSON.stringify(inside)))
  return { milestone: content.milestone, fingerprint: await fingerprintOf(id, code, content), at: sentAt, sealed: toLink(new Uint8Array([...iv, ...new Uint8Array(closed)])) }
}

/** What is inside, for whoever has the code of the escrow. It says nothing yet about who wrote it. */
export async function unseal(code: bigint, sealed: string): Promise<Sealed | undefined> {
  try {
    const bytes = fromLink(sealed)
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await keyFor(code), bytes.slice(12))
    const inside: Sealed = JSON.parse(new TextDecoder().decode(opened))
    const content = readContent(inside.content)
    return content && { ...inside, content }
  } catch {
    return undefined
  }
}

/**
 * Opens a delivery and checks it without trusting whoever kept it: the email
 * has to be signed with a key that this escrow has on Stellar for its receiver.
 * @param signers the ones of the receiver, as the contract has them
 */
export async function openDelivery(id: string, { code, receiver }: Details, signers: bigint[], delivery: Delivery): Promise<Handed | undefined> {
  const inside = await unseal(code, delivery.sealed)
  if (!inside) return undefined
  const { content, header } = inside
  const [signature, modulus] = [inside.signature, inside.modulus].map(hex => BigInt('0x' + hex))
  const fingerprint = await fingerprintOf(id, code, content)
  const email = await readSigned({ header, signature, modulus }).catch(() => undefined)
  const genuine = !!email && email.sender.toLowerCase() === receiver?.email && tokenIn(email.subject) === shortOf(fingerprint)
    && signers.includes(signerOf(email.sender, keyHash(modulus), code)) && fingerprint === delivery.fingerprint
  return { ...delivery, ...content, fingerprint, at: email?.sentAt ?? delivery.at, genuine }
}

/** In the subject of the email that asks for the news of some payments, or that stops them. Only whoever has their link knows it. */
export const newsToken = async (book: string, wanted = true) => shortOf(toHex(await hashOf(encode(`postpaid ${wanted ? 'news' : 'no news'} ${book}`))))

/** Whether a transaction of Stellar has this fingerprint. Undefined if nobody answers. */
export async function isRecorded({ transaction, fingerprint }: Notice): Promise<boolean | undefined> {
  try {
    const answer = await fetch(`https://horizon-testnet.stellar.org/transactions/${transaction}`, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) })
    if (answer.status === 404) return false
    const { successful, memo_type, memo } = await answer.json()
    return successful === true && memo_type === 'hash' && toHex(Uint8Array.from(atob(memo), char => char.charCodeAt(0)).buffer) === fingerprint
  } catch {
    return undefined
  }
}
