// Writes fixtures/<case>.eml, DKIM-signed with a throwaway key, and publishes
// the public half in fixtures/dns.json as a DNS record would.
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import { CASES, subjectOf } from './cases.mjs';

const KEYS = new URL('../../build/private/', import.meta.url);
const FIXTURES = new URL('../fixtures/', import.meta.url);
const SELECTOR = 'test';
mkdirSync(KEYS, { recursive: true });
mkdirSync(FIXTURES, { recursive: true });

const dns = {};
for (const [name, c] of Object.entries(CASES)) {
  const keyFile = new URL(`${c.domain}.pem`, KEYS);
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const privateKey = readFileSync(keyFile, 'utf8');
  const der = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  dns[`${SELECTOR}._domainkey.${c.domain}`] = `v=DKIM1; k=rsa; p=${der.toString('base64')}`;

  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const { message } = await transport.sendMail({
    from: c.from,
    to: 'Passenger <passenger@mail.example>',
    subject: subjectOf(c),
    text: c.body,
    date: new Date('2026-12-22T15:00:00Z'),
    messageId: `<${name}-0001@${c.domain}>`,
    dkim: { domainName: c.domain, keySelector: SELECTOR, privateKey },
  });
  writeFileSync(new URL(`${name}.eml`, FIXTURES), message);
  console.log(`${name}.eml: ${subjectOf(c)}`);
}
writeFileSync(new URL('dns.json', FIXTURES), JSON.stringify(dns, null, 2) + '\n');
