// Reads a signed email and prepares it for the circuit. Shared by the web app
// and the scripts: it runs in the browser and in Node, and has no dependencies.
//
// Strings here hold one byte per character (latin1), as mail headers do.

// The sizes of the main component in subject_proof.circom.
const MAX_HEADER = 1024
export const MAX_SUBJECT = 124
const MAX_FROM = 186
export const MAX_ADDRESS = 93
const MAX_DATE = 62
const LIMB_BITS = 121n
const LIMBS = 17

/** The subject with which a receiver names their wallet, as the contract has it. */
export const WALLET_SUBJECT = 'Send my Postpaid money to '
export const walletIn = (subject: string) => subject.startsWith(WALLET_SUBJECT) ? subject.slice(WALLET_SUBJECT.length) : undefined

/** The subject that approves a milestone of a Trustless Work escrow, as the contract has it. They count from zero. */
export const approvalSubject = (escrow: string, milestone: number) => `Approve milestone ${milestone + 1} of ${escrow}`
export function approvalIn(subject: string) {
  const [, number, escrow] = subject.match(/^Approve milestone ([1-9]\d?) of (C[A-Z2-7]{55})$/) ?? []
  return escrow ? { escrow, milestone: Number(number) - 1 } : undefined
}
/** These say in the open what they do, because a contract reads them. The others only leave a fingerprint. */
export const isShown = (subject: string) => walletIn(subject) !== undefined || approvalIn(subject) !== undefined

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }

/** Returns the TXT records published under a DNS name. */
export type Lookup = (name: string) => Promise<string[]>

export type SignedEmail = {
  /** Address in the From header, exactly as signed. */
  sender: string
  senderName: string
  recipient: string
  /** Exactly as signed. Use `decodeWords` to show it. */
  subject: string
  /** The Date header, exactly as signed, and the moment it names in seconds. */
  date: string
  sentAt: number
  /** Where the sender publishes its key: `<selector>._domainkey.<domain>`. */
  keyName: string
  modulus: bigint
  signature: bigint
  /** The canonical headers that the signature covers. */
  header: string
  /** Why the circuit cannot prove it, although its signature is good. */
  unprovable?: string
}

/** The message is written for the person holding the email. */
export class EmailError extends Error {}

const toBytes = (text: string) => Uint8Array.from(text, char => char.charCodeAt(0))
const toText = (bytes: Uint8Array) => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return text
}
const toBigInt = (bytes: Uint8Array) => bytes.reduce((all, byte) => all * 256n + BigInt(byte), 0n)
const toBase64 = (bytes: ArrayBuffer) => btoa(toText(new Uint8Array(bytes)))
const fromBase64 = (text: string) => toBytes(atob(text.replace(/\s/g, '')))

// "relaxed" header canonicalization, RFC 6376 section 3.4.2.
const relaxed = (field: string) => {
  const colon = field.indexOf(':')
  const value = field.slice(colon + 1).replace(/\r\n/g, '').replace(/[ \t]+/g, ' ').trim()
  return `${field.slice(0, colon).trim().toLowerCase()}:${value}`
}
const nameOf = (field: string) => field.slice(0, field.indexOf(':')).trim().toLowerCase()

function headerFields(raw: Uint8Array) {
  const text = toText(raw).replace(/\r?\n/g, '\r\n').replace(/^From .*\r\n/, '')
  const end = text.indexOf('\r\n\r\n')
  if (end < 0) throw new EmailError('This file has no email headers. Download the original message as an .eml file.')
  return text.slice(0, end).split(/\r\n(?![ \t])/).filter(field => field.includes(':'))
}

function tagsOf(signatureField: string) {
  const tags: Record<string, string> = {}
  for (const part of relaxed(signatureField).slice('dkim-signature:'.length).split(';')) {
    const equals = part.indexOf('=')
    if (equals > 0) tags[part.slice(0, equals).trim()] = part.slice(equals + 1).replace(/\s/g, '')
  }
  return tags
}

