import { unpack } from '../src/details'
import { bodyStart, decodeWords, readEmail, type SignedEmail } from '../src/mail'
import { Status, type Record as Escrow } from '../src/stellar'
import { say } from '../src/words'
import type { Entry } from './store'

// What an email says on its own, without asking Stellar or the disk.

/** Where people write. */
export const ADDRESS = `pay@${process.env.MAIL_HOST ?? 'localhost'}`

/** The problem is of the moment and not of the email: it can be sent again. */
export class TryLater extends Error {}
/** The contract said no, and it would say it again. */
export class Refused extends Error {}

export const signedHeaders = (raw: Uint8Array) => Buffer.from(raw.subarray(0, bodyStart(raw))).toString('latin1')
export const bytes = (headers: string) => Uint8Array.from(Buffer.from(headers, 'latin1'))

export async function read(raw: Uint8Array) {
  try {
    return await readEmail(raw.subarray(0, bodyStart(raw)))
  } catch (reason) {
    if (reason instanceof Error && reason.message.startsWith('Could not look up')) throw new TryLater(reason.message)
    throw reason
  }
}

/** The milestone that the subject names, or the first one that waits. */
export function milestoneOf(subject: string, { outcomes }: Escrow) {
  const [, number] = decodeWords(subject).match(/(?:milestone|hito) (\d+)$/i) ?? []
  const isOpen = (index: number) => outcomes[index]?.status === Status.Open
  return number ? (isOpen(Number(number) - 1) ? Number(number) - 1 : -1) : outcomes.findIndex((_, index) => isOpen(index))
}

const headerIn = (raw: Uint8Array, name: string) =>
  signedHeaders(raw)
    .replace(/\r?\n(?=[ \t])/g, '')
    .split(/\r?\n/)
    .filter(line => line.toLowerCase().startsWith(`${name}:`))
    .map(line => line.slice(name.length + 1).trim())
    .join(' ')
/** Many people do not write the accents. */
const simple = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase()
/**
 * The payment that an email of a receiver is about: the one of the thread that
 * they answer, the one that the subject names, or the only one that they have.
 */
export function jobOf(email: SignedEmail, raw: Uint8Array, entries: Iterable<Entry>) {
  const theirs = [...entries].filter(({ packed }) => packed && unpack(packed)!.receiver?.email === email.sender.toLowerCase())
  // An answer that nobody wrote, such as the one of someone on vacation, delivers nothing.
  if (
    !theirs.length ||
    /^auto-/i.test(headerIn(raw, 'auto-submitted')) ||
    headerIn(raw, 'x-autoreply') ||
    /bulk|auto_reply/i.test(headerIn(raw, 'precedence'))
  )
    return undefined
  if (![headerIn(raw, 'to'), headerIn(raw, 'cc')].some(people => people.toLowerCase().includes(ADDRESS)))
    throw new Error(say('Write this email to {mailbox}. Someone else sent it here.', { mailbox: ADDRESS }))
  const [thread, subject] = [headerIn(raw, 'references') + headerIn(raw, 'in-reply-to'), simple(decodeWords(email.subject))]
  // “Logo” is also in “Logo design”: the longest name is the one that they wrote.
  const nameOf = ({ packed }: Entry) => simple(unpack(packed!)!.name)
  const named = theirs.filter(entry => nameOf(entry) && subject.includes(nameOf(entry)))
  const longest = Math.max(...named.map(entry => nameOf(entry).length))
  const found = [
    theirs.filter(({ id }) => thread.includes(`${id}.receiver`)),
    named.filter(entry => nameOf(entry).length === longest),
    theirs,
  ].find(some => some.length)!
  if (found.length > 1)
    throw new Error(
      say(
        'You have several payments, and this email does not say which one it is about. Answer the email that Postpaid sent you about it.',
      ),
    )
  return found[0]
}
