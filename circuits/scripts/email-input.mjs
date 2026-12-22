// Turns a raw .eml into circuit inputs, verifying its DKIM signature first.
import { createPublicKey } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DkimVerifier } = require('@zk-email/helpers/dist/lib/mailauth/dkim-verifier');
const { writeToStream } = require('@zk-email/helpers/dist/lib/mailauth/tools');
const { generateEmailVerifierInputsFromDKIMResult } = require('@zk-email/helpers');

// Must match the parameters of the main component in subject_proof.circom.
export const MAX_HEADER = 640;
export const MAX_SUBJECT = 124;

/** @param dns map of "<selector>._domainkey.<domain>" to its TXT record */
export async function verifyEmail(eml, domain, dns) {
  const verifier = new DkimVerifier({
    resolver: async (name) => (dns[name] ? [dns[name]] : []),
  });
  await writeToStream(verifier, eml);
  const result = verifier.results.find((r) => r.signingDomain === domain);
  if (!result) throw new Error(`no DKIM signature from ${domain}`);
  if (result.status.result !== 'pass') {
    throw new Error(`DKIM check failed for ${domain}: ${result.status.comment}`);
  }
  const { n } = createPublicKey(result.publicKey.toString()).export({ format: 'jwk' });
  return {
    headers: result.status.signedHeaders,
    signature: BigInt('0x' + Buffer.from(result.signature, 'base64').toString('hex')),
    publicKey: BigInt('0x' + Buffer.from(n, 'base64url').toString('hex')),
  };
}

export function circuitInput(dkim, claimant) {
  const text = dkim.headers.toString('latin1');
  const marker = '\r\nsubject:';
  const subjectIndex = ('\r\n' + text).indexOf(marker);
  if (subjectIndex < 0) throw new Error('Subject is not signed in relaxed form');
  const start = subjectIndex + 'subject:'.length;
  const subject = text.slice(start, text.indexOf('\r\n', start));
  if (subject.length > MAX_SUBJECT) throw new Error(`Subject is over ${MAX_SUBJECT} bytes`);
  return {
    subject,
    input: {
      ...generateEmailVerifierInputsFromDKIMResult(dkim, {
        ignoreBodyHashCheck: true,
        maxHeadersLength: MAX_HEADER,
      }),
      subjectIndex: String(subjectIndex),
      subjectLength: String(subject.length),
      claimant: String(claimant),
    },
  };
}
