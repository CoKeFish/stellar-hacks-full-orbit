import { poseidon1 } from 'poseidon-lite/poseidon1'
import { poseidon9 } from 'poseidon-lite/poseidon9'
import exampleRecords from '../../circuits/fixtures/dns.json' with { type: 'json' }
import { domainOf, hashInput, publishedModuli, readEmail as read, signEmail, type Lookup } from '../../circuits/lib/email.ts'
import { NoAnswer } from './words.ts'

export {
  bodyStart,
  circuitInput,
  decodeWords,
  domainOf,
  hasSignedBody,
  MAX_ADDRESS,
  MAX_SUBJECT,
  readSigned,
  WALLET_SUBJECT,
  walletIn,
  type SignedEmail,
} from '../../circuits/lib/email.ts'

export const keyHash = (modulus: bigint) => poseidon9(hashInput(modulus))
/** Identifies an email without revealing it. The contract accepts each once. */
export const nullifierOf = (signature: bigint) => poseidon1([poseidon9(hashInput(signature))])

/** True when the signer is the sender's own domain and not a delivery service. */
export function signsForItself(sender: string, keyName: string) {
  const host = sender.split('@').pop()!.toLowerCase()
  const domain = domainOf(keyName)
  return domain !== undefined && (host === domain || host.endsWith('.' + domain))
}

// Only the sender's domain name is asked, never anything about the email.
const RESOLVERS = ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query']
async function dns(name: string, type: 'TXT' | 'MX' = 'TXT') {
  for (const resolver of RESOLVERS) {
    try {
      const response = await fetch(`${resolver}?type=${type}&name=${encodeURIComponent(name)}`, {
        headers: { accept: 'application/dns-json' },
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) continue
      const { Answer = [] }: { Answer?: { type: number; data: string }[] } = await response.json()
      return Answer.filter(answer => answer.type === (type === 'TXT' ? 16 : 15)).map(answer =>
        (answer.data.match(/"((?:[^"\\]|\\.)*)"/g)?.map(part => part.slice(1, -1)) ?? [answer.data]).join(''),
      )
    } catch {
      /* try the next one */
    }
  }
  throw new NoAnswer('Could not look up the sender. Check your connection and try again.')
}

// The .example domains are reserved, so they can never belong to a real person.
// Their keys come from this repository or from the simulated email itself.
export const isSimulated = (keyName: string) => domainOf(keyName)?.endsWith('.example') === true
const DEMO_HEADER = 'X-Simulated-Sender-Key'
const lookup =
  (raw?: Uint8Array): Lookup =>
  async name => {
    if (!isSimulated(name)) return dns(name)
    const known = (exampleRecords as Record<string, string>)[name]
    if (known) return [known]
    if (!raw) return name === DEMO.keyName ? [`p=${(await demoKey()).published}`] : []
    const head = new TextDecoder('latin1').decode(raw.subarray(0, 20_000))
    return [...head.matchAll(new RegExp(`^${DEMO_HEADER}: (.+?)\r?$`, 'gm'))].map(match => `p=${match[1]}`)
  }

export const readEmail = (raw: Uint8Array) => read(raw, lookup(raw))

/** A DKIM key and where it is published. */
export type Key = { name: string; hash: bigint }

/** The circuit only takes keys of 2048 bits. */
const isUsable = (modulus: bigint) => modulus.toString(2).length === 2048

/** The keys that are published today under some names. */
export async function publishedKeys(names: string[]): Promise<Key[]> {
  const keys = await Promise.all(
    names
      .filter(domainOf)
      .map(async name => (await publishedModuli(name, lookup())).filter(isUsable).map(modulus => ({ name, hash: keyHash(modulus) }))),
  )
  return keys.flat()
}

// DNS does not list the keys of a domain, so these are the names that the
// services where people have their mailbox give them. The ones of programs that
// send advertising are left out: with them, that program could approve a payment
// and the person could not. The domain of the address has to publish the key itself.
const SERVICES: [domains: RegExp, selectors: string[]][] = [
  [/^(gmail|googlemail)\.com$/, ['20260707', '20251104']],
  [/^(icloud|me|mac)\.com$/, ['1a1hai']],
  [/^(yahoo|ymail)\./, ['s2048']],
  [/^aol\.com$/, ['a2048']],
]
/** Google, Microsoft, Proton, Fastmail and Zoho, for the domains of others. */
const HOSTED = [
  ['google'],
  ['selector1', 'selector2'],
  ['protonmail', 'protonmail2', 'protonmail3'],
  ['fm1', 'fm2', 'fm3'],
  ['zoho', 'zmail'],
]
/** The ones of someone with a mail server of their own. */
const OWN = [['default'], ['dkim']]
/** As many as the contract accepts. */
const MAX_KEYS = 8

