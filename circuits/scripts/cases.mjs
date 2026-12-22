// Synthetic senders. The domains are reserved (.example) and the emails are
// signed with keys generated here: no real company sent them.
import { readFileSync } from 'node:fs';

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
};

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
export const emailOf = (name) => new Uint8Array(fixture(`${name}.eml`));
/** The senders' DNS, kept in a file because .example domains do not resolve. */
const dns = JSON.parse(fixture('dns.json'));
export const lookup = async (keyName) => (dns[keyName] ? [dns[keyName]] : []);
