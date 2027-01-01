import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createGunzip } from 'node:zlib'
import type { SnarkProof } from '../../circuits/lib/proof.ts'

// The same proof as in the browser, made by rapidsnark: seconds instead of a download.
const run = promisify(execFile)
const PACKED = process.env.PROVER_DIR ?? './public/prover'
const READY = join(process.env.DATA_DIR ?? './data', 'prover')
const CIRCUIT = join(READY, 'circuit.wasm')
const KEY = join(READY, 'key.zkey')

type Packed = { size: number; parts: { file: string; sha256: string }[] }

/** Puts together the files of `npm run prover`, once for each key. */
export async function prepare() {
  await mkdir(READY, { recursive: true })
  const manifest = await readFile(join(PACKED, 'manifest.json'), 'utf8')
  const { circuit, key }: { circuit: Packed; key: Packed } = JSON.parse(manifest)
  if ((await readFile(join(READY, 'manifest.json'), 'utf8').catch(() => '')) === manifest) return
  for (const [{ size, parts }, target] of [
    [circuit, CIRCUIT],
    [key, KEY],
  ] as const) {
    await pipeline(
      async function* () {
        for (const { file } of parts) yield* createReadStream(join(PACKED, file))
      },
      createGunzip(),
      createWriteStream(target + '.new'),
    )
    if ((await stat(target + '.new')).size !== size) throw new Error(`${target} is damaged`)
    await rename(target + '.new', target)
  }
  await writeFile(join(READY, 'manifest.json'), manifest)
}

export async function prove(input: object): Promise<{ proof: SnarkProof }> {
  const folder = await mkdtemp(join(tmpdir(), 'proof-'))
  const [asked, witness, proof, signals] = ['input.json', 'witness.wtns', 'proof.json', 'signals.json'].map(name => join(folder, name))
  try {
    await writeFile(asked, JSON.stringify(input))
    await run(process.execPath, [fileURLToPath(new URL('./witness.js', import.meta.url)), asked, CIRCUIT, witness], { timeout: 120_000 })
    await run(process.env.RAPIDSNARK ?? 'rapidsnark', [KEY, witness, proof, signals], { timeout: 300_000 })
    return { proof: JSON.parse(await readFile(proof, 'utf8')) }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