/** The exact text that a DKIM signature covers. */
function signedHeader(fields: string[], signatureField: string, names: string[]) {
  const left = [...fields]
  let header = ''
  for (const name of names) {
    // Repeated headers are signed from the last one up.
    const index = left.findLastIndex(field => nameOf(field) === name)
    if (index >= 0) header += relaxed(left.splice(index, 1)[0]) + '\r\n'
  }
  return header + relaxed(signatureField.replace(/([:;]\s*b\s*=)[^;]*/, '$1'))
}

/** Locates a header value inside the signed text, as the circuit does. */
function locate(header: string, name: string) {
  const index = ('\r\n' + header).indexOf(`\r\n${name}:`)
  if (index < 0) return undefined
  const start = index + name.length + 1
  const end = header.indexOf('\r\n', start)
  return { index, value: header.slice(start, end < 0 ? undefined : end) }
}

/** Splits `Name <address>` or a bare address. */
function splitFrom(value: string) {
  const angled = value.endsWith('>')
  const start = angled ? value.lastIndexOf('<') + 1 : 0
  const address = value.slice(start, angled ? -1 : undefined)
  if (!/^[^<>\s]+@[^<>\s]+$/.test(address)) throw new EmailError('The sender address in this email has a format we cannot read.')
  return { angled, start, address, name: angled ? value.slice(0, start - 1).trim().replace(/^"(.*)"$/, '$1') : '' }
}

const HOST = '(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z][a-z0-9-]*[a-z0-9]'
const KEY_NAME = new RegExp(`^([a-z0-9_-]+(?:\\.[a-z0-9_-]+)*)\\._domainkey\\.(${HOST})$`, 'i')

/**
 * Who controls a key name, or undefined if it is not a plain one. The part after
 * the last `_domainkey` decides: a.com does not control
 * `x._domainkey.a.com._domainkey.b.com`, b.com does.
 */
export function domainOf(keyName: string) {
  const [, selector, domain] = keyName.match(KEY_NAME) ?? []
  return selector && !/(^|\.)_domainkey(\.|$)/i.test(selector) ? domain.toLowerCase() : undefined
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Reads a Date header as the contract does (date.rs), in seconds. */
export function parseDate(text: string) {
  const match = text.match(/^(?:.{3}, )?(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}) (\d\d):(\d\d)(?::(\d\d))? (?:GMT|UTC?|([+-])(\d\d)(\d\d))(?: \(.*\))?$/)
  if (!match || text.length > MAX_DATE) return undefined
  const [day, year, hour, minute, second, hours, minutes] = [1, 3, 4, 5, 6, 8, 9].map(i => Number(match[i] ?? 0))
  const month = MONTHS.indexOf(match[2])
  const start = Date.UTC(year, month, day) / 1000
  if (month < 0 || year < 1970 || new Date(start * 1000).getUTCDate() !== day || hour > 23 || minute > 59 || second > 60
    || hours > 14 || minutes > 59) return undefined
  const offset = (hours * 3600 + minutes * 60) * (match[7] === '-' ? -1 : 1)
  const seconds = start + hour * 3600 + minute * 60 + second - offset
  return seconds < 0 ? undefined : seconds
}

async function publishedKeys(keyName: string, lookup: Lookup) {
  const keys = []
  for (const record of await lookup(keyName)) {
    const key = record.match(/(?:^|;)\s*p\s*=([^;]+)/)?.[1]
    if (!key?.trim()) continue
    try {
      keys.push(await crypto.subtle.importKey('spki', fromBase64(key), RSA, true, ['verify']))
    } catch { /* another kind of key */ }
  }
  return keys
}

async function modulusOf(key: CryptoKey) {
  const { n } = await crypto.subtle.exportKey('jwk', key)
  return toBigInt(fromBase64(n!.replace(/-/g, '+').replace(/_/g, '/')))
}

