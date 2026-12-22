// The circuit must accept the genuine email and reject every altered input.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as snarkjs from 'snarkjs';
import { CASES, subjectOf } from './cases.mjs';
import { circuitInput, verifyEmail } from './email-input.mjs';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const WASM = new URL('../../build/circuit/subject_proof_js/subject_proof.wasm', import.meta.url).pathname;
const dns = JSON.parse(readFileSync(new URL('dns.json', FIXTURES), 'utf8'));
const eml = readFileSync(new URL('flight.eml', FIXTURES));
const { domain } = CASES.flight;

const witness = (input) => snarkjs.wtns.calculate(input, WASM, { type: 'mem' });
const good = circuitInput(await verifyEmail(eml, domain, dns), 42n);
const with_ = (changes) => ({ ...good.input, ...changes });
const headerWith = (offset, char) => {
  const emailHeader = [...good.input.emailHeader];
  emailHeader[Number(good.input.subjectIndex) + 8 + offset] = String(char.charCodeAt(0));
  return emailHeader;
};

assert.equal(good.subject, subjectOf(CASES.flight));
await witness(good.input);
console.log('ok   genuine email accepted');

const length = good.subject.length;
const at = good.subject.indexOf('123');
const bad = {
  'altered flight number': with_({ emailHeader: headerWith(at, '9') }),
  'altered signature': with_({ signature: ['1', ...good.input.signature.slice(1)] }),
  'truncated Subject': with_({ subjectLength: String(length - 1) }),
  'Subject running into the next header': with_({ subjectLength: String(length + 1) }),
  'pointing at another header': with_({ subjectIndex: '0' }),
};
for (const [name, input] of Object.entries(bad)) {
  await assert.rejects(witness(input), /Assert Failed|Error/, name);
  console.log(`ok   ${name} rejected`);
}

const forged = Buffer.from(eml.toString('latin1').replace('WR123 on', 'WR999 on'), 'latin1');
await assert.rejects(verifyEmail(forged, domain, dns), /DKIM check failed/);
console.log('ok   edited .eml rejected before proving');
process.exit(0);
