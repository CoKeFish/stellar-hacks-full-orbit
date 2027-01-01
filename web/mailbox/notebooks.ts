import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// What someone wants to find on any device: their escrows and the people in
// them. Their browser encrypts it with a key that only their passkey gives, so
// here it is only noise under a name that says nothing.
const FOLDER = join(process.env.DATA_DIR ?? './data', 'notebooks')
mkdirSync(FOLDER, { recursive: true })
const MOST = 5000
/** Nobody has so many accounts, and without this one visitor could take the room of everyone. */
const MOST_A_DAY = 20
const made = new Map<string, number>()
setInterval(() => made.clear(), 86_400_000).unref()
/** Someone with IPv6 has millions of addresses that start the same. */
const networkOf = (visitor: string) => visitor.split(':').slice(0, 4).join(':')
const names = new Set(readdirSync(FOLDER).filter(name => /^[0-9a-f]{64}$/.test(name)))

export type Notebook = { version: number; data: string }
type Stored = Notebook & { lock: string }
const lockOf = (pass: string) => createHash('sha256').update(pass).digest('hex')

async function open(name: string): Promise<Stored | undefined> {
  return names.has(name) ? JSON.parse(await readFile(join(FOLDER, name), 'utf8')) : undefined
}
export async function readNotebook(name: string): Promise<Notebook | undefined> {
  const stored = await open(name)
  return stored && { version: stored.version, data: stored.data }
}

let last: Promise<unknown> = Promise.resolve()
/**
 * Writes the next version. Whoever wrote the first one is the only one who can.
 * @param visitor the address that it comes from
 * @returns false if this browser has not seen the last version yet
 */
export function writeNotebook(name: string, { version, data, pass }: Notebook & { pass: string }, visitor: string): Promise<boolean> {
  if (
    !Number.isSafeInteger(version) ||
    typeof data !== 'string' ||
    !/^[\w+/=]{1,120000}$/.test(data) ||
    typeof pass !== 'string' ||
    !/^[0-9a-f]{64}$/.test(pass)
  ) {
    return Promise.reject(Object.assign(new Error('Not a notebook'), { responseCode: 422 }))
  }
  const write = last
    .catch(() => {})
    .then(async () => {
      const stored = await open(name)
      if (!stored && names.size >= MOST) throw Object.assign(new Error('No room for more notebooks'), { responseCode: 503 })
      const network = networkOf(visitor)
      const count = made.get(network) ?? 0
      if (!stored && count >= MOST_A_DAY) throw Object.assign(new Error('Too many new notebooks'), { responseCode: 429 })
      const lock = lockOf(pass)
      if (stored && !timingSafeEqual(Buffer.from(stored.lock), Buffer.from(lock)))
        throw Object.assign(new Error('Another key'), { responseCode: 403 })
      if (version !== (stored?.version ?? 0) + 1) return false
      const path = join(FOLDER, name)
      await writeFile(path + '.new', JSON.stringify({ version, data, lock } satisfies Stored), { mode: 0o600 })
      await rename(path + '.new', path)
      names.add(name)
      if (!stored) made.set(network, count + 1)
      return true
    })
  last = write
  return write
}
