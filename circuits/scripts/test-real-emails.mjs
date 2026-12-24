// Emails signed by real providers, checked against the keys they publish in DNS
// today. They are public test files of zkEmail, downloaded and never kept.
import assert from 'node:assert/strict';
import { resolveTxt } from 'node:dns/promises';
import * as snarkjs from 'snarkjs';
import { circuitInput, readEmail } from '../lib/email.ts';

const SOURCE = 'https://raw.githubusercontent.com/zkemail/zk-email-verify/066c8742a5e60519597697e579333b703ffa6ad2/packages/circuits/tests/test-emails/';
const WASM = new URL('../../build/circuit/subject_proof_js/subject_proof.wasm', import.meta.url).pathname;
const lookup = async (name) => (await resolveTxt(name)).map((parts) => parts.join(''));

for (const [file, signer] of [['test.eml', 'icloud.com'], ['lorem_ipsum.eml', 'outlook.com']]) {
  const response = await fetch(SOURCE + file);
  assert.ok(response.ok, `${file}: HTTP ${response.status}`);
  const email = await readEmail(new Uint8Array(await response.arrayBuffer()), lookup);
  assert.ok(email.keyName.endsWith('._domainkey.' + signer));
  await snarkjs.wtns.calculate(circuitInput(email, 42n, 7n), WASM, { type: 'mem' });
  console.log(`ok   email signed by ${signer} accepted`);
}
process.exit(0);