/** The keys that can sign for an email address, found from the address alone. */
export async function keysOf(email: string) {
  const host = email.split('@').pop()!.toLowerCase()
  if (host.endsWith('.example'))
    return publishedKeys([...Object.keys(exampleRecords), DEMO.keyName].filter(name => domainOf(name) === host))
  const known = knownFor(host)
  const keys = known ? await keysUnder(host, [known]) : ((await keysUnder(host, HOSTED)) ?? (await keysUnder(host, OWN)))
  return (keys ?? []).slice(0, MAX_KEYS)
}
const knownFor = (host: string) => SERVICES.find(([domains]) => domains.test(host))?.[1]

/**
 * Why `keysOf` found nothing: the domain only has keys that are too short, it
 * says nowhere that it takes email, or only an email can tell which key signs.
 */
export async function whyNoKeys(email: string): Promise<'short' | 'no mail' | 'unknown'> {
  const host = email.split('@').pop()!.toLowerCase()
  const known = knownFor(host)
  const [published, mail] = await Promise.all([moduliUnder(host, known ? [known] : [...HOSTED, ...OWN]), dns(host, 'MX')])
  if (published.length) return published.flat().some(({ modulus }) => isUsable(modulus)) ? 'unknown' : 'short'
  // A single dot says that the domain takes no email (RFC 7505).
  return mail.some(server => !/^\d+ \.$/.test(server)) ? 'unknown' : 'no mail'
}
/** What a domain publishes for some services: the keys of each one that has any. */
async function moduliUnder(host: string, services: string[][]) {
  const found = await Promise.all(
    services.map(async selectors =>
      (
        await Promise.all(
          selectors.map(async selector => {
            const name = `${selector}._domainkey.${host}`
            return (await publishedModuli(name, dns)).map(modulus => ({ name, modulus }))
          }),
        )
      ).flat(),
    ),
  )
  return found.filter(keys => keys.length)
}
/**
 * The keys that a domain publishes for some services, or undefined if it has
 * nothing from them. None at all if one of those services only has keys that the
 * circuit cannot use: this person may write from there, and only one of their
 * emails can tell.
 */
async function keysUnder(host: string, services: string[][]) {
  const theirs = await moduliUnder(host, services)
  if (!theirs.length) return undefined
  const usable = theirs.map(keys => keys.filter(({ modulus }) => isUsable(modulus)))
  return usable.every(keys => keys.length) ? usable.flat().map(({ name, modulus }) => ({ name, hash: keyHash(modulus) })) : []
}

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const DEMO = { keyName: 'demo._domainkey.studio.example', store: 'postpaid:simulated-sender' }
export const SIMULATED = { approver: 'Dana Reyes <dana@studio.example>', receiver: 'Ana Ruiz <ana@studio.example>' }

/** Can this browser write emails as this person? */
export const canSimulate = (keys: string[] = []) => keys.includes(DEMO.keyName) && localStorage.getItem(DEMO.store) !== null

/** The key of the made-up senders, kept in this browser. Made once, even if two of them need it at the same time. */
let demo: Promise<{ key: JsonWebKey; published: string }> | undefined
const demoKey = () =>
  (demo ??= (async () => {
    const saved = localStorage.getItem(DEMO.store)
    if (saved) return JSON.parse(saved)
    const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
      'sign',
      'verify',
    ])
    const published = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))))
    const made = { key: await crypto.subtle.exportKey('jwk', pair.privateKey), published }
    localStorage.setItem(DEMO.store, JSON.stringify(made))
    return made
  })())

type Letter = { text: string; files?: { name: string; bytes: Uint8Array }[] }
/** A body as any mail app writes it. */
function withFiles(text: string, files: NonNullable<Letter['files']>) {
  if (!files.length) return { body: text }
  const between = `part-${crypto.randomUUID()}`
  const parts = files.map(({ name, bytes }) => [
    'Content-Type: application/octet-stream',
    `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Content-Transfer-Encoding: base64',
    '',
    btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/.{76}/g, '$&\n'),
  ])
  return {
    type: `multipart/mixed; boundary="${between}"`,
    body:
      [['Content-Type: text/plain; charset=utf-8', '', text], ...parts].map(part => `--${between}\n${part.join('\n')}\n`).join('') +
      `--${between}--`,
  }
}

/**
 * Writes and signs an email as a made-up sender.
 * @param after a moment in seconds, in case this clock runs behind the network
 */
export async function simulateEmail(
  subject: string,
  after = 0n,
  from = SIMULATED.approver,
  { text, files = [] }: Letter = { text: 'This is a simulated email. Nobody sent it.' },
) {
  const { key, published } = await demoKey()
  const eml = await signEmail({
    from,
    to: 'you@mail.example',
    subject,
    date: new Date(Math.max(Date.now(), Number(after) * 1000)).toUTCString().replace('GMT', '+0000'),
    keyName: DEMO.keyName,
    key: await crypto.subtle.importKey('jwk', key, RSA, false, ['sign']),
    ...withFiles(text, files),
    extra: [`${DEMO_HEADER}: ${published}`],
  })
  return Uint8Array.from(eml, char => char.charCodeAt(0))
}
