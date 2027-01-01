import { unpack, type Details } from './details'
import { formatAmount, remembered } from './dom'
import { t } from './i18n'
import { decodeWords } from './mail'
import { fits, isDisputed } from './match'
import { currencyOf } from './money'
import { Status, type Escrow, type Record } from './stellar'
import { readEscrow } from './trustless'

// An escrow as the pages use it: what Stellar has, and what its link says.

export type Found = {
  id: string
  record: Record
  /** Missing for someone who only has the id: then the page shows what everyone can see. */
  details?: Details
}

/** Anyone can deposit any token, so only the ones that the app knows go by their name. */
export function money(amount: bigint, { token }: Pick<Escrow, 'token'>) {
  const currency = currencyOf(token)
  return currency ? `${formatAmount(amount)} ${currency}` : t('{amount} units of an unknown token', { amount: String(amount) })
}

/** Open milestones wait for the email, late ones only for the claim, and expired ones for the refund. Only Trustless Work has disputes. */
export type State = 'open' | 'late' | 'expired' | 'paid' | 'refunded' | 'disputed'
export function milestonesOf({ record: { escrow, outcomes, work }, details }: Omit<Found, 'id'>) {
  const now = Date.now() / 1000
  return escrow.milestones.map((milestone, index) => {
    const { status, at } = outcomes[index]
    const state: State =
      work && isDisputed(work, index)
        ? 'disputed'
        : status === Status.Paid
          ? 'paid'
          : status === Status.Refunded
            ? 'refunded'
            : now >= Number(milestone.refund_from)
              ? 'expired'
              : now >= Number(milestone.email_by)
                ? 'late'
                : 'open'
    const signed = details?.subjects[index]
    const number = t('Milestone {number}', { number: String(index + 1) })
    const subject = signed === undefined ? number : decodeWords(signed)
    return { ...milestone, index, at, state, signed, subject, title: work ? work.milestones[index].description || number : subject }
  })
}
export const collectable = (state: State) => state === 'open' || state === 'late'

/** Undefined if there is no such escrow, or if the link is not about it. */
export async function findEscrow(id: string, packed?: string): Promise<Found | undefined> {
  const record = await readEscrow(id)
  if (!record) return undefined
  const link = packed || remembered().find(entry => entry.id === id)?.details
  const details = link ? unpack(link) : undefined
  return link && !(details && fits(details, record)) ? undefined : { id, record, details }
}
