import { Keypair } from '@stellar/stellar-sdk/base'
import { Server } from '@stellar/stellar-sdk/rpc'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import flight from '../../circuits/fixtures/flight.claim.json' with { type: 'json' }
import flightEmail from '../../circuits/fixtures/flight.eml?raw'
import { encodeProof } from '../../circuits/lib/proof.ts'
import { pack, unpack, type Details } from '../src/details'
import { detailsOf, idOf, unpackGroup, type Group } from '../src/group'
import { circuitInput, isSimulated, nullifierOf, readEmail, type SignedEmail } from '../src/mail'
import { aboutOf, concerns, fits, keysIn, purposeOf, reasonOf, signersOf } from '../src/match'
import { say } from '../src/words'
import { checkEmail, claimantSignal, Failure, failureOf, getEscrows, NETWORK, sendEmail, Status, type EncodedProof, type Record as Escrow, type Wallet } from '../src/stellar'
import { approveWork, isWork, readEscrow } from '../src/trustless'
import { canPost, noticeFor, noticeForGroup, post } from './post'
import { prove } from './prover'

// The work of the mailbox: it knows the escrows whose people wrote to it, finds
// the one that each email is about, proves the email and sends the proof. It
// cannot send money anywhere else, because the contract decides who gets paid.

const DATA = process.env.DATA_DIR ?? './data'
const ESCROWS = join(DATA, 'escrows')
const CHOICES = join(DATA, 'choices')
for (const folder of [ESCROWS, CHOICES]) mkdirSync(folder, { recursive: true })

export type Job = {
  /** Held: an approval that arrived before the receiver had a wallet for the money. */
  state: 'queued' | 'proving' | 'held' | 'done' | 'failed'
  transaction?: string
  /** Never says who or what: anyone can ask for it. */
  problem?: string
}
/** The last email about the wallet, and the last one about each milestone. */
export type Progress = { [about: string]: Job }
/** For whoever has the link of several payments. The moments are when each letter left. */
export type GroupProgress = {
  people: { progress: Progress, letters: number[] }[]
  approver: number[]
  /** It is writing to them now. */
  sending: boolean
}
type Who = 'receiver' | 'approver'
type Entry = {
  id: string
  progress: Progress
  /** The private part of the link. Forgotten when there is nothing left to pay. */
  packed?: string
  /** Who already got their link from here. */
  told?: Who[]
  /** When, and in which language. The second letter to someone is a reminder in the same thread. */
  letters?: { [who in Who]?: number[] }
  language?: string
  /** The headers of the emails that still wait. */
  emails: { [about: string]: string }
}

/** The problem is of the moment and not of the email: it can be sent again. */
export class TryLater extends Error {}
/** The contract said no, and it would say it again. */
class Refused extends Error {}

const entries = new Map<string, Entry>()
for (const file of readdirSync(ESCROWS)) {
  if (!file.endsWith('.json')) continue
  const entry: Entry = JSON.parse(readFileSync(join(ESCROWS, file), 'utf8'))
  entries.set(entry.id, entry)
}
function save(entry: Entry) {
  const path = join(ESCROWS, `${entry.id}.json`)
  writeFileSync(path + '.new', JSON.stringify(entry), { mode: 0o600 })
  renameSync(path + '.new', path)
}
const withoutAddresses = (reason: unknown) => (reason instanceof Error ? reason.message : JSON.stringify(reason) ?? '').replace(/\S+@\S+/g, '(address)').slice(0, 200)
const log = (entry: Entry, about: string, words: string) => console.log(`${entry.id.slice(0, 8)} ${about}: ${words}`)

export const progressOf = (id: string) => entries.get(id)?.progress

/** Learns the private part of an escrow, if it is true. */
export async function register(id: string, packed: string): Promise<Progress | undefined> {
  const known = entries.get(id)
  if (known) return known.progress
  const details = unpack(packed)
  const record = details && await readEscrow(id)
  if (!record || !fits(details, record)) return undefined
  if (learn(id, packed, record)) await recall(id, details, record)
  return entries.get(id)?.progress ?? {}
}
/** @returns if it is new. Two pages can ask at once, and an escrow that ended waits for nothing. */
function learn(id: string, packed: string, { outcomes }: Escrow) {
  if (entries.has(id) || outcomes.every(({ status }) => status !== Status.Open)) return false
  const entry: Entry = { id, progress: {}, packed, emails: {} }
  entries.set(id, entry)
  save(entry)
  return true
}

