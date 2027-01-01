import { contract } from './claims'
import { merge, remembered, type Remembered } from './dom'
import { SERVER } from './mailbox'

// Signing in is opening the wallet: while a passkey signs, it also gives a
// secret that nobody else can get. With it, this browser encrypts what it
// remembers of each escrow and keeps it in the mailbox of Postpaid, so another
// device with the same passkey finds it. Nobody has to: without an account, or
// on a device that gives no secret, everything stays in this browser.
const STORE = 'postpaid:account'
type Account = { name: string; pass: string; key: string }
const account = () => JSON.parse(localStorage.getItem(STORE) ?? 'null') as Account | null
export const signedIn = () => account() !== null

const encode = (text: string) => new TextEncoder().encode(text)
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const unhex = (text: string) => Uint8Array.from(text.match(/../g)!, pair => parseInt(pair, 16))
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
const unbase64 = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0))

/** What a passkey turns into its secret. Another text would give another secret. */
export const QUESTION = encode('Postpaid: the escrows of a person')

export async function signIn(secret: BufferSource) {
  const source = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const [name, pass, key] = await Promise.all(
    ['name', 'pass', 'key'].map(async use =>
      hex(
        new Uint8Array(
          await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encode(use) }, source, 256),
        ),
      ),
    ),
  )
  localStorage.setItem(STORE, JSON.stringify({ name, pass, key } satisfies Account))
}
export const forgetAccount = () => localStorage.removeItem(STORE)

const keyOf = ({ key }: Account) => crypto.subtle.importKey('raw', unhex(key), 'AES-GCM', false, ['encrypt', 'decrypt'])
/** By contract: the escrows of an old one do not open in the new one. */
type Content = { [contract: string]: Remembered[] }
async function lock(owner: Account, content: Content) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(owner), encode(JSON.stringify(content)))
  return base64(new Uint8Array([...iv, ...new Uint8Array(sealed)]))
}
async function unlock(owner: Account, data: string): Promise<Content> {
  const bytes = unbase64(data)
  return JSON.parse(
    new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await keyOf(owner), bytes.slice(12))),
  )
}

/**
 * Brings what other devices saved, and saves what they do not have.
 * @returns if both sides have the same now
 */
export async function sync(): Promise<boolean> {
  const owner = account()
  if (!owner || !SERVER) return false
  const ask = (init?: RequestInit) =>
    fetch(`${SERVER}/notebooks/${owner.name}`, { ...init, referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) })
  try {
    // Another device can write in between: then this one reads again.
    for (let tries = 0; tries < 3; tries++) {
      const answer = await ask()
      if (!answer.ok && answer.status !== 404) return false
      const { version, data } = answer.ok ? ((await answer.json()) as { version: number; data: string }) : { version: 0, data: '' }
      const saved = data ? await unlock(owner, data) : {}
      merge(saved[contract] ?? [])
      const mine = remembered().filter(({ demo }) => !demo)
      if (JSON.stringify(mine) === JSON.stringify(saved[contract] ?? [])) return true
      const written = await ask({
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ version: version + 1, pass: owner.pass, data: await lock(owner, { ...saved, [contract]: mine }) }),
      })
      if (written.ok) return true
      if (written.status !== 409) return false
    }
  } catch {
    /* It stays here, and goes the next time. */
  }
  return false
}
