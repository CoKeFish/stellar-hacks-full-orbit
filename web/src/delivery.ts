import { fromLink, signerOf, toLink, type Details } from './details'
import { decodeWords, hasSignedBody, keyHash, readSigned, type SignedEmail } from './mail'

// What the receiver hands in: a normal email of theirs, with what they say and
// their files. Their mail service signs it whole, so anyone with the link can
// check who sent it, what it said and when. Stellar gets a fingerprint of it,
// which says nothing to whoever does not have the link.

export type File = { name: string; size: number }
export type Content = { note: string; files: File[] }
/** That there is one, without saying what it is. The transaction has its fingerprint. */
export type Notice = { milestone: number; fingerprint: string; at: number; transaction?: string }
/** As the mailbox keeps it. Only the link of the escrow opens it, also for the mailbox. */
export type Delivery = Notice & { sealed: string; /** Of the whole email, which is kept apart. */ size: number }
/** For whoever has the link. */
export type Handed = Delivery &
  Content & {
    /** What their mail service signed. */
    header: string
    /** The email is from the receiver of this escrow, and not only Postpaid says it. */
    genuine: boolean
    /** The text and the files are the ones of that email. Missing until someone opens it whole. */
    whole?: boolean
  }

const MOST = { note: 3000, files: 20, name: 120 }

const toHex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
const hashOf = (bytes: Uint8Array) => crypto.subtle.digest('SHA-256', bytes as BufferSource)
const encode = (text: string) => new TextEncoder().encode(text)

/** What someone wrote, without the email that they answer and without their signature at the end. */
export function wordsIn(text: string) {
  const lines = text.replace(/\r/g, '').split('\n')
  const cut = lines.findIndex(
    (line, index) =>
      /^(-- |_{20,}|-+ ?(Original Message|Mensaje original) ?-+)$/i.test(line) ||
      (/^(From|De): /.test(line) && lines.slice(index + 1, index + 4).some(other => /^(Sent|Date|Enviado|Fecha)( el)?: /.test(other))),
  )
  return lines
    .slice(0, cut < 0 ? undefined : cut)
    .join('\n')
    .replace(/(^|\n)(On|El) [^\n]*(\n[^\n>]+)?:[ \t]*\n+(?=>)/g, '$1')
    .replace(/^>.*\n?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MOST.note)
}
const textOf = (html: string) =>
  html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>|<blockquote[\s\S]*<\/blockquote>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(nbsp|lt|gt|quot|amp|#39);/g,
      (_, name) => (({ 'nbsp': ' ', 'lt': '<', 'gt': '>', 'quot': '"', '#39': "'" }) as { [name: string]: string })[name] ?? '&',
    )

/** What an email says and brings. An image inside its text is not a file. */
export async function readContent(raw: Uint8Array) {
  const { default: PostalMime } = await import('postal-mime')
  const { text, html, attachments } = await PostalMime.parse(raw, { rfc822Attachments: true, maxPartCount: 500 })
  const files = attachments
    .filter(({ filename, disposition, related }) => disposition === 'attachment' || (filename && !related))
    .slice(0, MOST.files)
    .map(({ filename, content }) => {
      const bytes = typeof content === 'string' ? encode(content) : new Uint8Array(content)
      return {
        name: (filename ?? '').replace(/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/g, '').slice(-MOST.name) || 'file',
        size: bytes.length,
        bytes,
      }
    })
  return { note: wordsIn(text?.trim() ? text : textOf(html ?? '')), files }
}

/** The secret code of the escrow is part of it, so nobody can guess what it is about. The headers have the hash of all the rest. */
export const fingerprintOf = async (id: string, code: bigint, milestone: number, header: string) =>
  toHex(await hashOf(encode(JSON.stringify(['postpaid delivery', id, code.toString(16), milestone, header]))))

const keyFor = async (code: bigint) =>
  crypto.subtle.importKey('raw', await hashOf(encode(`postpaid delivery key ${code.toString(16)}`)), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
/** Closes something for whoever has the code of the escrow. */
export async function lock(code: bigint, bytes: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const closed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(code), bytes as BufferSource))
  const all = new Uint8Array(iv.length + closed.length)
  all.set(iv)
  all.set(closed, iv.length)
  return all
}
const unlock = async (code: bigint, bytes: Uint8Array) =>
  new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await keyFor(code), bytes.subarray(12) as BufferSource),
  )

