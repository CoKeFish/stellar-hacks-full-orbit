import { subjectHash, unpack, type Details } from './details'
import { formatAmount, remembered } from './dom'
import { t } from './i18n'
import { decodeWords } from './mail'
import { getEscrow, Status, XLM, type Escrow, type Record } from './stellar'

// An escrow as the pages use it: what Stellar has, and what its link says.

export type Found = {
  id: string
  record: Record
  /** Missing for someone who only has the id: then the page shows what everyone can see. */
  details?: Details
}

/** Anyone can deposit any token, so only XLM goes by its name. */
export const money = (amount: bigint, { token }: Escrow) => token === XLM
  ? `${formatAmount(amount)} XLM` : t('{amount} units of an unknown token', { amount: String(amount) })

/** Open milestones wait for the email, late ones only for the claim, and expired ones for the refund. */
export type State = 'open' | 'late' | 'expired' | 'paid' | 'refunded'
export function milestonesOf({ record: { escrow, outcomes }, details }: Omit<Found, 'id'>) {
  const now = Date.now() / 1000
  return escrow.milestones.map((milestone, index) => {
    const { status, at } = outcomes[index]
    const state: State = status === Status.Paid ? 'paid' : status === Status.Refunded ? 'refunded'
      : now >= Number(milestone.refund_from) ? 'expired' : now >= Number(milestone.email_by) ? 'late' : 'open'
    const signed = details?.subjects[index]
    return { ...milestone, index, at, state, signed, subject: signed === undefined ? t('Milestone {number}', { number: String(index + 1) }) : decodeWords(signed) }
  })
}
export const collectable = (state: State) => state === 'open' || state === 'late'

/** Anyone can write a link. This one is about this escrow only if its fingerprints are the same. */
const fits = ({ subjects, code, receiver }: Details, { escrow: { milestones, receiver: { tag } } }: Record) =>
  subjects.length === milestones.length && (tag === 'Email') === !!receiver
  && milestones.every(({ subject }, index) => subjectHash(subjects[index], code) === subject)


/** Undefined if there is no such escrow, or if the link is not about it. */
export async function findEscrow(id: string, packed?: string): Promise<Found | undefined> {
  const record = await getEscrow(id)
  if (!record) return undefined
  const link = packed || remembered().find(entry => entry.id === id)?.details
  const details = link ? unpack(link) : undefined
  return link && !(details && fits(details, record)) ? undefined : { id, record, details }
}