/** The RSA moduli that a sender publishes under a key name. */
export const publishedModuli = async (keyName: string, lookup: Lookup) =>
  Promise.all((await publishedKeys(keyName, lookup)).map(modulusOf))

/**
 * Reads an email and checks its signature against the sender's published key.
 * Throws an EmailError when it cannot be used, with the reason.
 */
export async function readEmail(raw: Uint8Array, lookup: Lookup): Promise<SignedEmail> {
  const fields = headerFields(raw)
  const signatures = fields.filter(field => nameOf(field) === 'dkim-signature').map(field => ({ field, tags: tagsOf(field) }))
  if (!signatures.length) {
    throw new EmailError('This email is not signed. Forwarded, sent or copied messages lose the signature: download the one that was received.')
  }

  // Prefer the sender's own domain over a delivery service that also signed.
  const from = fields.findLast(field => nameOf(field) === 'from') ?? ''
  const own = (domain: string) => new RegExp(`[@.]${domain.replace(/[^\w-]/g, '\\$&')}>?$`, 'i').test(relaxed(from))
  signatures.sort((a, b) => Number(own(b.tags.d ?? '')) - Number(own(a.tags.d ?? '')))

  let problem = new EmailError('This email uses a kind of signature that is not supported yet.')
  for (const { field, tags } of signatures) {
    if (tags.a !== 'rsa-sha256' || !tags.c?.startsWith('relaxed') || !tags.d || !tags.s || !tags.h || !tags.b) continue
    const keyName = `${tags.s}._domainkey.${tags.d}`
    if (domainOf(keyName) !== tags.d.toLowerCase()) {
      problem = new EmailError('This email names its signer in a way that is not valid. Do not trust it.')
      continue
    }
    const names = tags.h.toLowerCase().split(':')
    const header = signedHeader(fields.filter(other => other !== field), field, names)
    const signature = fromBase64(tags.b)

    const keys = await publishedKeys(keyName, lookup)
    if (!keys.length) {
      problem = new EmailError(`${tags.d} no longer publishes the key that signed this email. Try a more recent one.`)
      continue
    }
    for (const key of keys) {
      if (!(await crypto.subtle.verify(RSA, key, signature, toBytes(header)))) {
        problem = new EmailError(`The signature of ${tags.d} does not match. The email was changed after it was sent.`)
        continue
      }
      const modulus = await modulusOf(key)
      if (modulus.toString(2).length !== 2048) {
        problem = new EmailError(`${tags.d} signs with a key size that is not supported yet.`)
        continue
      }
      const subject = locate(header, 'subject')
      const sender = locate(header, 'from')
      if (!subject || !sender) {
        problem = new EmailError(`${tags.d} does not sign the subject of its emails, so it cannot be proved.`)
        continue
      }
      const { address, name } = splitFrom(sender.value)
      // SHA-256 padding takes at least nine bytes.
      const unprovable = header.length + 9 > MAX_HEADER || sender.value.length > MAX_FROM || address.length > MAX_ADDRESS ? 'The signed headers of this email are too long to prove.'
        : !subject.value || subject.value.length > MAX_SUBJECT ? `The subject must have between 1 and ${MAX_SUBJECT} characters.` : undefined
      const date = locate(header, 'date')
      const sentAt = date && parseDate(date.value)
      if (!date || sentAt === undefined) {
        problem = new EmailError(`${tags.d} does not sign a date that we can read, so it cannot be proved when this email was sent.`)
        continue
      }
      const to = fields.find(other => nameOf(other) === 'to')
      return {
        sender: address, senderName: name, recipient: to ? relaxed(to).slice(3) : '', subject: subject.value,
        date: date.value, sentAt, keyName, modulus, signature: toBigInt(signature), header, unprovable,
      }
    }
  }
  throw problem
}

/**
 * Checks again an email of which only the signed headers were kept, with the
 * key that signed it. Undefined if the signature is not of those headers.
 */
