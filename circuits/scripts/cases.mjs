// Synthetic senders. The domains are reserved (.example) and the emails are
// signed with keys generated here: no real company sent them.
import { readFileSync } from 'node:fs';

/** The secret code of the example escrows. It is public here because nobody in them is real. */
export const CODE = 20261224n;

export const CASES = {
  flight: {
    domain: 'regional-air.example',
    from: 'Regional Air <alerts@regional-air.example>',
    subject: 'Your flight WR123 on 2026-12-28 has been cancelled',
    body: 'We regret to inform you that your flight WR123 has been cancelled.',
  },
  concert: {
    domain: 'live-nights.example',
    from: 'Live Nights <tickets@live-nights.example>',
    subject: 'Cancelled: Aurora Tour, Bogota, 2027-02-14',
    body: 'We regret to inform you that Aurora Tour in Bogota will not take place.',
  },
  // A receiver who goes by email names a wallet, and later another one.
  wallet: {
    domain: 'mailbox.example',
    from: 'Ana Ruiz <Ana@mailbox.example>',
    wallet: 0,
    body: 'This is my wallet.',
  },
  moved: {
    domain: 'mailbox.example',
    from: 'Ana Ruiz <ana@mailbox.example>',
    wallet: 1,
    body: 'I have a new wallet.',
  },
  // Approves the first milestone of a Trustless Work escrow: scripts/trustless-work.mjs.
  approval: {
    domain: 'north-studio.example',
    from: 'Dana Reyes <dana@north-studio.example>',
    milestone: 0,
    body: 'The first part is good.',
  },
};

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
export const emailOf = (name) => new Uint8Array(fixture(`${name}.eml`));
/** The senders' DNS, kept in a file because .example domains do not resolve. */
const dns = JSON.parse(fixture('dns.json'));
export const lookup = async (keyName) => (dns[keyName] ? [dns[keyName]] : []);
