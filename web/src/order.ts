import { newCode, pack, signerOf, subjectHash, type Details } from './details'
import { detailsOf, domainIn, packGroup, split, type Draft } from './group'
import { t } from './i18n'
import { totalOf, type Payee } from './list'
import type { Mailbox, Receiver } from './people'
import { money } from './record'
import { depositEscrow, depositTogether, type Escrow, type Wallet } from './stellar'

// What the payer signs, made from the answers of the form.

/** What the payer signs, and what this browser has to remember of it. */
export type Order = {
  title: string
  /** The private part of its link. */
  packed(ids: string[]): string
  /** @returns the transaction */
  send(wallet: Wallet, accepted: (ids: string[]) => void): Promise<string>
}
/** What is the same for one person and for many. */
type Terms = {
  /** Empty if the payer did not write one. */
  name: string
  token: string
  approver: Mailbox
  /** One for each milestone. */
  dates: Pick<Escrow['milestones'][number], 'email_by' | 'refund_from'>[]
}

const namesOf = ({ email, keys }: Mailbox) => ({ email, keys: keys.map(key => key.name) })
const signersOf = ({ email, keys }: Mailbox, code: bigint) => keys.map(({ hash }) => signerOf(email, hash, code))
const milestonesOf = ({ dates }: Terms, amounts: bigint[], subjects: string[], code: bigint): Escrow['milestones'] =>
  dates.map((date, index) => ({ ...date, amount: amounts[index], subject: subjectHash(subjects[index], code) }))

export function orderForOne(terms: Terms, to: Receiver, parts: { amount: bigint; subject: string }[]): Order {
  const { name, token, approver } = terms
  const [code, subjects, amounts] = [newCode(), parts.map(({ subject }) => subject), parts.map(({ amount }) => amount)]
  const total = money(
    amounts.reduce((sum, amount) => sum + amount, 0n),
    { token },
  )
  const details: Details = {
    name: name || t('Payment of {amount}', { amount: total }),
    code,
    subjects,
    approver: namesOf(approver),
    ...('email' in to && { receiver: namesOf(to) }),
  }
  const packed = pack(details)
  const escrow = {
    token,
    approver: signersOf(approver, code),
    receiver: 'email' in to ? { tag: 'Email', values: [signersOf(to, code)] } : { tag: 'Wallet', values: [to.wallet] },
    milestones: milestonesOf(terms, amounts, subjects, code),
  } satisfies Omit<Escrow, 'payer'>
  return {
    title: name ? `${name}, ${total}` : details.name,
    packed: () => packed,
    send: (wallet, accepted) => depositEscrow(escrow, wallet, id => accepted([id])),
  }
}

/** One escrow for each person, with the same approver and the same dates. */
export function orderForMany(terms: Terms, to: Payee[], reference: string): Order {
  const { name, token, approver, dates } = terms
  const draft: Draft = {
    name: name || t('Payments to {count} people', { count: String(to.length) }),
    secret: newCode(),
    reference,
    approver: namesOf(approver),
    milestones: dates.length,
    people: to.map(({ name, email, job }) => ({ name, email, job })),
    keys: Object.fromEntries(to.map(person => [domainIn(person.email), namesOf(person).keys])),
  }
  const escrows = to.map((person, index): Omit<Escrow, 'payer'> => {
    const { code, subjects } = detailsOf(draft, index)
    return {
      token,
      approver: signersOf(approver, code),
      receiver: { tag: 'Email', values: [signersOf(person, code)] },
      milestones: milestonesOf(terms, split(person.amount, dates.length), subjects, code),
    }
  })
  return {
    title: `${draft.name}, ${money(totalOf(to), { token })}`,
    packed: ids => packGroup({ ...draft, people: draft.people.map((person, index) => ({ ...person, id: ids[index] })) }),
    send: (wallet, accepted) => depositTogether(escrows, wallet, accepted),
  }
}
