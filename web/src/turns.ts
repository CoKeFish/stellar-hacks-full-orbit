import type { Handed } from './delivery'
import type { Details } from './details'
import { remember, remembered } from './dom'
import type { Group, Member } from './group'
import type { BookProgress, Progress } from './mailbox'
import { SOON } from './news'
import { milestonesOf, type State } from './record'
import type { Record } from './stellar'
import { isDelivered } from './story'

// What the page of several payments knows, and whose turn it is in each one.
// Nothing here writes on the screen.

export type Row = {
  index: number
  member: Member
  details: Details
  record: Record
  progress: Progress
  /** When Postpaid wrote to them. */
  letters: number[]
  /** What they delivered. */
  handed: Handed[]
}
export type Page = {
  id: string
  group: Group
  packed: string
  rows: Row[]
  /** This person makes the payments. */
  paying: boolean
  /** This person approves them. It can be the same one. */
  approving: boolean
  demo: boolean
  /** What the mailbox said last, and whether it already had time to say something. */
  heard?: BookProgress
  asked?: boolean
  /** Whether the mailbox can write to people. */
  posts?: boolean
  /** The rows whose history is open, and the subjects whose email was opened. */
  open: Set<number>
  written: Set<string>
  /** The row whose money is going back. */
  refunding?: number
  filter: Filter
}

/** What comes next for someone, in the order in which it needs attention. */
const TURNS = ['refund', 'delivered', 'link', 'wallet', 'approve', 'late', 'busy', 'paid', 'refunded'] as const
type Turn = (typeof TURNS)[number]
/** Whoever approves can do nothing about a refund, so it goes with what ended. */
export const placeOf = (turn: Turn, approving: boolean) =>
  approving && turn === 'refund' ? TURNS.indexOf('paid') - 0.5 : TURNS.indexOf(turn)
export type Milestone = ReturnType<typeof milestonesOf>[number]
export type Next = {
  turn: Turn
  /** The milestone that it is about, unless everything ended. */
  about?: Milestone
  /** The one that still needs an approval, which can also come before the wallet. */
  toApprove?: Milestone
}

export const MOVING = ['queued', 'proving', 'done']
export const jobOf = ({ progress }: Row, about: string | number) => progress[about]?.state ?? 'failed'

export const isHeld = ({ progress }: Row) => Object.values(progress).some(({ state }) => state === 'held')
/** An approval arrived, and its money is still in escrow. */
export const isArriving = (row: Row) =>
  milestonesOf(row).some(({ state, index }) => state !== 'paid' && state !== 'refunded' && ['held', ...MOVING].includes(jobOf(row, index)))

export function nextOf(page: Page, row: Row): Next {
  const milestones = milestonesOf(row)
  const first = (wanted: State) => milestones.find(({ state }) => state === wanted)
  const toApprove = milestones.find(({ state, index }) => state === 'open' && jobOf(row, index) === 'failed')
  // An approval that waited for the wallet goes on as soon as there is one.
  const moves = (job: string) => MOVING.includes(job) || (job === 'held' && !!row.record.wallet)
  const moving = milestones.find(({ state, index }) => state !== 'paid' && moves(jobOf(row, index)))
  const [expired, open] = [first('expired'), first('open') ?? first('late')]
  if (expired) return { turn: 'refund', about: expired, toApprove }
  if (moving) return { turn: 'busy', about: moving, toApprove }
  if (!open) return { turn: milestones.every(({ state }) => state === 'paid') ? 'paid' : 'refunded' }
  const turn = toApprove && isDelivered(row.handed, toApprove.index) ? 'delivered' : 'approve'
  if (toApprove && !page.paying) return { turn, about: toApprove, toApprove }
  // Too late to approve it, a wallet only matters if the approval already waits for it.
  if (!row.record.wallet && (open.state === 'open' || isHeld(row)))
    return { turn: hasLink(page, row) ? 'wallet' : 'link', about: toApprove ?? open, toApprove }
  return toApprove ? { turn, about: toApprove, toApprove } : { turn: 'late', about: open }
}
/** Postpaid sends the links. If it cannot, the payer does. */
const hasLink = ({ id, heard, asked, demo }: Page, { index, letters }: Row) =>
  demo || !asked || !!heard?.sending || letters.length > 0 || entryOf(id)?.receipts[`${index}:link`] !== undefined

export const isSoon = ({ turn, about }: Next) =>
  ['wallet', 'approve', 'delivered', 'link'].includes(turn) && about?.state === 'open' && Number(about.email_by) - Date.now() / 1000 < SOON

// The parts of the list that someone can look at alone.
export const FILTERS = ['all', 'soon', 'delivered', 'wallet', 'approve', 'refund', 'paid'] as const
export type Filter = (typeof FILTERS)[number]
export const passes = (filter: Filter, next: Next) =>
  filter === 'all' ||
  (filter === 'soon'
    ? isSoon(next)
    : filter === 'wallet'
      ? next.turn === 'wallet' || next.turn === 'link'
      : filter === 'approve'
        ? next.turn === 'approve' || next.turn === 'delivered'
        : next.turn === filter)

export const entryOf = (id: string) => remembered().find(entry => entry.id === id && entry.group)
/** Writes down something of this group in this browser, and in the account of whoever signed in. */
export function note(id: string, receipts: { [about: string]: string }) {
  const entry = entryOf(id)
  if (entry && Object.entries(receipts).some(([about, value]) => entry.receipts[about] !== value))
    remember({ ...entry, receipts: { ...entry.receipts, ...receipts } })
}