/** The last email with which someone chose a wallet. */
const choiceOf = (address: string) => join(CHOICES, createHash('sha256').update(address.toLowerCase()).digest('hex'))
function lastChoice(address: string): { sentAt: number, headers: string } | undefined {
  const path = choiceOf(address)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}
function keepChoice({ sender, sentAt, keyName }: SignedEmail, headers: string) {
  // The simulated people of the demo are the same for everybody, so only the tests keep theirs.
  if (isSimulated(keyName) && !process.env.KEEP_SIMULATED || (lastChoice(sender)?.sentAt ?? 0) >= sentAt) return
  writeFileSync(choiceOf(sender), JSON.stringify({ sentAt, headers }), { mode: 0o600 })
}
/** That email is good for every escrow, so nobody has to choose again in the next one. */
async function recall(id: string, { receiver }: Details, { wallet }: Escrow) {
  const choice = receiver && !wallet ? lastChoice(receiver.email) : undefined
  if (!choice) return
  const entry = entries.get(id)!
  // If their mail service changed its keys, they choose again.
  const raw = bytes(choice.headers)
  await read(raw).then(email => accept(entry, email, raw)).catch(reason => log(entry, 'wallet', `the last choice of the receiver does not work here: ${withoutAddresses(reason)}`))
}

const languageOf = (text: string) => text === 'es' ? 'es' : 'en'
/** The answer to a letter goes to the other person, not to this mailbox. */
const other = (who: Who, { approver, receiver }: Details) => (who === 'receiver' ? approver : receiver)?.email
/** Anyone can write another address in a link, but not in the escrow. */
const isReal = async (who: Who, details: Details, record: Escrow) => {
  const person = details[who]!
  return !person.keys.some(isSimulated) && (await keysIn(person, signersOf(record)[who], details.code)).length > 0
}
/** Writes to someone about one escrow or several, and writes down in all of them that it did. */
async function writeTo(who: Who, about: Entry[], send: () => Promise<boolean>) {
  const now = Date.now()
  const before = about.map(({ told = [], letters }) => ({ told, letters }))
  for (const entry of about) { // before it leaves: two pages can ask at once
    entry.told = [...new Set([...entry.told ?? [], who])]
    entry.letters = { ...entry.letters, [who]: [...entry.letters?.[who] ?? [], now] }
  }
  const left = await send().catch(reason => {
    log(about[0], who, `the letter did not leave: ${withoutAddresses(reason)}`)
    return false
  })
  if (!left) for (const [index, entry] of about.entries()) Object.assign(entry, before[index])
  about.forEach(save)
  return left
}
const A_DAY = 86_400_000
/** They got their link, and no reminder in a day. */
const canRemind = (who: Who, { letters }: Entry) => {
  const sent = letters?.[who] ?? []
  return sent.length === 1 || sent.length > 1 && Date.now() - sent.at(-1)! > A_DAY
}

/**
 * Sends each person their link, once.
 * @param request the language and, if the payer is the other person, the only one to write to: `es receiver`
 * @returns false if someone did not get it
 */
export async function sendLinks(id: string, request: string) {
  const [language, only] = request.split(' ')
  const entry = entries.get(id)
  if (!canPost || !entry?.packed) return false
  const details = unpack(entry.packed)!
  const record = await readEscrow(id)
  if (!record) return false
  entry.language ??= languageOf(language)
  let all = true
  for (const who of ['receiver', 'approver'] as const) {
    if (!details[who] || only && who !== only || entry.told?.includes(who)) continue
    all = await writeTo(who, [entry], () => sendLetter(who, entry, details, record, false)) && all
  }
  return all
}
async function sendLetter(who: Who, { id, packed = '', language = 'en' }: Entry, details: Details, record: Escrow, again: boolean) {
  return await isReal(who, details, record)
    && post(details[who]!, noticeFor(who, { id, packed, details, record, language, again }), { root: `${id}.${who}`, again, replyTo: other(who, details) }, language)
}

/** The escrows of several payments, if the link is about them. Learns the ones that it does not know. */
async function openGroup(packed: string): Promise<{ group: Group, known: (Entry | undefined)[] } | undefined> {
  const group = unpackGroup(packed)
  if (!group) return undefined
  const all = group.people.map(({ id }, index) => ({ id, details: detailsOf(group, index) }))
  const links = all.map(({ details }) => pack(details))
  const unknown = all.filter(({ id }) => !entries.has(id))
  if (unknown.length) {
    const records = await getEscrows(unknown.map(({ id }) => id))
    if (!unknown.every(({ details }, index) => records[index] && fits(details, records[index]))) return undefined
    const news = unknown.flatMap(({ id, details }, index) => learn(id, pack(details), records[index]!) ? [{ id, details, record: records[index]! }] : [])
    // Whoever asks does not wait for this, and the network gets one question at a time.
    void (async () => { for (const { id, details, record } of news) await recall(id, details, record) })()
  }
  const known = group.people.map(({ id }) => entries.get(id))
  return known.every((entry, index) => !entry?.packed || entry.packed === links[index]) ? { group, known } : undefined
}

