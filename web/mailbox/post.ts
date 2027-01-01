import { createTransport } from 'nodemailer'
import type { Details, Person } from '../src/details'
import { es } from '../src/es'
import type { Group } from '../src/group'
import {
  deliveredToApprover,
  howToDeliver,
  letterToApprover,
  letterToGroupApprover,
  letterToReceiver,
  newsLetter,
  newsLine,
  reminderToApprover,
  reminderToReceiver,
  type Tell,
} from '../src/letters'
import { currencyOf } from '../src/money'
import type { Fact } from '../src/news'
import type { Record } from '../src/stellar'
import { fill } from '../src/words'

// Sends each person of an escrow their link, so the payer does not have to. It
// needs an account in a mail service: without one, the app offers the payer an
// email that is already written.
const { MAIL_RELAY, MAIL_FROM = '' } = process.env
export const APP_URL = process.env.APP_URL ?? 'https://postpaid-stellar.vercel.app'
const relay = MAIL_RELAY && MAIL_FROM ? createTransport(MAIL_RELAY) : undefined
export const canPost = relay !== undefined

// Deposits on testnet are free, so nobody should be able to use this to bother people.
const MOST = { person: 5, all: 80 }
let today = { day: '', all: 0, people: new Map<string, number>() }
function countsFor(address: string) {
  const day = new Date().toISOString().slice(0, 10)
  if (today.day !== day) today = { day, all: 0, people: new Map() }
  const sent = today.people.get(address) ?? 0
  if (sent >= MOST.person || today.all >= MOST.all) return false
  today.people.set(address, sent + 1)
  today.all++
  return true
}

const escape = (text: string) => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)
/** The payer writes the name of the job, and it must not carry a link of its own. */
const isPlain = (name: string) => name.length <= 60 && !/[\r\n<>]|:\/\/|\w\.\w{2,}|@/.test(name)

const tellIn =
  (language: string): Tell =>
  (text, ...[values]) =>
    fill(language === 'es' ? es[text] : text, values)
const amountOf = ({ escrow }: Record, language: string, only?: number) => {
  const total =
    Number(escrow.milestones.reduce((sum, { amount }, index) => (only === undefined || only === index ? sum + amount : sum), 0n)) / 1e7
  return `${total.toLocaleString(language, { maximumFractionDigits: 7 })} ${currencyOf(escrow.token) ?? tellIn(language)('of an unknown token')}`
}

type Notice = {
  subject: string
  title: string
  text: string
  button: string
  link: string
  lines?: string[]
  /** The email that stops these ones, for whoever asked for them. */
  stop?: string
}
export function noticeFor(
  who: 'receiver' | 'approver',
  {
    id,
    packed,
    details,
    record,
    language,
    again,
  }: { id: string; packed: string; details: Details; record: Record; language: string; again: boolean },
): Notice {
  const tell = tellIn(language)
  const amount = amountOf(record, language)
  const about = { amount, name: isPlain(details.name) ? details.name : tell('Payment of {amount}', { amount }) }
  const { subject, text } = (who === 'receiver' ? letterToReceiver : letterToApprover)(tell, about)
  return {
    subject,
    link: `${APP_URL}/#/${who === 'receiver' ? 'escrow' : 'approve'}/${id}/${packed}`,
    title: who === 'receiver' ? subject : about.name,
    text: again ? (who === 'receiver' ? reminderToReceiver : reminderToApprover)(tell, about) : text,
    button: who === 'receiver' ? tell('Get the money') : tell('See it and approve'),
  }
}
export function noticeForGroup({ name: written, people }: Group, id: string, packed: string, language: string, again: boolean): Notice {
  const tell = tellIn(language)
  const name = isPlain(written) ? written : tell('Payments to {count} people', { count: String(people.length) })
  const { subject, text } = letterToGroupApprover(tell, { name, count: people.length })
  return {
    subject,
    title: name,
    text: again ? reminderToApprover(tell, { name }) : text,
    button: tell('See them and approve'),
    link: `${APP_URL}/#/approvals/${id}/${packed}`,
  }
}

/** The same letters for whoever approves, when there is something to look at. */
export function noticeOfDelivery(notice: Notice, details: Details, language: string): Notice {
  const tell = tellIn(language)
  return {
    ...notice,
    text: deliveredToApprover(tell, { name: isPlain(details.name) ? details.name : notice.title, person: details.receiver!.email }),
    button: tell('See what they delivered'),
  }
}

/** What the receiver does when the job is done, and later that it arrived. The answer to these letters is the delivery. */
export function noticeToDeliver(what: 'ready' | 'delivered', about: Parameters<typeof noticeFor>[1]): Notice {
  const tell = tellIn(about.language)
  const notice = noticeFor('receiver', about)
  const { name, approver } = about.details
  return {
    ...notice,
    ...howToDeliver(tell, what, { name: isPlain(name) ? name : notice.title, person: approver.email }),
    button: tell('See the payment'),
  }
}

