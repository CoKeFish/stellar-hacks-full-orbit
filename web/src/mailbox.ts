import type { Progress } from '../mailbox/desk'
import type { Details } from './details'
import { t, translate } from './i18n'

// The mailbox of Postpaid: people write to it, and it proves their emails and
// sends the proofs, so nobody downloads anything. The app also works without
// it: then the proof is made in this browser, from the file of the email.

/** Empty to do without it. */
const SERVER: string = import.meta.env.VITE_MAILBOX_URL ?? 'https://postpaid.suchima.com'
/** Where people send their emails. */
export const MAILBOX = SERVER ? `pay@${new URL(SERVER).hostname}` : undefined

/** The email that releases a milestone. The receiver gets a copy, so everyone keeps the record. */
export const approvalEmail = ({ name, receiver }: Details, subject: string) => ({
  to: MAILBOX ?? receiver?.email, cc: MAILBOX && receiver?.email, subject, body: t('I approve “{name}”.', { name }),
})

/** Asks someone for that email. Their link opens it already written. */
export const approvalDraft = ({ name }: Details, link: string) => ({
  subject: t('Can you approve “{name}”?', { name }),
  body: t('When it is done, approve the payment of “{name}” here. It is only one email:', { name }) + `\n\n${link}`,
})

type Answer = { progress?: Progress, problem?: string }
/** Undefined when it does not answer. */
async function ask(path: string, body?: BodyInit): Promise<Answer | undefined> {
  if (!SERVER) return undefined
  try {
    const response = await fetch(`${SERVER}/escrows/${path}`, {
      ...body !== undefined && { method: 'POST', body, headers: { 'content-type': 'text/plain' } },
      referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20_000),
    })
    const answer = await response.json()
    return response.ok ? { progress: answer } : response.status === 422 ? { problem: answer.problem } : undefined
  } catch {
    return undefined
  }
}

/**
 * Hands in an email from this page. Only its headers leave the browser.
 * @returns undefined if the mailbox does not answer. Fails with its reason if it refuses the email.
 */
export async function handIn(id: string, packed: string, raw: Uint8Array) {
  if (!(await ask(id, packed))?.progress) return undefined // it may not know this escrow yet
  const text = Array.from(raw.subarray(0, 100_000), byte => String.fromCharCode(byte)).join('')
  const end = text.search(/\r?\n\r?\n/)
  const answer = await ask(`${id}/emails`, new Blob([raw.slice(0, end < 0 ? 100_000 : end + 4)]))
  if (answer?.problem) throw new Error(translate(answer.problem))
  return answer?.progress
}

/** What it did for an escrow, if it knows it. */
export const progressOf = async (id: string) => (await ask(id))?.progress

let turn = 0
/** Tells the mailbox about an escrow, and tells the page how its emails are going while it is open. */
export async function follow(id: string, packed: string, tell: (progress: Progress) => unknown) {
  const mine = ++turn
  const page = location.hash
  let answer = await ask(id, packed)
  let last = ''
  while (mine === turn && location.hash === page) {
    const now = JSON.stringify(answer?.progress ?? {})
    if (answer?.progress && now !== last) await tell(answer.progress)
    last = now
    await new Promise(resolve => setTimeout(resolve, 3000))
    if (!document.hidden) answer = await ask(id) ?? answer
  }
}
export type { Progress }