/** The groups whose people are getting their letters now. */
const sending = new Set<string>()
export async function progressOfGroup(packed: string): Promise<GroupProgress | undefined> {
  const opened = await openGroup(packed)
  return opened && {
    people: opened.known.map(entry => ({ progress: entry?.progress ?? {}, letters: entry?.letters?.receiver ?? [] })),
    approver: opened.known.find(entry => entry?.letters?.approver)?.letters!.approver ?? [], sending: sending.has(idOf(opened.group)),
  }
}

async function sendToApprover(group: Group, packed: string, about: Entry[], again: boolean) {
  const [{ id, language = 'en' }] = about
  const details = unpack(about[0].packed!)!
  const record = await readEscrow(id)
  return !!record && await isReal('approver', details, record)
    && post(group.approver, noticeForGroup(group, idOf(group), packed, language, again), { root: `${idOf(group)}.approver`, again }, language)
}
/**
 * Each person gets their link, and whoever approves only one for all of them.
 * It takes a while with many people, so nobody waits for it here.
 * @param request as for one escrow, and the private part of the link on the second line
 */
export async function sendGroupLinks(request: string) {
  const [first, packed = ''] = request.split('\n')
  const [language, only] = first.split(' ')
  const opened = canPost ? await openGroup(packed) : undefined
  const about = opened?.known.filter(entry => entry?.packed !== undefined) as Entry[] | undefined
  if (!opened || !about?.length) return false
  const id = idOf(opened.group)
  if (sending.has(id)) return true
  sending.add(id)
  void (async () => {
    // First whoever approves: they are the one who moves the money of everyone.
    for (const entry of about) entry.language ??= languageOf(language)
    if (only !== 'receiver' && !about.some(({ told }) => told?.includes('approver'))) await writeTo('approver', about, () => sendToApprover(opened.group, packed, about, false))
    for (const entry of about) await sendLinks(entry.id, `${language} receiver`)
  })().catch(reason => log(about[0], 'letters', withoutAddresses(reason))).finally(() => sending.delete(id))
  return true
}
/** @param request whoever approves or the number of a person, and the private part of the link on the second line */
export async function remind(request: string) {
  const [who, packed = ''] = request.split('\n')
  const opened = canPost ? await openGroup(packed) : undefined
  if (!opened) return false
  if (who === 'approver') {
    const about = opened.known.filter(entry => entry?.packed !== undefined) as Entry[]
    return about.length > 0 && about.every(entry => canRemind('approver', entry)) && writeTo('approver', about, () => sendToApprover(opened.group, packed, about, true))
  }
  const entry = /^\d+$/.test(who) ? opened.known[Number(who)] : undefined
  if (!entry?.packed || !canRemind('receiver', entry)) return false
  const record = await readEscrow(entry.id)
  // Whoever has a wallet only waits.
  return !!record && !record.wallet && writeTo('receiver', [entry], () => sendLetter('receiver', entry, unpack(entry.packed!)!, record, true))
}

const signedHeaders = (raw: Uint8Array) => {
  const text = Buffer.from(raw).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return end < 0 ? text : text.slice(0, end) + '\r\n\r\n'
}
const bytes = (headers: string) => Uint8Array.from(Buffer.from(headers, 'latin1'))

async function read(raw: Uint8Array) {
  try {
    return await readEmail(raw)
  } catch (reason) {
    if (reason instanceof Error && /^Could not look up/.test(reason.message)) throw new TryLater(reason.message)
    throw reason
  }
}

/** An email that says nothing about its escrow: it goes to every one that waits for it. */
export async function receive(raw: Uint8Array) {
  const email = await read(raw)
  const matches = [...entries.values()].filter(({ packed }) => packed && concerns(email, unpack(packed)!)).slice(0, 20)
  if (!matches.length) {
    throw new Error('No escrow of Postpaid waits for this email. Send it from the address that the payer wrote, and do not change its subject.')
  }
  const answers = await Promise.allSettled(matches.map(entry => accept(entry, email, raw)))
  // Its sender gets the reason from their mail service, and whoever looks at the page sees it there.
  for (const [index, answer] of answers.entries()) {
    if (answer.status === 'rejected' && answer.reason instanceof Refused) reject(matches[index], email, answer.reason.message)
  }
  const refused = answers.filter(answer => answer.status === 'rejected')
  // Their mail service sends it again, and the escrows that already took it do not mind.
  const later = refused.find(({ reason }) => reason instanceof TryLater)
  if (later || refused.length === answers.length) throw (later ?? refused[0]).reason
}

