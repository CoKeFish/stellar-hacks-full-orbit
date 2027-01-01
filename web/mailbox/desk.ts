import { randomUUID } from 'node:crypto'
import { readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { fingerprintOf, lock, readContent, sealDelivery } from '../src/delivery'
import { signerOf, unpack } from '../src/details'
import { hasSignedBody, keyHash, type SignedEmail } from '../src/mail'
import { aboutOf, concerns, signersOf } from '../src/match'
import { Status } from '../src/stellar'
import { isWork } from '../src/trustless'
import { say } from '../src/words'
import { jobOf, milestoneOf, read, Refused, TryLater } from './emails'
import { feeKeys, inTurn, keepAlive } from './fees'
import { takeReader, tellApprover, tellNews, tellReceiver, toTell } from './letters'
import { line } from './line'
import { outside } from './outside'
import { canPost } from './post'
import { accept, enqueue, follow, forget, heldIn, isReady, progressFor, proofs, reject } from './proofs'
import {
  entries,
  forgetFile,
  keptFor,
  lists,
  log,
  originalOf,
  ORIGINALS,
  save,
  sizeOf,
  withoutAddresses,
  type Entry,
  type List,
} from './store'

// The work of the mailbox: it knows the escrows whose people wrote to it, finds
// the one that each email is about, proves the email and sends the proof. It
// cannot send money anywhere else, because the contract decides who gets paid.

/** One at a time, because each one brings all its files. */
const inDesk = line()
const ROOM = { emails: 20, escrow: 60e6, all: 3e9 }
/** The receiver says that a job is done, with a normal email. Its text and its files are signed too. */
const takeDelivery = (entry: Entry, email: SignedEmail, raw: Uint8Array) =>
  inDesk(async () => {
    const details = unpack(entry.packed!)!
    const record = await outside.readEscrow(entry.id).catch(() => {
      throw new TryLater(say('Stellar Testnet did not answer. Try again.'))
    })
    if (!record || !signersOf(record).receiver.includes(signerOf(email.sender, keyHash(email.modulus), details.code))) {
      throw new Error(say('Its mail service signed it with a different key than the ones in this escrow. Ask the payer for a new one.'))
    }
    if (email.sentAt < Number(record.created_at)) throw new Error(say('This email was sent before the deposit. It needs a newer one.'))
    const milestone = milestoneOf(email.subject, record)
    if (milestone < 0) throw new Error(say('This milestone was already paid or refunded.'))
    const { handed = [] } = entry
    const fingerprint = await fingerprintOf(entry.id, details.code, milestone, email.header)
    if (handed.some(other => other.fingerprint === fingerprint)) return // the same email came twice
    if (!(await hasSignedBody(email.header, raw)))
      throw new Error(
        say('The signature of this email does not cover its text. Send it again, without a program that changes it on the way.'),
      )
    const content = await readContent(raw)
    if (!content.note && !content.files.length) throw new Error(say('This email is empty. Write what you did, or attach your files.'))
    if (
      handed.length >= ROOM.emails ||
      sizeOf(handed.map(other => other.fingerprint)) + raw.length > ROOM.escrow ||
      sizeOf(readdirSync(ORIGINALS)) + raw.length > ROOM.all
    ) {
      throw new Error(say('There is no more room for the files of this job. Send a link to them instead.'))
    }
    writeFileSync(originalOf(fingerprint), await lock(details.code, raw), { mode: 0o600 })
    entry.handed = [...handed, await sealDelivery(entry.id, details.code, milestone, email, content, raw.length)]
    save(entry)
    log(entry, String(milestone), 'delivered')
    // Whoever sent the email does not wait for the rest.
    void recordDeliveries(entry)
    void tellApprover(entry, details, record)
    void tellReceiver(entry, 'delivered')
    void tellNews(keptFor(entry))
  })

const recording = new Set<string>()
/** Leaves on Stellar the fingerprints that are not there yet. */
async function recordDeliveries(entry: Entry) {
  if (recording.has(entry.id)) return
  recording.add(entry.id)
  try {
    for (const delivery of entry.handed ?? []) {
      if (delivery.transaction) continue
      delivery.transaction = await inTurn(async () => outside.writeDown(delivery.fingerprint, await feeKeys()))
      save(entry)
    }
  } catch (reason) {
    log(entry, 'delivery', `not on Stellar yet: ${withoutAddresses(reason)}`)
  }
  recording.delete(entry.id)
}

/** How many escrows an email can reach while its sender waits for the answer. The rest follow. */
const AT_ONCE = 20
/**
 * Anyone can write a link that names someone else. When an email is about many
 * escrows, the ones whose contract does not know its sender take no place, and
 * neither do the ones where it already did its work.
 */
async function stillWaiting(matches: Entry[], email: SignedEmail) {
  if (matches.length <= AT_ONCE) return matches
  // The ones of Trustless Work are not in our contract, and it was asked when the mailbox learned them.
  const ours = matches.filter(({ id }) => !isWork(id))
  const records = await outside.getEscrows(ours.map(({ id }) => id)).catch(() => {
    throw new TryLater(say('Stellar Testnet did not answer. Try again.'))
  })
  const recordOf = new Map(ours.map(({ id }, index) => [id, records[index]]))
  const known = matches.filter(({ id, packed }) => {
    const record = recordOf.get(id)
    return (
      isWork(id) ||
      (record &&
        Object.values(signersOf(record))
          .flat()
          .includes(signerOf(email.sender, keyHash(email.modulus), unpack(packed!)!.code)))
    )
  })
  if (!known.length) return matches.slice(0, AT_ONCE) // each one says why
  return known.filter(({ id, packed }) => {
    const [about, record] = [aboutOf(email, unpack(packed!)!), recordOf.get(id)]
    return !record || (about === 'wallet' ? email.sentAt > Number(record.named_at) : record.outcomes[Number(about)].status === Status.Open)
  })
}

/** An email that says nothing about its escrow: it goes to every one that waits for it. */
export async function receive(raw: Uint8Array) {
  const email = await read(raw)
  const matches = [...entries.values()].filter(({ packed }) => packed && concerns(email, unpack(packed)!))
  if (!matches.length) {
    if (await takeReader(email)) return
    const entry = jobOf(email, raw, entries.values())
    if (entry) return takeDelivery(entry, email, raw)
    throw new Error(
      'No escrow of Postpaid waits for this email. Send it from the address that the payer wrote, and do not change its subject.',
    )
  }
  const waiting = await stillWaiting(matches, email)
  const [first, rest] = [waiting.slice(0, AT_ONCE), waiting.slice(AT_ONCE)]
  const answers = await Promise.allSettled(first.map(entry => accept(entry, email, raw)))
  // Its sender gets the reason from their mail service, and whoever looks at the page sees it there.
  for (const [index, answer] of answers.entries()) {
    if (answer.status === 'rejected' && answer.reason instanceof Refused) reject(first[index], email, answer.reason.message)
  }
  const refused = answers.filter(answer => answer.status === 'rejected')
  // Their mail service sends it again, and the escrows that already took it do not mind.
  const later = refused.find(({ reason }) => reason instanceof TryLater)
  if (later) throw later.reason
  for (const entry of rest) follow(entry, email, raw)
  if (refused.length && !rest.length && refused.length === answers.length) throw refused[0].reason
}

/** An email for one escrow. Fails with the reason if it cannot do anything there. */
export async function receiveFor(id: string, raw: Uint8Array) {
  const entry = entries.get(id)
  if (!entry?.packed) throw new TryLater('This escrow is not known here.')
  const email = await read(raw)
  const details = unpack(entry.packed)!
  if (!concerns(email, details) && email.sender.toLowerCase() === details.receiver?.email) await takeDelivery(entry, email, raw)
  else await accept(entry, email, raw)
  return progressFor(entry)
}

/** The list of several payments, when nothing is left to pay in any of them. */
function forgetList(list: List) {
  if (toTell.has(list) || [...entries.values()].some(entry => entry.list === list.id && entry.packed)) return
  lists.delete(list.id)
  forgetFile(list)
}
/** Many escrows end without this mailbox: with a refund, or paid from a browser. */
async function sweep() {
  // A date can come close without anyone doing anything.
  for (const kept of [...lists.values(), ...entries.values()]) await tellNews(kept)
  for (const entry of entries.values()) {
    if (!entry.packed || Object.values(entry.progress).some(({ state }) => state === 'queued' || state === 'proving')) continue
    await forget(entry)
    if (!entry.packed) save(entry)
  }
  for (const list of lists.values()) forgetList(list)
  await keepAlive([...entries.values()].filter(({ packed }) => packed)).catch(reason => console.log(`rent: ${withoutAddresses(reason)}`))
  const old = Date.now() - 90 * 86_400_000
  for (const name of readdirSync(ORIGINALS)) if (statSync(originalOf(name)).mtimeMs < old) unlinkSync(originalOf(name))
}
setInterval(sweep, 3_600_000).unref()

// The receiver may have done it without this mailbox.
setInterval(async () => {
  for (const entry of entries.values()) {
    for (const about of heldIn(entry)) {
      // An email that is no longer good goes too, to say so.
      if ((await isReady(entry, about).catch(reason => reason instanceof Refused)) && entry.progress[about].state === 'held')
        enqueue(entry, about)
    }
    await recordDeliveries(entry)
  }
  for (const kept of toTell) await tellNews(kept)
}, 60_000).unref()

/** Goes on with what was waiting when it stopped. */
export function resume() {
  for (const entry of entries.values()) {
    for (const [about, { state }] of Object.entries(entry.progress)) {
      if ((state === 'queued' || state === 'proving') && entry.emails[about]) enqueue(entry, about)
    }
  }
  sweep()
}
export const status = () => ({ escrows: entries.size, waiting: proofs.count(), run: RUN, links: canPost })
const RUN = randomUUID().slice(0, 8)
