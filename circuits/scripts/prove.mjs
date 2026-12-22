// node scripts/prove.mjs <claimant address> [case...]
// Writes fixtures/<case>.claim.json and fixtures/verifying_key.json.
import { readFileSync, writeFileSync } from 'node:fs';
import * as snarkjs from 'snarkjs';
import { CASES, subjectOf } from './cases.mjs';
import { circuitInput, verifyEmail } from './email-input.mjs';
import { claimantSignal, encodeProof, encodeVerifyingKey } from './soroban.mjs';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const BUILD = new URL('../../build/circuit/', import.meta.url).pathname;
const [claimant, ...only] = process.argv.slice(2);
if (!claimant) throw new Error('usage: prove.mjs <claimant address> [case...]');

const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));
const save = (name, data) => writeFileSync(new URL(name, FIXTURES), JSON.stringify(data, null, 2) + '\n');
const dns = readJson(new URL('dns.json', FIXTURES));
const vk = readJson(BUILD + 'verification_key.json');
save('verifying_key.json', encodeVerifyingKey(vk));

for (const name of only.length ? only : Object.keys(CASES)) {
  const c = CASES[name];
  const dkim = await verifyEmail(readFileSync(new URL(`${name}.eml`, FIXTURES)), c.domain, dns);
  const { subject, input } = circuitInput(dkim, claimantSignal(claimant));
  if (subject !== subjectOf(c)) throw new Error(`unexpected Subject: ${subject}`);

  const t = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    input, BUILD + 'subject_proof_js/subject_proof.wasm', BUILD + 'subject_proof.zkey');
  const seconds = ((performance.now() - t) / 1000).toFixed(1);
  if (!(await snarkjs.groth16.verify(vk, publicSignals, proof))) throw new Error('proof does not verify');

  const [senderKeyHash, nullifier] = publicSignals;
  const { prefix, reference, suffix } = c;
  save(`${name}.claim.json`, {
    claimant, senderKeyHash, nullifier, prefix, reference, suffix, proof: encodeProof(proof),
  });
  console.log(`${name}: header ${dkim.headers.length} bytes, proved in ${seconds}s`);
}
process.exit(0); // snarkjs keeps its worker threads alive
