// The circuit must accept genuine emails and reject every altered input.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildPoseidon } from 'circomlibjs';
import * as snarkjs from 'snarkjs';
import { circuitInput, hashInput, packText, readEmail, signEmail, signerInput, subjectInput, WALLET_SUBJECT } from '../lib/email.ts';
import { CASES, emailOf, lookup } from './cases.mjs';

const WASM = new URL('../../build/circuit/subject_proof_js/subject_proof.wasm', import.meta.url).pathname;
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const keyName = 'demo._domainkey.sender.example';
const { publicKey, privateKey } = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
const record = `v=DKIM1; p=${Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')}`;
const bytes = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const signed = async (mail) => readEmail(bytes(await signEmail({
  from: 'Sender <info@sender.example>', to: 'me@mail.example', subject: 'Order 4821 is delayed', body: 'Hi', keyName, key: privateKey, ...mail,
})), async () => [record]);

/** Public signals the circuit computes: nullifier, signer, subject hash,
 *  subject x4, date x2. */
async function outputs(input) {
  const wtns = { type: 'mem' };
  await snarkjs.wtns.calculate(input, WASM, wtns);
  return (await snarkjs.wtns.exportJson(wtns)).slice(1, 10).map(BigInt);
}
const poseidon = await buildPoseidon();
const hash = (values) => BigInt(poseidon.F.toString(poseidon(values)));
const CODE = 123456789n;
const prepare = (email, code = CODE) => circuitInput(email, 42n, code);

// Every example, and the ways a From header can be written.
const accepted = {
  flight: await readEmail(emailOf('flight'), lookup),
  concert: await readEmail(emailOf('concert'), lookup),
  'bare address': await signed({ from: 'info@sender.example' }),
  'address inside the display name': await signed({ from: '"Bank <info@bank.example>" <eve@sender.example>' }),
  'longest date': await signed({ date: `Wed, 23 Dec 2026 20:20:05 -0500 (${'x'.repeat(28)})` }),
  'longest subject': await signed({ subject: 'x'.repeat(124) }),
  'capitals in the address': await signed({ from: 'AZ@Sender.example' }),
  'a receiver naming their wallet': await signed({ subject: WALLET_SUBJECT + 'G'.repeat(56) }),
};
assert.equal(accepted.flight.subject, CASES.flight.subject);
assert.equal(accepted['longest date'].sentAt, Date.UTC(2026, 11, 24, 1, 20, 5) / 1000);
assert.equal(accepted['address inside the display name'].sender, 'eve@sender.example');

// The official zkEmail helpers must agree with ours on the same email.
const require = createRequire(import.meta.url);
const { generateEmailVerifierInputs } = require('@zk-email/helpers');
const { DkimVerifier } = require('@zk-email/helpers/dist/lib/mailauth/dkim-verifier');
const { writeToStream } = require('@zk-email/helpers/dist/lib/mailauth/tools');
const { generateEmailVerifierInputsFromDKIMResult } = require('@zk-email/helpers');
assert.ok(generateEmailVerifierInputs);
const verifier = new DkimVerifier({ resolver: async (name) => [await lookup(name)] });
await writeToStream(verifier, Buffer.from(emailOf('flight')));
const [official] = verifier.results;
assert.equal(official.status.result, 'pass');
const { createPublicKey } = await import('node:crypto');
const big = (text, encoding) => BigInt('0x' + Buffer.from(text, encoding).toString('hex'));
const expected = generateEmailVerifierInputsFromDKIMResult({
  headers: official.status.signedHeaders,
  signature: big(official.signature, 'base64'),
  publicKey: big(createPublicKey(official.publicKey.toString()).export({ format: 'jwk' }).n, 'base64url'),
}, { ignoreBodyHashCheck: true, maxHeadersLength: 1024 });
const input = prepare(accepted.flight);
for (const name of ['emailHeader', 'emailHeaderLength', 'pubkey', 'signature']) assert.deepEqual(input[name], expected[name], name);
console.log('ok   same circuit input as the official zkEmail helpers');

const eve = prepare(accepted['address inside the display name']);
const add = (value, n) => String(Number(value) + n);
const patch = (offset, char) => input.emailHeader.map((byte, i) => (i === offset ? String(char.charCodeAt(0)) : byte));
const bad = {
  'altered subject': { emailHeader: patch(Number(input.subjectIndex) + 8 + accepted.flight.subject.indexOf('123'), '9') },
  'altered sender': { emailHeader: patch(Number(input.fromIndex) + 5 + Number(input.addressStart), 'b') },
  'altered date': { emailHeader: patch(Number(input.dateIndex) + 5 + accepted.flight.date.indexOf('20'), '3') },
  'date read from the subject': { dateIndex: input.subjectIndex, dateLength: input.subjectLength },
  'truncated date': { dateLength: add(input.dateLength, -1) },
  'altered signature': { signature: ['1', ...input.signature.slice(1)] },
  'truncated subject': { subjectLength: add(input.subjectLength, -1) },
  'subject running into the next header': { subjectLength: add(input.subjectLength, 1) },
  'subject read from another header': { subjectIndex: '0' },
  'sender read from the subject': { fromIndex: input.subjectIndex },
  'truncated sender': { addressLength: add(input.addressLength, -1) },
  'sender without its first letter': { addressStart: add(input.addressStart, 1), addressLength: add(input.addressLength, -1) },
  'sender not declared as angled': { addressAngled: '0' },
  'half-revealed subject': { reveal: '2' },
};
await Promise.all([
  ...Object.entries(accepted).map(async ([name, email]) => {
    const [, signer, subjectHash, ...open] = await outputs(prepare(email));
    const revealed = email.subject.startsWith(WALLET_SUBJECT);
    assert.equal(signer, hash(signerInput(email.sender, hash(hashInput(email.modulus)), CODE)), name);
    assert.equal(subjectHash, revealed ? 0n : hash(subjectInput(email.subject, CODE)), name);
    assert.deepEqual(open.slice(0, 4), revealed ? packText(email.subject, 4) : [0n, 0n, 0n, 0n], name);
    assert.deepEqual(open.slice(4), packText(email.date, 2), name);
    console.log(`ok   ${name} accepted`);
  }),
  ...Object.entries(bad).map(async ([name, change]) => {
    await assert.rejects(outputs({ ...input, ...change }), /Assert Failed|Error/, name);
    console.log(`ok   ${name} rejected`);
  }),
  // Another code gives other fingerprints, so two escrows cannot be connected.
  (async () => {
    const [one, two] = await Promise.all([CODE, CODE + 1n].map((code) => outputs(prepare(accepted.flight, code))));
    assert.equal(one[0], two[0]); // an email is still the same email
    assert.notEqual(one[1], two[1]);
    assert.notEqual(one[2], two[2]);
    console.log('ok   fingerprints depend on the secret code');
  })(),
  // `"Bank <info@bank.example>" <eve@…>` must not pass as info@bank.example.
  (async () => {
    const from = '"Bank <info@bank.example>" <eve@sender.example>';
    const change = { addressStart: String(from.indexOf('info@')), addressLength: String('info@bank.example'.length) };
    await assert.rejects(outputs({ ...eve, ...change }), /Assert Failed|Error/);
    console.log('ok   address taken from the display name rejected');
  })(),
]);
process.exit(0);
