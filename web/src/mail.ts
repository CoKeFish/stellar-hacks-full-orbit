import { poseidon1 } from 'poseidon-lite/poseidon1'
import { poseidon9 } from 'poseidon-lite/poseidon9'
import exampleRecords from '../../circuits/fixtures/dns.json'
import { domainOf, hashInput, publishedModuli, readEmail as read, signEmail, type Lookup } from '../../circuits/lib/email.ts'

export { circuitInput, decodeWords, domainOf, EmailError, MAX_ADDRESS, MAX_SUBJECT, type SignedEmail } from '../../circuits/lib/email.ts'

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

// The .example domains are reserved, so they can never belong to a real sender.
// Their keys come from this repository or from the simulated email itself.
export const isSimulated = (keyName: string) => domainOf(keyName)?.endsWith('.example') === true
const DEMO_HEADER = 'X-Simulated-Sender-Key'
const lookup = (raw?: Uint8Array): Lookup => async name => {
  if (!isSimulated(name)) return dns(name)
  const known = (exampleRecords as Record<string, string>)[name]
  if (known) return [known]
  const head = raw ? new TextDecoder('latin1').decode(raw.subarray(0, 20_000)) : ''
  return [...head.matchAll(new RegExp(`^${DEMO_HEADER}: (.+?)\r?$`, 'gm'))].map(match => `p=${match[1]}`)
}

export const readEmail = (raw: Uint8Array) => read(raw, lookup(raw))

/** Does the sender publish the key that a payment names? */
export async function publishesKey(keyName: string, hash: bigint) {
  if (!domainOf(keyName)) return false
  return (await publishedModuli(keyName, lookup())).some(modulus => keyHash(modulus) === hash)
}

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const DEMO = { keyName: 'demo._domainkey.studio.example', from: 'Dana Reyes <dana@studio.example>', store: 'we-regret:simulated-sender' }
export const SIMULATED_SUBJECT = 'Approved: milestone 2'

/** Can this browser write emails as the sender of a payment? */
export const canSimulate = (keyName: string) => keyName === DEMO.keyName && localStorage.getItem(DEMO.store) !== null

/**
 * Writes and signs an email as a made-up sender, with a key kept in this browser.
 * @param after a moment in seconds, in case this clock runs behind the network
 */
export async function simulateEmail(subject: string, after = 0n) {
  let saved: { key: JsonWebKey, published: string } | null = JSON.parse(localStorage.getItem(DEMO.store) ?? 'null')
  if (!saved) {
    const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])
    const published = String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)))
    saved = { key: await crypto.subtle.exportKey('jwk', pair.privateKey), published: btoa(published) }
    localStorage.setItem(DEMO.store, JSON.stringify(saved))
  }
  const eml = await signEmail({
    from: DEMO.from, to: 'you@mail.example', subject,
    date: new Date(Math.max(Date.now(), Number(after) * 1000)).toUTCString().replace('GMT', '+0000'), keyName: DEMO.keyName,
    key: await crypto.subtle.importKey('jwk', saved.key, RSA, false, ['sign']),
    body: 'This is a simulated email. Nobody sent it.', extra: [`${DEMO_HEADER}: ${saved.published}`],
  })
  return Uint8Array.from(eml, char => char.charCodeAt(0))
}
