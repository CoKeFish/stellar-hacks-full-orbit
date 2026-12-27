import { createTransport } from 'nodemailer'
import type { Details, Person } from '../src/details'
import { es } from '../src/es'
import { letterToApprover, letterToReceiver, type Tell } from '../src/letters'
import { currencyOf } from '../src/money'
import type { Record } from '../src/stellar'
import { fill } from '../src/words'

// Sends each person of an escrow their link, so the payer does not have to. It
// needs an account in a mail service: without one, the app offers the payer an
// email that is already written.
const { MAIL_RELAY, MAIL_FROM, APP_URL = 'https://postpaid-stellar.vercel.app' } = process.env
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

/** @returns if it left. Fails if the mail service does not take it. */
export async function post(who: 'receiver' | 'approver', person: Person, id: string, packed: string, { name }: Details, { escrow }: Record, language: string) {
  if (!relay || !countsFor(person.email)) return false
  const spanish = language === 'es'
  const tell: Tell = (text, ...[values]) => fill(spanish ? es[text] : text, values)
  const total = Number(escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n)) / 1e7
  const amount = `${total.toLocaleString(spanish ? 'es' : 'en', { maximumFractionDigits: 7 })} ${currencyOf(escrow.token) ?? tell('of an unknown token')}`
  const about = { amount, name: isPlain(name) ? name : tell('Payment of {amount}', { amount }) }
  const link = `${APP_URL}/#/${who === 'receiver' ? 'escrow' : 'approve'}/${id}/${packed}`
  const { subject, text } = (who === 'receiver' ? letterToReceiver : letterToApprover)(tell, about)
  const button = who === 'receiver' ? tell('Get the money') : tell('See it and approve')
  const footer = tell('Someone wrote your address in Postpaid, which holds payments until an email approves them. If you do not expect this, ignore it. It runs on Stellar Testnet: its money has no value.')
  await relay.sendMail({
    from: MAIL_FROM, to: person.email, subject, headers: { 'Auto-Submitted': 'auto-generated' },
    text: `${text}\n\n${link}\n\n${footer}`,
    html: `<div style="max-width:520px;margin:0 auto;padding:24px;font:17px/1.5 system-ui,sans-serif;color:#14294a"><p style="font-size:26px;font-weight:700;margin:0 0 12px">${escape(who === 'receiver' ? subject : about.name)}</p><p style="margin:0 0 22px">${escape(text)}</p><p style="margin:0 0 30px"><a href="${escape(link)}" style="display:inline-block;padding:13px 26px;border-radius:6px;background:#174ebf;color:#fff;font-weight:600;text-decoration:none">${escape(button)}</a></p><p style="margin:0;font-size:14px;color:#51617a">${escape(footer)}</p></div>`,
  })
  return true
}
