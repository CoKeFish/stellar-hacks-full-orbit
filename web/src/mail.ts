import { poseidon1 } from 'poseidon-lite/poseidon1'
import { poseidon9 } from 'poseidon-lite/poseidon9'
import exampleRecords from '../../circuits/fixtures/dns.json' with { type: 'json' }
import { domainOf, hashInput, publishedModuli, readEmail as read, signEmail, type Lookup } from '../../circuits/lib/email.ts'

export { bodyStart, circuitInput, decodeWords, domainOf, hasSignedBody, MAX_ADDRESS, MAX_SUBJECT, readSigned, WALLET_SUBJECT, walletIn, type SignedEmail } from '../../circuits/lib/email.ts'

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
async function dns(name: string) {
  for (const resolver of RESOLVERS) {
    try {
      const response = await fetch(`${resolver}?type=TXT&name=${encodeURIComponent(name)}`,
        { headers: { accept: 'application/dns-json' }, referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) })
      if (!response.ok) continue
      const { Answer = [] }: { Answer?: { type: number, data: string }[] } = await response.json()
      return Answer.filter(answer => answer.type === 16)
        .map(answer => (answer.data.match(/"((?:[^"\\]|\\.)*)"/g)?.map(part => part.slice(1, -1)) ?? [answer.data]).join(''))
    } catch { /* try the next one */ }
  }
  throw new Error('Could not look up the sender. Check your connection and try again.')
}

// The .example domains are reserved, so they can never belong to a real person.
// Their keys come from this repository or from the simulated email itself.
export const isSimulated = (keyName: string) => domainOf(keyName)?.endsWith('.example') === true
const DEMO_HEADER = 'X-Simulated-Sender-Key'
const lookup = (raw?: Uint8Array): Lookup => async name => {
  if (!isSimulated(name)) return dns(name)
  const known = (exampleRecords as Record<string, string>)[name]
  if (known) return [known]
  if (!raw) return name === DEMO.keyName ? [`p=${(await demoKey()).published}`] : []
  const head = new TextDecoder('latin1').decode(raw.subarray(0, 20_000))
  return [...head.matchAll(new RegExp(`^${DEMO_HEADER}: (.+?)\r?$`, 'gm'))].map(match => `p=${match[1]}`)
}

export const readEmail = (raw: Uint8Array) => read(raw, lookup(raw))

/** A DKIM key and where it is published. */
export type Key = { name: string, hash: bigint }

/** The keys that are published today under some names. */
export async function publishedKeys(names: string[]): Promise<Key[]> {
  const keys = await Promise.all(names.filter(domainOf).map(async name =>
    (await publishedModuli(name, lookup())).filter(modulus => modulus.toString(2).length === 2048).map(modulus => ({ name, hash: keyHash(modulus) }))))
  return keys.flat()
}

// DNS does not list the keys of a domain, so these are the names that mail
// services give them. The domain of the address has to publish the key itself.
const SERVICES: [domains: RegExp, selectors: string[]][] = [
  [/^(gmail|googlemail)\.com$/, ['20260707', '20251104']],
  [/^(icloud|me|mac)\.com$/, ['1a1hai']],
  [/^(yahoo|ymail)\./, ['s2048']],
  [/^aol\.com$/, ['a2048']],
]
const COMMON = ['google', 'selector1', 'selector2', 'protonmail', 'protonmail2', 'protonmail3', 'fm1', 'fm2', 'fm3', 'zoho', 'zmail', 'default', 'dkim', 'mail', 's1', 's2', 'k1', 'k2', 'k3']
/** As many as the contract accepts. */
const MAX_KEYS = 8

/** The keys that can sign for an email address, found from the address alone. */
export async function keysOf(email: string) {
  const host = email.split('@').pop()!.toLowerCase()
  const names = host.endsWith('.example') ? [...Object.keys(exampleRecords), DEMO.keyName].filter(name => domainOf(name) === host)
    : (SERVICES.find(([domains]) => domains.test(host))?.[1] ?? COMMON).map(selector => `${selector}._domainkey.${host}`)
  return (await publishedKeys(names)).slice(0, MAX_KEYS)
}

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const DEMO = { keyName: 'demo._domainkey.studio.example', store: 'postpaid:simulated-sender' }
export const SIMULATED = { approver: 'Dana Reyes <dana@studio.example>', receiver: 'Ana Ruiz <ana@studio.example>' }

/** Can this browser write emails as this person? */
export const canSimulate = (keys: string[] = []) => keys.includes(DEMO.keyName) && localStorage.getItem(DEMO.store) !== null

/** The key of the made-up senders, kept in this browser. Made once, even if two of them need it at the same time. */
let demo: Promise<{ key: JsonWebKey, published: string }> | undefined
const demoKey = () => (demo ??= (async () => {
  const saved = localStorage.getItem(DEMO.store)
  if (saved) return JSON.parse(saved)
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])
  const published = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))))
  const made = { key: await crypto.subtle.exportKey('jwk', pair.privateKey), published }
  localStorage.setItem(DEMO.store, JSON.stringify(made))
  return made
})())

type Letter = { text: string, files?: { name: string, bytes: Uint8Array }[] }
/** A body as any mail app writes it. */
function withFiles(text: string, files: NonNullable<Letter['files']>) {
  if (!files.length) return { body: text }
  const between = `part-${crypto.randomUUID()}`
  const parts = files.map(({ name, bytes }) => [
    'Content-Type: application/octet-stream', `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Content-Transfer-Encoding: base64', '',
    btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/.{76}/g, '$&\n'),
  ])
  return { type: `multipart/mixed; boundary="${between}"`, body: [['Content-Type: text/plain; charset=utf-8', '', text], ...parts].map(part => `--${between}\n${part.join('\n')}\n`).join('') + `--${between}--` }
}

/**
 * Writes and signs an email as a made-up sender.
 * @param after a moment in seconds, in case this clock runs behind the network
 */
export async function simulateEmail(subject: string, after = 0n, from = SIMULATED.approver, { text, files = [] }: Letter = { text: 'This is a simulated email. Nobody sent it.' }) {
  const { key, published } = await demoKey()
  const eml = await signEmail({
    from, to: 'you@mail.example', subject,
    date: new Date(Math.max(Date.now(), Number(after) * 1000)).toUTCString().replace('GMT', '+0000'), keyName: DEMO.keyName,
    key: await crypto.subtle.importKey('jwk', key, RSA, false, ['sign']),
    ...withFiles(text, files), extra: [`${DEMO_HEADER}: ${published}`],
  })
  return Uint8Array.from(eml, char => char.charCodeAt(0))
}