/** The payer chose the last second of a day, wherever they live. */
const dayOf = (seconds: bigint, language: string) =>
  new Date((Number(seconds) - 43_200) * 1000).toLocaleDateString(language, { timeZone: 'UTC', month: 'long', day: 'numeric' })
export type News = { fact: Fact; record: Record; person: string; job: string }
/** @param news empty in the first one, which only says what comes next */
export function noticeOfNews(written: string, news: News[], link: string, stop: string, language: string): Notice {
  const tell = tellIn(language)
  const { subject, first, text } = newsLetter(tell, { name: isPlain(written) ? written : 'Postpaid' })
  return {
    subject,
    title: subject,
    text: news.length ? text : first,
    link,
    button: tell('See the follow-up'),
    stop,
    lines: news.map(({ fact: { kind, milestone }, record, person, job }) =>
      newsLine(tell, kind, {
        person: isPlain(person) || isAddress(person) ? person : tell('the receiver'),
        job: isPlain(job) ? job : tell('Milestone {number}', { number: String(milestone + 1) }),
        amount: amountOf(record, language, milestone),
        date: dayOf(record.escrow.milestones[milestone].email_by, language),
      }),
    ),
  }
}
const isAddress = (text: string) => /^[^\s@<>]+@[^\s@<>]+$/.test(text)

/**
 * The emails to one person about the same escrow go in one thread. Every one
 * names the same root, which no email has: some mail services change the
 * Message-ID of what they send, and then the first one could not be the root.
 */
export type Thread = {
  root: string
  again: boolean
  /** The other person of the escrow, or this mailbox if the answer is a delivery. */ replyTo?: string
}
const HOST = MAIL_FROM.match(/@([\w.-]+)/)?.[1] ?? 'localhost'
function headersOf({ root, again, replyTo }: Thread) {
  const [top, first] = [`<${root}@${HOST}>`, `<${root}.1@${HOST}>`]
  return {
    ...(again
      ? { messageId: `<${root}.${Date.now()}@${HOST}>`, inReplyTo: first, references: [top, first] }
      : { messageId: first, references: [top] }),
    ...(replyTo && { replyTo }),
  }
}

/** Mail apps ignore the styles of a page, so each part carries its own. */
function htmlOf(
  {
    title,
    text,
    lines,
    button,
    link,
    stop,
    footer,
  }: Required<Pick<Notice, 'title' | 'text' | 'lines' | 'button' | 'link'>> & Pick<Notice, 'stop'> & { footer: string },
  tell: Tell,
) {
  const part = (tag: string, style: string, html: string) => `<${tag} style="${style}">${html}</${tag}>`
  const linkTo = (address: string, style: string, words: string) => `<a href="${escape(address)}" style="${style}">${escape(words)}</a>`
  return part(
    'div',
    'max-width:520px;margin:0 auto;padding:24px;font:17px/1.5 system-ui,sans-serif;color:#14294a',
    [
      part('p', 'font-size:26px;font-weight:700;margin:0 0 12px', escape(title)),
      part('p', 'margin:0 0 22px', escape(text)),
      lines.length
        ? part('ul', 'margin:0 0 22px;padding-left:20px', lines.map(line => part('li', 'margin:0 0 8px', escape(line))).join(''))
        : '',
      part(
        'p',
        'margin:0 0 30px',
        linkTo(
          link,
          'display:inline-block;padding:13px 26px;border-radius:6px;background:#174ebf;color:#fff;font-weight:600;text-decoration:none',
          button,
        ),
      ),
      part(
        'p',
        'margin:0;font-size:14px;color:#51617a',
        escape(footer) + (stop ? ` ${linkTo(stop, 'color:#174ebf', tell('Stop these emails'))}` : ''),
      ),
    ].join(''),
  )
}

/** @returns if it left. Fails if the mail service does not take it. */
export async function post(
  person: Pick<Person, 'email'>,
  { subject, title, text, button, link, lines = [], stop }: Notice,
  thread: Thread,
  language: string,
) {
  if (!relay || !countsFor(person.email)) return false
  const tell = tellIn(language)
  const footer = stop
    ? tell('You asked for these emails. Postpaid runs on Stellar Testnet: its money has no value.')
    : tell(
        'Someone wrote your address in Postpaid, which holds payments until an email approves them. If you do not expect this, ignore it. It runs on Stellar Testnet: its money has no value.',
      )
  await relay.sendMail({
    from: MAIL_FROM,
    to: person.email,
    subject: thread.again ? `Re: ${subject}` : subject,
    headers: { 'Auto-Submitted': 'auto-generated', ...(stop && { 'List-Unsubscribe': `<${stop}>` }) },
    ...headersOf(thread),
    text: [text, ...lines.map(line => `- ${line}`), link, footer, ...(stop ? [`${tell('Stop these emails')}: ${stop}`] : [])].join('\n\n'),
    html: htmlOf({ title, text, lines, button, link, stop, footer }, tell),
  })
  return true
}