export async function readSigned({ header, signature, modulus }: Pick<SignedEmail, 'header' | 'signature' | 'modulus'>) {
  const base64Url = (value: bigint) => toBase64(toBytes((value.toString(16).padStart(512, '0').match(/../g) ?? [])
    .map(pair => String.fromCharCode(parseInt(pair, 16))).join('')).buffer).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: base64Url(modulus), e: 'AQAB' }, RSA, false, ['verify'])
  const bytes = fromBase64(base64Url(signature).replace(/-/g, '+').replace(/_/g, '/'))
  if (!(await crypto.subtle.verify(RSA, key, bytes, toBytes(header)))) return undefined
  const [sender, subject, date] = ['from', 'subject', 'date'].map(name => locate(header, name)?.value)
  const sentAt = date && parseDate(date)
  return sender && subject && sentAt ? { sender: splitFrom(sender).address, subject, sentAt } : undefined
}

/** The body as a signature covers it, RFC 6376 sections 3.4.3 and 3.4.4. */
function canonicalBody(body: Uint8Array, isRelaxed: boolean) {
  const all = new Uint8Array(body.length + body.reduce((lines, byte) => lines + Number(byte === 10), 0) + 2)
  let size = 0
  /** After the last line that has something: the empty ones at the end do not count. */
  let end = 0
  for (let start = 0, next; start < body.length; start = next) {
    const feed = body.indexOf(10, start)
    next = feed < 0 ? body.length : feed + 1
    const line = body.subarray(start, feed < 0 ? next : feed > start && body[feed - 1] === 13 ? feed - 1 : feed)
    const before = size
    if (isRelaxed) {
      let space = false
      for (const byte of line) {
        if (byte === 32 || byte === 9) { space = true; continue }
        if (space) all[size++] = 32
        space = false
        all[size++] = byte
      }
    } else {
      all.set(line, size)
      size += line.length
    }
    const isEmpty = size === before
    all[size++] = 13
    all[size++] = 10
    if (!isEmpty) end = size
  }
  return end || isRelaxed ? all.subarray(0, end) : toBytes('\r\n')
}

/**
 * Whether a whole email has the body that its signed headers promise. They
 * have its hash, so whoever signed them also signed the text and the files.
 * @param header the signed headers, already checked
 */
export async function hasSignedBody(header: string, raw: Uint8Array) {
  const last = header.slice(header.lastIndexOf('\r\n') + 2)
  const tags = last.startsWith('dkim-signature:') ? tagsOf(last) : {}
  // With `l`, anyone could add something at the end.
  if (!tags.bh || 'l' in tags) return false
  const start = bodyStart(raw)
  return start !== undefined && tags.bh === toBase64(await crypto.subtle.digest('SHA-256', canonicalBody(raw.subarray(start), /\/relaxed$/.test(tags.c ?? '')) as BufferSource))
}
/** Where the body of an email starts, after the first empty line. */
export function bodyStart(raw: Uint8Array) {
  for (let feed = raw.indexOf(10); feed >= 0; feed = raw.indexOf(10, feed + 1)) {
    if (raw[feed + 1] === 10) return feed + 2
    if (raw[feed + 1] === 13 && raw[feed + 2] === 10) return feed + 3
  }
  return undefined
}

/** Decodes accents and symbols (RFC 2047) for display. */
export function decodeWords(text: string) {
  const decode = (bytes: Uint8Array, charset = 'utf-8') => {
    try { return new TextDecoder(charset).decode(bytes) } catch { return toText(bytes) }
  }
  if (!text.includes('=?')) return decode(toBytes(text))
  return text.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (_, charset, kind, data) =>
    decode(kind.toLowerCase() === 'b' ? fromBase64(data)
      : toBytes(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16)))), charset))
}

/** The number, split as the circuit expects it. */
const limbs = (value: bigint) =>
  Array.from({ length: LIMBS }, (_, i) => (value >> (LIMB_BITS * BigInt(i))) & ((1n << LIMB_BITS) - 1n))

