import type { Notice } from './delivery'
import { Status, type Record } from './stellar'

// What whoever pays wants to hear about, without opening the page: something
// was delivered or paid, or a date is close or has passed.

export const SOON = 3 * 86_400
export type Fact = { kind: 'delivered' | 'paid' | 'soon' | 'refund'; milestone: number; /** Says it only once. */ key: string }

/** What is true now about an escrow. Whoever tells it keeps the keys of what they already told. */
export function factsOf(id: string, { escrow, outcomes }: Record, handed: Notice[], now = Date.now() / 1000): Fact[] {
  const fact = (kind: Fact['kind'], milestone: number, which = '') => ({
    kind,
    milestone,
    key: [id.slice(0, 16), milestone, kind, which].filter(part => part !== '').join(':'),
  })
  return [
    ...handed
      .filter(({ milestone }) => outcomes[milestone]?.status === Status.Open)
      .map(({ milestone, fingerprint }) => fact('delivered', milestone, fingerprint.slice(0, 16))),
    ...escrow.milestones.flatMap(({ email_by, refund_from }, index) =>
      outcomes[index].status === Status.Paid
        ? fact('paid', index)
        : outcomes[index].status !== Status.Open
          ? []
          : now >= Number(refund_from)
            ? fact('refund', index)
            : now >= Number(email_by) - SOON && now < Number(email_by)
              ? fact('soon', index)
              : [],
    ),
  ]
}
