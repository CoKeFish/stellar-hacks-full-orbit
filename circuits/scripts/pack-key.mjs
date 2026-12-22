// Prepares the proving files for the browser: compressed, in parts that any
// static host accepts, and listed with their hashes in manifest.json.
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createGzip } from 'node:zlib';

const BUILD = new URL('../../build/circuit/', import.meta.url);
const OUT = new URL('../../web/public/prover/', import.meta.url);
const PART = 20 * 1024 * 1024;
mkdirSync(OUT, { recursive: true });
for (const file of readdirSync(OUT)) rmSync(new URL(file, OUT));

async function pack(name, source) {
  let size = 0;
  const input = createReadStream(new URL(source, BUILD));
  input.on('data', (chunk) => { size += chunk.length; });
  const parts = [];
  let pending = [];
  let length = 0;
  const flush = () => {
    const bytes = Buffer.concat(pending);
    const file = `${name}.${parts.length}.bin`;
    writeFileSync(new URL(file, OUT), bytes);
    parts.push({ file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    pending = [];
    length = 0;
  };
  for await (const chunk of input.pipe(createGzip({ level: 6 }))) {
    pending.push(chunk);
    length += chunk.length;
    if (length >= PART) flush();
  }
  if (length) flush();
  return { size, parts };
}

const [circuit, key] = await Promise.all([pack('circuit', 'subject_proof_js/subject_proof.wasm'), pack('key', 'subject_proof.zkey')]);
writeFileSync(new URL('manifest.json', OUT), JSON.stringify({ circuit, key }, null, 1) + '\n');
const total = [...circuit.parts, ...key.parts].reduce((sum, part) => sum + part.size, 0);
console.log(`${circuit.parts.length + key.parts.length} files, ${(total / 1e6).toFixed(0)} MB to download, ${(key.size / 1e6).toFixed(0)} MB in memory`);
