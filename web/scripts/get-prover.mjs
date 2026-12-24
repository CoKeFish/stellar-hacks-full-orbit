// Downloads the proving files that match the deployed contract, checks them and
// leaves them in public/prover. Run it once: npm run prover
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const { contract } = JSON.parse(await readFile(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'))
const SOURCE = process.env.PROVER_SOURCE
  ?? `https://github.com/CoKeFish/stellar-hacks-full-orbit/releases/download/prover-${contract.slice(0, 8)}/`
const TARGET = new URL('../public/prover/', import.meta.url)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function download(file) {
  const response = await fetch(SOURCE + file)
  if (!response.ok) throw new Error(`${SOURCE}${file}: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

await mkdir(TARGET, { recursive: true })
const manifest = await download('manifest.json')
const { circuit, key } = JSON.parse(new TextDecoder().decode(manifest))
const parts = [...circuit.parts, ...key.parts]
let next = 0
async function worker() {
  while (next < parts.length) {
    const { file, sha256: expected } = parts[next++]
    if (!/^[\w.-]+$/.test(file)) throw new Error(`Unexpected file name: ${file}`)
    const target = new URL(file, TARGET)
    const saved = await readFile(target).catch(() => undefined)
    if (saved && sha256(saved) === expected) continue
    const bytes = await download(file)
    if (sha256(bytes) !== expected) throw new Error(`${file} is damaged. Run the command again.`)
    await writeFile(target, bytes)
    console.log(`${file} (${(bytes.length / 1e6).toFixed(0)} MB)`)
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
await writeFile(new URL('manifest.json', TARGET), manifest)
console.log(`${parts.length} files ready`)
