// node scripts/prove.mjs <claimant address> [case...]
// An email that links a wallet is proved for the wallet that it names.
// Writes fixtures/<case>.claim.json and fixtures/verifying_key.json.
import { readFileSync, writeFileSync } from 'node:fs';
import * as snarkjs from 'snarkjs';
import { circuitInput, linkedWallet, readEmail } from '../lib/email.ts';
import { encodeProof } from '../lib/proof.ts';
import { CASES, emailOf, lookup } from './cases.mjs';
import { claimantSignal, encodeVerifyingKey } from './soroban.mjs';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const BUILD = new URL('../../build/circuit/', import.meta.url).pathname;
const [holder, ...only] = process.argv.slice(2);
if (!holder) throw new Error('usage: prove.mjs <claimant address> [case...]');

const save = (name, data) => writeFileSync(new URL(name, FIXTURES), JSON.stringify(data, null, 2) + '\n');
const vk = JSON.parse(readFileSync(BUILD + 'verification_key.json', 'utf8'));
save('verifying_key.json', encodeVerifyingKey(vk));

for (const name of only.length ? only : Object.keys(CASES)) {
  const email = await readEmail(emailOf(name), lookup);
  const claimant = linkedWallet(email.subject) ?? holder;
  const t = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    circuitInput(email, claimantSignal(claimant)), BUILD + 'subject_proof_js/subject_proof.wasm', BUILD + 'subject_proof.zkey');
  const seconds = ((performance.now() - t) / 1000).toFixed(1);
  if (!(await snarkjs.groth16.verify(vk, publicSignals, proof))) throw new Error('proof does not verify');

  const [senderKeyHash, nullifier] = publicSignals;
  const { sender, subject, date, sentAt, keyName } = email;
  save(`${name}.claim.json`, { claimant, sender, subject, date, sentAt, keyName, senderKeyHash, nullifier, proof: encodeProof(proof) });
  console.log(`${name}: header ${email.header.length} bytes, proved in ${seconds}s`);
}
process.exit(0); // snarkjs keeps its worker threads alive
