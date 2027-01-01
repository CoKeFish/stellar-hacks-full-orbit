import deployment from '../../deployments/testnet.json' with { type: 'json' }
import type { Handed } from './delivery'
import { remembered } from './dom'
import type { BookProgress, Progress } from './mailbox'
import { milestonesOf, type Found } from './record'

// What the page of an escrow knows, and what follows from it.

/** An escrow, and who looks at it. */
export type Page = Found & {
  /** The people whose emails this browser can simulate. */
  plays: { approver: boolean; receiver: boolean }
  /** It is the page of the payer, not the one of the receiver. */
  paying: boolean
  /** The people of the escrow are simulated. */
  demo: boolean
  /** The payer also approves. */
  self: boolean
  /** The milestone whose email that payer opened last. Whether it left, only their mailbox knows. */
  opened?: number
  /** The payer wants to send the links again. */
  again?: boolean
  /** The mailbox is sending the links. */
  telling?: boolean
  /** The wallet that the receiver chose here, before their email confirms it. */
  chosen?: string
  /** The receiver opened that email. Whether it left, only their mailbox knows. */
  wrote?: boolean
  /** The receiver wants another wallet than the one they confirmed. */
  changing?: boolean
  /** Why the wallet of the receiver cannot get this money yet. */
  blocked?: string
  /** What the mailbox of Postpaid says about the emails that it got. */
  progress?: Progress
  /** Everything else that it says to whoever has the link. */
  heard?: BookProgress
  /** What the receiver delivered. */
  handed: Handed[]
  /** Whether the mailbox can write to people. */
  posts?: boolean
}

/** The transactions that closed the milestones, as far as this browser and the mailbox know. */
export function receiptsOf({ id, progress = {} }: Page): { [milestone: number]: string } {
  const example = Object.values(deployment.escrows).find(escrow => escrow.id === id)
  const heard = Object.entries(progress).flatMap(([about, { transaction }]) =>
    about !== 'wallet' && transaction ? [[about, transaction]] : [],
  )
  const { deposit: _, ...kept } = remembered().find(entry => entry.id === id)?.receipts ?? {}
  return { ...(example && [example.release, example.refund]), ...Object.fromEntries(heard), ...kept }
}
/** What the mailbox is proving now for this escrow. */
export const beingProved = ({ progress = {} }: Page) =>
  Object.keys(progress).find(about => ['queued', 'proving'].includes(progress[about].state))

/** The first milestone that still needs an approval. */
export const nextApproval = (page: Page) =>
  milestonesOf(page).find(({ index, state }) => state === 'open' && (page.progress?.[index]?.state ?? 'failed') === 'failed')

export const urlOf = (link: string) => new URL(link, location.href).href
