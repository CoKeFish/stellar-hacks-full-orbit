// Synthetic senders. The domains are reserved (.example) and the emails are
// signed with keys generated here: no real company sent them.
export const CASES = {
  flight: {
    domain: 'regional-air.example',
    from: 'Regional Air <alerts@regional-air.example>',
    prefix: 'Your flight ',
    reference: 'WR123 on 2026-12-28',
    suffix: ' has been cancelled',
    body: 'We regret to inform you that your flight WR123 has been cancelled.',
  },
  concert: {
    domain: 'live-nights.example',
    from: 'Live Nights <tickets@live-nights.example>',
    prefix: 'Cancelled: ',
    reference: 'Aurora Tour, Bogota, 2027-02-14',
    suffix: '',
    body: 'We regret to inform you that Aurora Tour in Bogota will not take place.',
  },
};
export const subjectOf = (c) => c.prefix + c.reference + c.suffix;