function reject(entry: Entry, email: SignedEmail, problem: string) {
  const about = aboutOf(email, unpack(entry.packed!)!)
  log(entry, about, `refused: ${problem}`)
  // An email that came before may have done it already.
  if ((entry.progress[about]?.state ?? 'failed') !== 'failed') return
  entry.progress[about] = { state: 'failed', problem }
  save(entry)
}

/** An email for one escrow. Fails with the reason if it cannot do anything there. */
export async function receiveFor(id: string, raw: Uint8Array) {
  const entry = entries.get(id)
  if (!entry?.packed) throw new TryLater('This escrow is not known here.')
  await accept(entry, await read(raw), raw)
  return entry.progress
}

const MAX_WAITING = 50
async function accept(entry: Entry, email: SignedEmail, raw: Uint8Array) {
  const { about, claimant } = await check(entry, email)
  const now = entry.progress[about]?.state
  if (now === 'queued' || now === 'proving') return
  if (queue.length >= MAX_WAITING) throw new TryLater(say('Too many emails are waiting. Try again in a few minutes.'))
  entry.emails[about] = signedHeaders(raw)
  if (claimant) enqueue(entry, about)
  else hold(entry, about)
}
function hold(entry: Entry, about: string) {
  entry.progress[about] = { state: 'held' }
  save(entry)
  log(entry, about, 'held until the receiver has a wallet for it')
}

/** What an email does in its escrow, and how. Asks the contract if it would accept it, before spending time on a proof. */
async function check(entry: Entry, email: SignedEmail) {
  const details = unpack(entry.packed!)!
  const record = await readEscrow(entry.id).catch(() => { throw new TryLater(say('Stellar Testnet did not answer. Try again.')) })
  if (!record) throw new Error(say('Check that the link is complete, or ask the payer to copy it again.'))
  const { action, signer, claimant } = await purposeOf(email, details, record).catch((reason: Error) => {
    throw /^Stellar Testnet did not answer/.test(reason.message) ? new TryLater(reason.message) : new Refused(reason.message)
  })
  const choosing = 'wallet' in action
  const shown = { signer, nullifier: nullifierOf(email.signature), date: email.date }
  const job = { about: choosing ? 'wallet' : String(action.milestone), claimant, code: details.code }
  if (isWork(entry.id) && !choosing) {
    return { ...job, send: async (proof: EncodedProof) => approveWork(entry.id, action.milestone, shown, proof, await feeAccount()) }
  }
  const refuse = (failure?: Failure) => { throw new Refused(reasonOf(failure, choosing) ?? say('The contract did not accept this email.')) }
  try {
    await checkEmail(entry.id, action, shown, flight.proof)
  } catch (reason) {
    const failure = failureOf(reason)
    if (failure === undefined) throw new TryLater(say('Stellar Testnet did not answer. Try again.'))
    if (failure !== Failure.NoWallet) refuse(failure)
    // The contract looks at the wallet before the date.
    if ('milestone' in action && email.sentAt < Number(record.created_at)) refuse(Failure.EmailTooEarly)
    if ('milestone' in action && email.sentAt >= Number(record.escrow.milestones[action.milestone].email_by)) refuse(Failure.EmailTooLate)
  }
  return { ...job, send: async (proof: EncodedProof) => sendEmail(entry.id, action, shown, proof, await feeAccount()) }
}

/** Proves an example. A mailbox that cannot do it must not take emails. */
export async function rehearse() {
  const email = await readEmail(bytes(flightEmail.replace(/\r?\n/g, '\r\n')))
  await prove(circuitInput(email, await claimantSignal(flight.claimant), BigInt(flight.code)))
}

// One proof at a time: each one takes a gigabyte of memory for some seconds.
const queue: { entry: Entry, about: string, attempt: number }[] = []
let busy = false
function enqueue(entry: Entry, about: string, attempt = 1) {
  entry.progress[about] = { state: 'queued' }
  save(entry)
  queue.push({ entry, about, attempt })
  work()
}