type Sealed = { content: Content; header: string; signature: string; modulus: string }
export async function sealDelivery(
  id: string,
  code: bigint,
  milestone: number,
  { header, signature, modulus, sentAt }: SignedEmail,
  { note, files }: Content,
  size: number,
): Promise<Delivery> {
  const inside: Sealed = {
    content: { note, files: files.map(({ name, size }) => ({ name, size })) },
    header,
    signature: signature.toString(16),
    modulus: modulus.toString(16),
  }
  return {
    milestone,
    fingerprint: await fingerprintOf(id, code, milestone, header),
    at: sentAt,
    size,
    sealed: toLink(await lock(code, encode(JSON.stringify(inside)))),
  }
}
/** What is inside, for whoever has the code of the escrow. It says nothing yet about who wrote it. */
export async function unseal(code: bigint, sealed: string): Promise<Sealed | undefined> {
  try {
    return JSON.parse(new TextDecoder().decode(await unlock(code, fromLink(sealed))))
  } catch {
    return undefined
  }
}

/**
 * Opens a delivery and checks it without trusting whoever kept it: the email
 * has to be signed with a key that this escrow has on Stellar for its receiver.
 * @param signers the ones of the receiver, as the contract has them
 */
export async function openDelivery(
  id: string,
  { code, receiver }: Details,
  signers: bigint[],
  delivery: Delivery,
): Promise<Handed | undefined> {
  const inside = await unseal(code, delivery.sealed)
  if (!inside) return undefined
  const { content, header } = inside
  const [signature, modulus] = [inside.signature, inside.modulus].map(hex => BigInt('0x' + hex))
  const email = await readSigned({ header, signature, modulus }).catch(() => undefined)
  const genuine =
    !!email &&
    email.sender.toLowerCase() === receiver?.email &&
    signers.includes(signerOf(email.sender, keyHash(modulus), code)) &&
    (await fingerprintOf(id, code, delivery.milestone, header)) === delivery.fingerprint
  return { ...delivery, ...content, header, at: email?.sentAt ?? delivery.at, genuine }
}
/** The email itself, with its files. Undefined if it is not the one that they signed. */
export async function openOriginal(code: bigint, { header }: Pick<Handed, 'header'>, closed: Uint8Array) {
  const raw = await unlock(code, closed).catch(() => undefined)
  return raw && (await hasSignedBody(header, raw)) ? readContent(raw) : undefined
}
export type Original = NonNullable<Awaited<ReturnType<typeof openOriginal>>>

/** Mail services write accents in other ways, which take a lot of space. */
const plain = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, 40)
/** The subject of a delivery is only for people. What decides is who sends it and what they answer. */
export const deliverySubject = (words: string, name: string, part = '') =>
  `${plain(words)}: ${[plain(name) || 'Postpaid', plain(part)].filter(Boolean).join(', ')}`

/** Half of a fingerprint already names only one thing, and it fits in a subject. */
const shortOf = (fingerprint: string) => fingerprint.slice(0, 32)
export const subjectWith = (words: string, name: string, token: string) => `${plain(words)}: ${plain(name) || 'Postpaid'} (${token})`
/** The code in a subject, or undefined. */
export const tokenIn = (subject: string) => decodeWords(subject).match(/\(([0-9a-f]{32})\)$/)?.[1]
/** In the subject of the email that asks for the news of some payments, or that stops them. Only whoever has their link knows it. */
export const newsToken = async (book: string, wanted = true) =>
  shortOf(toHex(await hashOf(encode(`postpaid ${wanted ? 'news' : 'no news'} ${book}`))))

/** Whether a transaction of Stellar has this fingerprint. Undefined if nobody answers. */
export async function isRecorded({ transaction, fingerprint }: Notice): Promise<boolean | undefined> {
  try {
    const answer = await fetch(`https://horizon-testnet.stellar.org/transactions/${transaction}`, {
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000),
    })
    if (answer.status === 404) return false
    const { successful, memo_type, memo } = await answer.json()
    return (
      successful === true && memo_type === 'hash' && toHex(Uint8Array.from(atob(memo), char => char.charCodeAt(0)).buffer) === fingerprint
    )
  } catch {
    return undefined
  }
}
