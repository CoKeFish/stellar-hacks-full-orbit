import deployment from '../../deployments/testnet.json' with { type: 'json' }
import type { SnarkProof } from '../../circuits/lib/proof.ts'
import { MAILBOX } from './mailbox'

type Packed = { size: number; parts: { file: string; size: number; sha256: string }[] }
type Manifest = { circuit: Packed; key: Packed }
/**
 * Where the output of circuits/scripts/pack-key.mjs is served: next to the page
 * or, if it is not there, in the copy that .github/workflows/prover-files.yml
 * publishes. That one does not depend on the mailbox.
 */
const PLACES: string[] = import.meta.env.VITE_PROVER_URL
  ? [import.meta.env.VITE_PROVER_URL]
  : ['./prover/', `https://cokefish.github.io/stellar-hacks-full-orbit/prover-${deployment.contract.slice(0, 8)}/`]
const CACHE = 'postpaid-prover'

async function find(): Promise<Manifest & { base: string }> {
  for (const base of PLACES) {
    const response = await fetch(base + 'manifest.json', { cache: 'no-cache' }).catch(() => undefined)
    // A development server answers unknown paths with the page itself.
    if (response?.ok && response.headers.get('content-type')?.includes('json')) return { base, ...(await response.json()) }
  }
  // This is the second way: someone who has a mailbox only needs to know that it is down.
  throw new Error(
    MAILBOX
      ? 'Postpaid does not answer now. Nothing was spent: try again in a few minutes.'
      : 'The proving files are not on this server. See "Prover files" in docs/development.md.',
  )
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')

/** Downloads each part once and keeps it for the next proof. */
async function part(base: string, { file, sha256 }: Packed['parts'][number], cache: Cache | undefined, onBytes: (count: number) => void) {
  const key = `/prover/${sha256}`
  const saved = await cache?.match(key)
  if (saved) {
    const bytes = await saved.arrayBuffer()
    onBytes(bytes.byteLength)
    return bytes
  }
  for (let attempt = 1; ; attempt++) {
    let received = 0
    try {
      const response = await fetch(base + file)
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
      const counted = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            received += chunk.length
            onBytes(chunk.length)
            controller.enqueue(chunk)
          },
        }),
      )
      const bytes = await new Response(counted).arrayBuffer()
      if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256) throw new Error('Damaged download')
      // A full disk is no reason to stop: the file is just not kept.
      await cache?.put(key, new Response(bytes)).catch(() => {})
      return bytes
    } catch {
      onBytes(-received)
      if (attempt === 3)
        throw new Error('The download was interrupted. Check your connection and try again: it continues where it stopped.')
    }
  }
}

async function unpack(base: string, { size, parts }: Packed, cache: Cache | undefined, onBytes: (count: number) => void) {
  const files: Promise<ArrayBuffer>[] = []
  const start = (index: number) => {
    if (index < parts.length) files[index] ??= part(base, parts[index], cache, onBytes)
  }
  const packed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const index = files.findIndex(file => file !== undefined)
      const next = index < 0 ? 0 : index
      for (let ahead = 0; ahead < 4; ahead++) start(next + ahead)
      if (next >= parts.length) return controller.close()
      controller.enqueue(new Uint8Array(await files[next]))
      delete files[next]
      if (next === parts.length - 1) controller.close()
      else start(next + 1)
    },
  })
  const bytes = new Uint8Array(size)
  let offset = 0
  const reader = packed.pipeThrough(new DecompressionStream('gzip')).getReader()
  for (let step = await reader.read(); !step.done; step = await reader.read()) {
    bytes.set(step.value, offset)
    offset += step.value.length
  }
  if (offset !== size) throw new Error('Damaged download')
  return bytes
}

export type Progress = { step: 'download'; done: number; total: number } | { step: 'prove' }

/** Makes the proof in this browser. The email never leaves it. */
export async function prove(input: object, onProgress: (progress: Progress) => void) {
  const files = await find()
  const wanted = [...files.circuit.parts, ...files.key.parts]
  const total = wanted.reduce((sum, { size }) => sum + size, 0)
  const cache = await globalThis.caches?.open(CACHE).catch(() => undefined)
  for (const request of (await cache?.keys()) ?? []) {
    if (!wanted.some(({ sha256 }) => request.url.endsWith(sha256))) await cache!.delete(request)
  }

  let done = 0
  const onBytes = (count: number) => onProgress({ step: 'download', done: (done += count), total })
  onBytes(0)
  const circuit = await unpack(files.base, files.circuit, cache, onBytes)
  const key = await unpack(files.base, files.key, cache, onBytes)

  onProgress({ step: 'prove' })
  const worker = new Worker(new URL('./prover.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise<{ proof: SnarkProof; publicSignals: string[] }>((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data))
      worker.onerror = () => reject(new Error('This device could not make the proof. Try on a computer with more free memory.'))
      worker.postMessage({ input, circuit, key }, [circuit.buffer, key.buffer])
    })
  } finally {
    worker.terminate()
  }
}
