// node scripts/make-email.mjs <wallet of the receiver> <another wallet> [case...]
// The approval of a Trustless Work escrow also needs its address in TW_ESCROW.
// Writes fixtures/<case>.eml, DKIM-signed with a throwaway key, and publishes
// the public half in fixtures/dns.json as a DNS record would.
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import { approvalSubject, WALLET_SUBJECT } from '../lib/email.ts';
import { CASES } from './cases.mjs';

const KEYS = new URL('../../build/private/', import.meta.url);
const FIXTURES = new URL('../fixtures/', import.meta.url);
const SELECTOR = 'test';
const [receiver, another, ...only] = process.argv.slice(2);
if (!another) throw new Error('usage: make-email.mjs <wallet of the receiver> <another wallet> [case...]');
const wallets = [receiver, another];
mkdirSync(KEYS, { recursive: true });
mkdirSync(FIXTURES, { recursive: true });

const dns = {};
for (const [name, c] of Object.entries(CASES)) {
  const keyFile = new URL(`${c.domain}.pem`, KEYS);
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const names = c.wallet !== undefined;
  const approves = c.milestone !== undefined;
  const subject = names ? WALLET_SUBJECT + wallets[c.wallet] : approves ? approvalSubject(process.env.TW_ESCROW, c.milestone) : c.subject;
  const privateKey = readFileSync(keyFile, 'utf8');
  const der = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  dns[`${SELECTOR}._domainkey.${c.domain}`] = `v=DKIM1; k=rsa; p=${der.toString('base64')}`;
  if (only.length ? !only.includes(name) : approves && !process.env.TW_ESCROW) continue;

  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const { message } = await transport.sendMail({
    from: c.from,
    to: 'Customer <customer@mail.example>',
    subject,
    text: c.body,
    date: new Date(Date.now() + (names ? 1000 * c.wallet : 0)), // the second wallet replaces the first
    messageId: `<${name}-0001@${c.domain}>`,
    dkim: { domainName: c.domain, keySelector: SELECTOR, privateKey },
  });
  writeFileSync(new URL(`${name}.eml`, FIXTURES), message);
  console.log(`${name}.eml: ${subject}`);
}
writeFileSync(new URL('dns.json', FIXTURES), JSON.stringify(dns, null, 2) + '\n');
