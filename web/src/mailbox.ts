import type { BookProgress } from '../mailbox/books'
import type { Job, Progress } from '../mailbox/store'
import type { Delivery } from './delivery'
import type { Details } from './details'
import { get } from './dom'
import { locale, t, translate } from './i18n'
import { letterToApprover } from './letters'
import { bodyStart } from './mail'

// The mailbox of Postpaid: people write to it, and it proves their emails and
// sends the proofs, so nobody downloads anything. The app also works without
// it: then the proof is made in this browser, from the file of the email.

/** Empty to do without it. */
export const SERVER: string = import.meta.env.VITE_MAILBOX_URL ?? 'https://postpaid.suchima.com'
/** Where people send their emails. */
export const MAILBOX = SERVER ? `pay@${new URL(SERVER).hostname}` : undefined

/** The email that releases a milestone. The receiver gets a copy, so everyone keeps the record. */
export const approvalEmail = ({ name, receiver }: Details, subject: string) => ({
  to: MAILBOX ?? receiver?.email,
  cc: MAILBOX && receiver?.email,
  subject,
  body: t('I approve “{name}”.', { name }),
})

/** Asks someone for that email. Their link opens it already written. */
export function approvalDraft({ name }: Details, link: string) {
  const { subject, text } = letterToApprover(t, { name, amount: '' })
  return { subject, body: `${text}\n\n${link}` }
}

/** How many questions in a row had no answer. After three, the page says it. */
let silent = 0
function heardFrom(answered: boolean) {
  silent = answered ? 0 : silent + 1
  get('#no-mailbox').hidden = silent < 3
}

type Answer<Result> = { progress?: Result; problem?: string }
/** Undefined when it does not answer. */
async function ask<Result = Progress>(path: string, body?: BodyInit, about = 'escrows/'): Promise<Answer<Result> | undefined> {
  if (!SERVER) return undefined
  try {
    const response = await fetch(`${SERVER}/${about}${path}`, {
      ...(body !== undefined && { method: 'POST', body, headers: { 'content-type': 'text/plain' } }),
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20_000),
    })
    heardFrom(true)
    const answer = await response.json()
    return response.ok ? { progress: answer } : response.status === 422 ? { problem: answer.problem } : undefined
  } catch (reason) {
    if (!(reason instanceof SyntaxError)) heardFrom(false)
    return undefined
  }
}

/**
 * Hands in an email from this page. Only its headers leave the browser, unless it delivers something.
 * @returns undefined if the mailbox does not answer. Fails with its reason if it refuses the email.
 */
export async function handIn(id: string, packed: string, raw: Uint8Array, whole = false) {
  if (!(await ask(id, packed))?.progress) return undefined // it may not know this escrow yet
  const answer = await ask(`${id}/emails`, new Blob([whole ? raw.slice() : raw.slice(0, Math.min(bodyStart(raw) ?? raw.length, 100_000))]))
  if (answer?.problem) throw new Error(translate(answer.problem))
  return answer?.progress
}

/**
 * Asks it to send each person of an escrow their link.
 * @param only the one to write to, if the payer is the other one
 * @returns false if it cannot: then the payer does it
 */
export async function sendLinks(id: string, packed: string, only?: 'receiver') {
  if (!(await ask(id, packed))?.progress) return false // it may not know this escrow yet
  return (await ask(`${id}/links`, only ? `${locale()} ${only}` : locale()))?.progress !== undefined
}

/** Whether it has an account in a mail service, to write to people. */
export const canSendLinks = () =>
  fetch(`${SERVER}/health`, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000) })
    .then(async answer => (await answer.json()).links === true)
    .catch(() => false)

/** What it did for an escrow, if it knows it. */
export const progressOf = async (id: string) => (await ask(id))?.progress

/** How long an email takes there. It proves them one at a time, about 15 seconds each: this counts 20. */
export const whenPaid = ({ ahead = 0 }: Partial<Job> = {}) =>
  ahead
    ? t('In line. Emails before this one: {count}. About {minutes} min.', {
        count: String(ahead),
        minutes: String(Math.ceil((ahead + 1) / 3)),
      })
    : t('Paying now. It usually takes less than a minute.')

/** One payment, as the mailbox reads it where it also takes a whole list. */
export const bookOf = (id: string, packed: string) => `${id}/${packed}`
/** What it did for each person of a list, or for the one of a payment. The first time, it also learns their escrows. */
export const progressOfBook = async (book: string) => (await ask<BookProgress>('', book, 'groups'))?.progress
/** What each of them delivered, still sealed. */
export const deliveriesOf = async (book: string) => (await ask<{ people: Delivery[][] }>('/deliveries', book, 'groups'))?.progress?.people
/** An email that delivered something, with its files and still closed. */
export const originalOf = async (book: string, fingerprint: string) => {
  try {
    const answer = await fetch(`${SERVER}/groups/originals`, {
      method: 'POST',
      body: `${fingerprint}\n${book}`,
      headers: { 'content-type': 'text/plain' },
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(60_000),
    })
    return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : undefined
  } catch {
    return undefined
  }
}
/**
 * Asks it to send their links to everyone who does not have one. It goes on alone.
 * @param only the ones to write to, if the payer approves
 */
export const sendGroupLinks = async (packed: string, only?: 'receiver') =>
  (await ask('/links', `${only ? `${locale()} ${only}` : locale()}\n${packed}`, 'groups'))?.progress !== undefined
/** Asks it to write again to someone, in the same thread. */
export const remind = async (book: string, who: 'approver' | number) =>
  (await ask('/reminders', `${who}\n${book}`, 'groups'))?.progress !== undefined
/** Once a day, and never before they got their link from it. */
export const canRemind = (letters: number[]) => letters.length === 1 || (letters.length > 1 && Date.now() - letters.at(-1)! > 86_400_000)

let turn = 0
/**
 * Asks again and again while this page is open, and tells it what changed.
 * @param first the first question, if it does something more
 */
export async function watch<Result>(question: () => Promise<Result | undefined>, tell: (answer: Result) => unknown, first = question) {
  const mine = ++turn
  const page = location.hash
  let answer = await first()
  let last = ''
  while (mine === turn && location.hash === page) {
    const now = JSON.stringify(answer ?? {})
    if (answer && now !== last) await tell(answer)
    last = now
    await new Promise(resolve => setTimeout(resolve, 3000))
    if (!document.hidden) answer = (await question()) ?? answer
  }
}
/** Tells the mailbox about an escrow, and tells the page how its emails are going while it is open. */
export const follow = (id: string, packed: string, tell: (heard: BookProgress) => unknown) =>
  watch(() => progressOfBook(bookOf(id, packed)), tell)
export type { BookProgress, Progress }