/**
 * Poseidon of these nine numbers identifies a key or a signature. The circuit
 * publishes it for the key, and hashes it once more for the signature.
 */
export function hashInput(value: bigint) {
  const parts = limbs(value)
  return Array.from({ length: 9 }, (_, i) => parts[2 * i] + ((parts[2 * i + 1] ?? 0n) << LIMB_BITS))
}

/** Same packing as the circuit's `PackBytes`: 31 bytes per number, little endian. */
export const packText = (text: string, chunks: number) => Array.from({ length: chunks }, (_, i) =>
  [...toBytes(text.slice(31 * i, 31 * (i + 1)))].reduceRight((all, byte) => all * 256n + BigInt(byte), 0n))
/** What the circuit hashes to hide a signer and a subject. The secret code makes them impossible to guess. */
export const signerInput = (address: string, keyHash: bigint, code: bigint) => [...packText(address.toLowerCase(), 3), keyHash, code]
export const subjectInput = (subject: string, code: bigint) => [...packText(subject, 4), code]

/**
 * @param claimant the signal that binds the proof to an address
 * @param code the secret of the escrow
 */
export function circuitInput(email: SignedEmail, claimant: bigint, code: bigint) {
  if (email.unprovable) throw new EmailError(email.unprovable)
  const message = toBytes(email.header)
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64
  const padded = new Uint8Array(MAX_HEADER)
  padded.set(message)
  padded[message.length] = 0x80
  new DataView(padded.buffer).setUint32(paddedLength - 4, message.length * 8)

  const subject = locate(email.header, 'subject')!
  const from = locate(email.header, 'from')!
  const date = locate(email.header, 'date')!
  const { start, angled } = splitFrom(from.value)
  const decimal = (value: bigint | number) => value.toString()
  return {
    emailHeader: Array.from(padded, decimal),
    emailHeaderLength: decimal(paddedLength),
    pubkey: limbs(email.modulus).map(decimal),
    signature: limbs(email.signature).map(decimal),
    subjectIndex: decimal(subject.index),
    subjectLength: decimal(subject.value.length),
    fromIndex: decimal(from.index),
    fromLength: decimal(from.value.length),
    addressStart: decimal(start),
    addressLength: decimal(email.sender.length),
    addressAngled: decimal(Number(angled)),
    dateIndex: decimal(date.index),
    dateLength: decimal(date.value.length),
    code: decimal(code),
    claimant: decimal(claimant),
    reveal: decimal(Number(isShown(email.subject))),
  }
}

/** Signs a new email, with one character for each byte. Only for simulated senders in demos and tests. */
export async function signEmail(mail: {
  from: string, to: string, subject: string, body: string, keyName: string, key: CryptoKey, date?: string, extra?: string[],
  /** The Content-Type, if the body is not only text. */
  type?: string,
}) {
  const [selector, domain] = mail.keyName.split('._domainkey.')
  const body = new TextEncoder().encode(mail.body.replace(/\r?\n/g, '\r\n').replace(/(\r\n)*$/, '\r\n'))
  const fields = [
    `From: ${mail.from}`, `To: ${mail.to}`, `Subject: ${mail.subject}`, `Date: ${mail.date ?? new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`, 'MIME-Version: 1.0', `Content-Type: ${mail.type ?? 'text/plain; charset=utf-8'}`, ...(mail.extra ?? []),
  ]
  const names = ['from', 'to', 'subject', 'date', 'message-id']
  const bodyHash = toBase64(await crypto.subtle.digest('SHA-256', body))
  const unsigned = `DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/simple; d=${domain}; s=${selector};\r\n h=${names.join(':')};\r\n bh=${bodyHash};\r\n b=`
  const signature = await crypto.subtle.sign(RSA.name, mail.key, toBytes(signedHeader(fields, unsigned, names)))
  return [unsigned + toBase64(signature), ...fields].join('\r\n') + '\r\n\r\n' + toText(body)
}