async function work() {
  if (busy) return
  busy = true
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { entry, about, attempt } = job
    const start = Date.now()
    try {
      entry.progress[about] = { state: 'proving' }
      const email = await read(bytes(entry.emails[about]))
      const { claimant, code, send } = await check(entry, email)
      if (!claimant) {
        hold(entry, about)
        continue
      }
      const { proof } = await prove(circuitInput(email, await claimantSignal(claimant), code))
      const transaction = await send(encodeProof(proof))
      if (about === 'wallet') keepChoice(email, entry.emails[about])
      entry.progress[about] = { state: 'done', transaction }
      delete entry.emails[about]
      log(entry, about, `done in ${((Date.now() - start) / 1000).toFixed(1)} s`)
      await settle(entry, about)
    } catch (reason) {
      // The numbers of Trustless Work mean something else. If it said no, the next attempt finds out why.
      const problem = reason instanceof Refused ? reason.message : isWork(entry.id) ? undefined : reasonOf(failureOf(reason), about === 'wallet')
      const text = reason instanceof Error ? reason.message.slice(0, 200) : String(reason)
      log(entry, about, `attempt ${attempt} failed: ${problem ?? text.replace(/\S+@\S+/g, '(address)')}`)
      if (!problem && attempt < 4) {
        entry.progress[about] = { state: 'queued' }
        setTimeout(() => enqueue(entry, about, attempt + 1), attempt * 10_000)
      } else {
        entry.progress[about] = { state: 'failed', problem: problem ?? say('Postpaid could not finish. Send the email again.') }
        delete entry.emails[about]
      }
    }
    save(entry)
  }
  busy = false
}

/** What follows from an email that did its work. */
async function settle(entry: Entry, about: string) {
  if (about === 'wallet') return releaseHeld(entry)
  await forget(entry)
}

/** Deletes the private part of an escrow that has nothing left to pay. */
async function forget(entry: Entry) {
  const record = await readEscrow(entry.id).catch(() => undefined)
  if (!record) return
  const now = BigInt(Math.floor(Date.now() / 1000))
  const { milestones } = record.escrow
  if (record.outcomes.some(({ status }, index) => status === Status.Open && now < milestones[index].refund_from)) return
  delete entry.packed
  entry.emails = {}
}
/** Many escrows end without this mailbox: with a refund, or paid from a browser. */
async function sweep() {
  for (const entry of entries.values()) {
    if (!entry.packed || Object.values(entry.progress).some(({ state }) => state === 'queued' || state === 'proving')) continue
    await forget(entry)
    if (!entry.packed) save(entry)
  }
}
setInterval(sweep, 3_600_000).unref()

const heldIn = ({ progress }: Entry) => Object.keys(progress).filter(about => progress[about].state === 'held')
function releaseHeld(entry: Entry) {
  for (const about of heldIn(entry)) enqueue(entry, about)
}
/** Reads the email again: did its receiver get a wallet for the money? */
const isReady = async (entry: Entry, about: string) =>
  (await check(entry, await read(bytes(entry.emails[about])))).claimant !== undefined
// The receiver may have done it without this mailbox.
setInterval(async () => {
  for (const entry of entries.values()) {
    for (const about of heldIn(entry)) {
      // An email that is no longer good goes too, to say so.
      if (await isReady(entry, about).catch(reason => reason instanceof Refused) && entry.progress[about].state === 'held') enqueue(entry, about)
    }
  }
}, 60_000).unref()

/** A testnet account that only pays the network fees. Made here, and never leaves this disk. */
let fees: Promise<Wallet> | undefined
const feeAccount = () => (fees ??= (async () => {
  const path = join(DATA, 'fee-account')
  if (!existsSync(path)) writeFileSync(path, Keypair.random().secret(), { mode: 0o600 })
  const keypair = Keypair.fromSecret(readFileSync(path, 'utf8'))
  const server = new Server(NETWORK.rpcUrl)
  await server.getAccount(keypair.publicKey()).catch(() => server.fundAddress(keypair.publicKey()))
  return { address: keypair.publicKey(), signTransaction: keypair }
})().catch(reason => { fees = undefined; throw reason }))

/** Goes on with what was waiting when it stopped. */
export function resume() {
  for (const entry of entries.values()) {
    for (const [about, { state }] of Object.entries(entry.progress)) {
      if ((state === 'queued' || state === 'proving') && entry.emails[about]) enqueue(entry, about)
    }
  }
  sweep()
}
export const status = () => ({ escrows: entries.size, waiting: queue.length + Number(busy), run: RUN, links: canPost })
const RUN = randomUUID().slice(0, 8)
