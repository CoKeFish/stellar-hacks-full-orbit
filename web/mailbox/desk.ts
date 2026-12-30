import { Keypair } from '@stellar/stellar-sdk/base'
import { Server } from '@stellar/stellar-sdk/rpc'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import flight from '../../circuits/fixtures/flight.claim.json' with { type: 'json' }
import flightEmail from '../../circuits/fixtures/flight.eml?raw'
import { encodeProof } from '../../circuits/lib/proof.ts'
import { fingerprintOf, lock, newsToken, readContent, sealDelivery, subjectWith, tokenIn, unseal, type Delivery, type Notice } from '../src/delivery'
import { pack, signerOf, unpack, type Details } from '../src/details'
import { detailsOf, idOf, packGroup, unpackGroup, type Group } from '../src/group'
import { bodyStart, circuitInput, decodeWords, hasSignedBody, isSimulated, keyHash, nullifierOf, readEmail, type SignedEmail } from '../src/mail'
import { aboutOf, concerns, fits, keysIn, purposeOf, reasonOf, signersOf } from '../src/match'
import { factsOf } from '../src/news'
import { say } from '../src/words'
import { checkEmail, claimantSignal, Failure, failureOf, getEscrows, NETWORK, sendEmail, Status, writeDown, type EncodedProof, type Record as Escrow, type Wallet } from '../src/stellar'
import { approveWork, isWork, readEscrow } from '../src/trustless'
import { APP_URL, canPost, noticeFor, noticeForGroup, noticeOfDelivery, noticeOfNews, noticeToDeliver, post } from './post'
import { prove } from './prover'

// The work of the mailbox: it knows the escrows whose people wrote to it, finds
// the one that each email is about, proves the email and sends the proof. It
// cannot send money anywhere else, because the contract decides who gets paid.

const DATA = process.env.DATA_DIR ?? './data'
/** Where people write. */
export const ADDRESS = `pay@${process.env.MAIL_HOST ?? 'localhost'}`
const ESCROWS = join(DATA, 'escrows')
const CHOICES = join(DATA, 'choices')
const LISTS = join(DATA, 'lists')
/** The emails that delivered something, with their files. Closed: they open with the link of their escrow. */
const ORIGINALS = join(DATA, 'originals')
for (const folder of [ESCROWS, CHOICES, LISTS, ORIGINALS]) mkdirSync(folder, { recursive: true })

export type Job = {
  /** Held: an approval that arrived before the receiver had a wallet for the money. */
  state: 'queued' | 'proving' | 'held' | 'done' | 'failed'
  transaction?: string
  /** Never says who or what: anyone can ask for it. */
  problem?: string
}
/** The last email about the wallet, and the last one about each milestone. */
export type Progress = { [about: string]: Job }
/** For whoever has the link of one payment or of several. The moments are when each letter left. */
export type BookProgress = {
  people: { progress: Progress, letters: number[], handed: Notice[] }[]
  approver: number[]
  /** It is writing to them now. */
  sending: boolean
  /** Someone gets the news of these payments by email. */
  news: boolean
}
/** A person who asked for the news with an email of their own, and what they already know. */
type Reader = { to: string, language: string, told: string[], letters: number[] }
type Who = 'receiver' | 'approver'
type Entry = {
  id: string
  progress: Progress
  /** The private part of the link. Forgotten when there is nothing left to pay. */
  packed?: string
  /** Who already got their link from here, and if the receiver knows how to deliver. */
  told?: (Who | 'deliver')[]
  /** When, and in which language. The second letter to someone is a reminder in the same thread. */
  letters?: { [who in Who]?: number[] }
  language?: string
  /** The headers of the emails that still wait. */
  emails: { [about: string]: string }
  /** The list that it belongs to, when several people get paid. */
  list?: string
  /** What the receiver delivered. Without the link nobody can read it, and here it is forgotten with the rest. */
  handed?: Delivery[]
  news?: Reader[]
}
/** Several payments with one approver. Kept while there is something left to pay. */
type List = { id: string, packed: string, news?: Reader[] }

/** The problem is of the moment and not of the email: it can be sent again. */
export class TryLater extends Error {}
/** The contract said no, and it would say it again. */
class Refused extends Error {}

const readAll = <Kept extends { id: string }>(folder: string) => new Map(readdirSync(folder).filter(file => file.endsWith('.json')).map(file => {
  const kept: Kept = JSON.parse(readFileSync(join(folder, file), 'utf8'))
  return [kept.id, kept]
}))
const entries = readAll<Entry>(ESCROWS)
const lists = readAll<List>(LISTS)
const isList = (kept: Entry | List): kept is List => !('progress' in kept)
function save(kept: Entry | List) {
  const path = join(isList(kept) ? LISTS : ESCROWS, `${kept.id}.json`)
  writeFileSync(path + '.new', JSON.stringify(kept), { mode: 0o600 })
  renameSync(path + '.new', path)
}
const withoutAddresses = (reason: unknown) => (reason instanceof Error ? reason.message : JSON.stringify(reason) ?? '').replace(/\S+@\S+/g, '(address)').slice(0, 200)
const log = (entry: Entry | List, about: string, words: string) => console.log(`${entry.id.slice(0, 8)} ${about}: ${words}`)

export const progressOf = (id: string) => entries.get(id)?.progress

/** Learns the private part of an escrow, if it is true. */
export const register = async (id: string, packed: string): Promise<Progress | undefined> =>
  (await openBook(`${id}/${packed}`)) && (entries.get(id)?.progress ?? {})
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

/** What a link is about: one payment, or the ones of a list. */
type Book = {
  /** As the links have it after the name of the page. */
  text: string
  people: { id: string, details: Details, entry?: Entry }[]
  group?: Group
  /** Where the people who want its news are written down, while there is something left to pay. */
  kept?: Entry | List
}
/** Undefined if the link is not about them. Learns the ones that it does not know. */
async function openBook(text: string): Promise<Book | undefined> {
  const [, one, packed] = text.match(/^([0-9a-f]{64}|C[A-Z2-7]{55})\/([\w-]+)$/) ?? []
  const group = one ? undefined : unpackGroup(text)
  const alone = one ? unpack(packed) : undefined
  const all = group ? group.people.map(({ id }, index) => ({ id, details: detailsOf(group, index) })) : alone ? [{ id: one, details: alone }] : []
  if (!all.length) return undefined
  const unknown = all.filter(({ id }) => !entries.has(id))
  if (unknown.length) {
    const records = group ? await getEscrows(unknown.map(({ id }) => id)) : [await readEscrow(one)]
    if (!unknown.every(({ details }, index) => records[index] && fits(details, records[index]))) return undefined
    const news = unknown.flatMap(({ id, details }, index) => learn(id, pack(details), records[index]!) ? [{ id, details, record: records[index]! }] : [])
    const recalled = (async () => { for (const { id, details, record } of news) await recall(id, details, record) })()
    // The network gets one question at a time, and nobody waits for the ones of a whole list.
    if (!group) await recalled
  }
  const people = all.map(person => ({ ...person, entry: entries.get(person.id) }))
  if (!people.every(({ entry, details }) => !entry?.packed || entry.packed === pack(details))) return undefined
  return { text, people, group, kept: group ? listOf(group, people) : people[0].entry }
}
/** Writes down which payments go together: whoever approves them reads about all of them in one place. */
function listOf(group: Group, people: Book['people']) {
  const [id, packed] = [idOf(group), packGroup(group)]
  const open = people.flatMap(({ entry }) => entry?.packed ? [entry] : [])
  if (!lists.has(id) && open.length) {
    lists.set(id, { id, packed })
    save(lists.get(id)!)
  }
  const list = lists.get(id)
  if (list?.packed !== packed) return undefined
  for (const entry of open.filter(({ list }) => list !== id)) {
    entry.list = id
    save(entry)
  }
  return list
}
const keptFor = (entry: Entry) => entry.list ? lists.get(entry.list) : entry
const textOf = (kept: Entry | List) => isList(kept) ? kept.packed : `${kept.id}/${kept.packed}`

/** The lists whose people are getting their letters now. */
const sending = new Set<string>()
export async function progressOfBook(text: string): Promise<BookProgress | undefined> {
  const book = await openBook(text)
  return book && {
    people: book.people.map(({ entry }) => ({
      progress: entry?.progress ?? {}, letters: entry?.letters?.receiver ?? [],
      handed: (entry?.handed ?? []).map(({ sealed: _, ...notice }) => notice),
    })),
    // What was written about one payment is also in the thread of the list.
    approver: [...new Set(book.people.flatMap(({ entry }) => entry?.letters?.approver ?? []))].sort((a, b) => a - b),
    sending: !!book.group && sending.has(idOf(book.group)), news: !!book.kept?.news?.length,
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
  const { group, people } = (canPost ? await openBook(packed) : undefined) ?? {}
  const about = people?.flatMap(({ entry }) => entry?.packed ? [entry] : []) ?? []
  if (!group || !about.length) return false
  const id = idOf(group)
  if (sending.has(id)) return true
  sending.add(id)
  void (async () => {
    // First whoever approves: they are the one who moves the money of everyone.
    for (const entry of about) entry.language ??= languageOf(language)
    if (only !== 'receiver' && !about.some(({ told }) => told?.includes('approver'))) await writeTo('approver', about, () => sendToApprover(group, packed, about, false))
    for (const entry of about) await sendLinks(entry.id, `${language} receiver`)
  })().catch(reason => log(about[0], 'letters', withoutAddresses(reason))).finally(() => sending.delete(id))
  return true
}
/** @param request whoever approves or the number of a person, and what comes after the name of the page in the link on the second line */
export async function remind(request: string) {
  const [who, text = ''] = request.split('\n')
  const { group, people = [] } = (canPost ? await openBook(text) : undefined) ?? {}
  if (who === 'approver') {
    const about = people.flatMap(({ entry }) => entry?.packed ? [entry] : [])
    return about.length > 0 && about.every(entry => canRemind('approver', entry))
      && writeTo('approver', about, () => group ? sendToApprover(group, text, about, true) : remindAlone('approver', people[0]))
  }
  const person = /^\d+$/.test(who) ? people[Number(who)] : undefined
  if (!person?.entry?.packed || !canRemind('receiver', person.entry)) return false
  return writeTo('receiver', [person.entry], () => remindAlone('receiver', person))
}
async function remindAlone(who: Who, { id, details, entry }: Book['people'][number]) {
  const record = await readEscrow(id)
  // Whoever has a wallet only waits.
  return !!record && !(who === 'receiver' && record.wallet) && sendLetter(who, entry!, details, record, true)
}

/** Everything that was delivered, for whoever has the link: open for a reader without the keys of a browser, and sealed for one who wants to check it. */
export async function deliveriesOf(text: string) {
  const book = await openBook(text)
  return book && {
    people: await Promise.all(book.people.map(async ({ entry, details }) =>
      (await Promise.all((entry?.handed ?? []).map(async delivery => ({ ...delivery, content: (await unseal(details.code, delivery.sealed))?.content })))).filter(({ content }) => content))),
  }
}

/** One at a time, because each one brings all its files. */
const inDesk = line()
const originalOf = (fingerprint: string) => join(ORIGINALS, fingerprint)
/** An email that delivered something, closed, for whoever has the link. @param request its fingerprint, and the link on the second line */
export async function originalFor(request: string) {
  const [fingerprint, text = ''] = request.split('\n')
  const book = await openBook(text)
  const isTheirs = book?.people.some(({ entry }) => entry?.handed?.some(other => other.fingerprint === fingerprint))
  return isTheirs && existsSync(originalOf(fingerprint)) ? readFileSync(originalOf(fingerprint)) : undefined
}
const sizeOf = (names: string[]) => names.reduce((all, name) => all + (existsSync(originalOf(name)) ? statSync(originalOf(name)).size : 0), 0)
const ROOM = { emails: 20, escrow: 60e6, all: 3e9 }

/** The milestone that the subject names, or the first one that waits. */
function milestoneOf(subject: string, { outcomes }: Escrow) {
  const [, number] = decodeWords(subject).match(/(?:milestone|hito) (\d+)$/i) ?? []
  const isOpen = (index: number) => outcomes[index]?.status === Status.Open
  return number ? isOpen(Number(number) - 1) ? Number(number) - 1 : -1 : outcomes.findIndex((_, index) => isOpen(index))
}

/** The receiver says that a job is done, with a normal email. Its text and its files are signed too. */
const takeDelivery = (entry: Entry, email: SignedEmail, raw: Uint8Array) => inDesk(async () => {
  const details = unpack(entry.packed!)!
  const record = await readEscrow(entry.id).catch(() => { throw new TryLater(say('Stellar Testnet did not answer. Try again.')) })
  if (!record || !signersOf(record).receiver.includes(signerOf(email.sender, keyHash(email.modulus), details.code))) {
    throw new Error(say('Its mail service signed it with a different key than the ones in this escrow. Ask the payer for a new one.'))
  }
  if (email.sentAt < Number(record.created_at)) throw new Error(say('This email was sent before the deposit. It needs a newer one.'))
  const milestone = milestoneOf(email.subject, record)
  if (milestone < 0) throw new Error(say('This milestone was already paid or refunded.'))
  const { handed = [] } = entry
  const fingerprint = await fingerprintOf(entry.id, details.code, milestone, email.header)
  if (handed.some(other => other.fingerprint === fingerprint)) return // the same email came twice
  if (!(await hasSignedBody(email.header, raw))) throw new Error(say('The signature of this email does not cover its text. Send it again, without a program that changes it on the way.'))
  const content = await readContent(raw)
  if (!content.note && !content.files.length) throw new Error(say('This email is empty. Write what you did, or attach your files.'))
  if (handed.length >= ROOM.emails || sizeOf(handed.map(other => other.fingerprint)) + raw.length > ROOM.escrow || sizeOf(readdirSync(ORIGINALS)) + raw.length > ROOM.all) {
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

const headerIn = (raw: Uint8Array, name: string) =>
  signedHeaders(raw).replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/).filter(line => line.toLowerCase().startsWith(`${name}:`)).map(line => line.slice(name.length + 1).trim()).join(' ')
const simple = (text: string) => text.normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
/**
 * The payment that an email of a receiver is about: the one of the thread that
 * they answer, the one that the subject names, or the only one that they have.
 */
function jobOf(email: SignedEmail, raw: Uint8Array) {
  const theirs = [...entries.values()].filter(({ packed }) => packed && unpack(packed)!.receiver?.email === email.sender.toLowerCase())
  // An answer that nobody wrote, such as the one of someone on vacation, delivers nothing.
  if (!theirs.length || /^auto-/i.test(headerIn(raw, 'auto-submitted')) || headerIn(raw, 'x-autoreply') || /bulk|auto_reply/i.test(headerIn(raw, 'precedence'))) return undefined
  if (![headerIn(raw, 'to'), headerIn(raw, 'cc')].some(people => people.toLowerCase().includes(ADDRESS))) throw new Error(say('Write this email to {mailbox}. Someone else sent it here.', { mailbox: ADDRESS }))
  const [thread, subject] = [headerIn(raw, 'references') + headerIn(raw, 'in-reply-to'), simple(decodeWords(email.subject))]
  const named = ({ packed }: Entry) => { const name = simple(unpack(packed!)!.name); return !!name && subject.includes(name) }
  const found = [theirs.filter(({ id }) => thread.includes(`${id}.receiver`)), theirs.filter(named), theirs].find(some => some.length)!
  if (found.length > 1) throw new Error(say('You have several payments, and this email does not say which one it is about. Answer the email that Postpaid sent you about it.'))
  return found[0]
}

const recording = new Set<string>()
/** Leaves on Stellar the fingerprints that are not there yet. */
async function recordDeliveries(entry: Entry) {
  if (recording.has(entry.id)) return
  recording.add(entry.id)
  try {
    for (const delivery of entry.handed ?? []) {
      if (delivery.transaction) continue
      delivery.transaction = await inTurn(async () => writeDown(delivery.fingerprint, await feeKeys()))
      save(entry)
    }
  } catch (reason) {
    log(entry, 'delivery', `not on Stellar yet: ${withoutAddresses(reason)}`)
  }
  recording.delete(entry.id)
}

/** In the thread that they already have, because it is about the same payment. */
async function tellApprover(entry: Entry, details: Details, record: Escrow) {
  if (!canPost) return
  const list = entry.list ? lists.get(entry.list) : undefined
  const group = list && unpackGroup(list.packed)
  const { language = 'en' } = entry
  const again = group ? group.people.some(({ id }) => entries.get(id)?.letters?.approver) : !!entry.letters?.approver
  const notice = group ? noticeForGroup(group, list.id, list.packed, language, again) : noticeFor('approver', { id: entry.id, packed: entry.packed!, details, record, language, again })
  await writeTo('approver', [entry], async () => await isReal('approver', details, record)
    && post(details.approver, noticeOfDelivery(notice, details, language), { root: `${list?.id ?? entry.id}.approver`, again, replyTo: details.receiver!.email }, language))
}

/**
 * How to deliver, when only the job is missing, and that a delivery arrived.
 * The answer to these letters comes here: it is the delivery, or a better one.
 */
async function tellReceiver(entry: Entry, what: 'ready' | 'delivered') {
  const { id, packed, language = 'en', told = [] } = entry
  if (!canPost || !packed || what === 'ready' && told.includes('deliver')) return
  const details = unpack(packed)!
  entry.told = [...new Set([...told, 'deliver' as const])]
  save(entry)
  try {
    const record = await readEscrow(id)
    if (!record || !(await isReal('receiver', details, record))) return
    await post(details.receiver!, noticeToDeliver(what, { id, packed, details, record, language, again: true }), { root: `${id}.receiver`, again: !!entry.letters?.receiver || told.includes('deliver'), replyTo: ADDRESS }, language)
  } catch (reason) {
    log(entry, 'receiver', `the letter did not leave: ${withoutAddresses(reason)}`)
  }
}

/** The payments with something to tell. What happens close together goes in one email. */
const toTell = new Set<Entry | List>()
const BETWEEN = 15 * 60_000
async function tellNews(kept?: Entry | List) {
  if (!canPost || !kept?.news?.length || !kept.packed) return
  toTell.add(kept) // until everyone knows
  const text = textOf(kept)
  const group = isList(kept) ? unpackGroup(kept.packed) : undefined
  const people = group ? group.people.map((member, index) => ({ id: member.id, details: detailsOf(group, index), person: member.name, job: member.job || group.name }))
    : [{ id: kept.id, details: unpack(kept.packed)! }].map(({ id, details }) => ({ id, details, person: details.receiver?.email ?? '', job: details.name }))
  try {
    const records = group ? await getEscrows(people.map(({ id }) => id)) : [await readEscrow(kept.id)]
    const news = people.flatMap(({ id, person, job }, index) => records[index] ? factsOf(id, records[index], entries.get(id)?.handed ?? []).map(fact => ({ fact, record: records[index]!, person, job })) : [])
    let waiting = false
    for (const reader of kept.news ?? []) {
      // Whoever approves reads about what was delivered in their own thread.
      const fresh = news.filter(({ fact: { key, kind } }) => !reader.told.includes(key) && !(kind === 'delivered' && reader.to === people[0].details.approver.email))
      const last = reader.letters.at(-1)
      if (last && !fresh.length) continue
      if (last && reader.letters.length > 1 && Date.now() - last < BETWEEN) {
        waiting = true
        continue
      }
      // The first letter only says what comes next: the page already says the rest.
      const known = [...reader.told, ...(last ? fresh : news).map(({ fact }) => fact.key)]
      const before = { ...reader }
      Object.assign(reader, { told: known, letters: [...reader.letters, Date.now()] }) // before it leaves, as any other letter
      const name = group?.name ?? people[0].details.name
      const link = `${APP_URL}/#/${group ? 'follow-up' : 'deposit'}/${group ? `${kept.id}/${text}` : text}`
      const stop = `mailto:${ADDRESS}?subject=${encodeURIComponent(subjectWith('Stop', name, await newsToken(text, false)))}`
      const left = await post({ email: reader.to }, noticeOfNews(name, last ? fresh : [], link, stop, reader.language), { root: `${kept.id.slice(0, 16)}.news.${createHash('sha256').update(reader.to).digest('hex').slice(0, 8)}`, again: !!last }, reader.language)
        .catch(reason => { log(kept, 'news', `the letter did not leave: ${withoutAddresses(reason)}`); return false })
      if (left) continue
      Object.assign(reader, before)
      waiting = true
    }
    save(kept)
    if (!waiting) toTell.delete(kept)
  } catch (reason) {
    log(kept, 'news', withoutAddresses(reason))
  }
}
const MAX_READERS = 3
/** An email that asks for the news of some payments, or that stops them. @returns false if it is not one */
async function takeReader({ sender, subject, keyName }: SignedEmail) {
  const token = tokenIn(subject)
  if (!token) return false
  for (const kept of [...lists.values(), ...entries.values()]) {
    if (!kept.packed) continue
    const [start, stop] = await Promise.all([true, false].map(wanted => newsToken(textOf(kept), wanted)))
    if (token !== start && token !== stop) continue
    const to = sender.toLowerCase()
    const others = (kept.news ?? []).filter(reader => reader.to !== to)
    if (token === start && others.length === kept.news?.length) return true // they already get them
    if (token === start && others.length >= MAX_READERS) throw new Error(say('Too many people get these news.'))
    kept.news = token === stop || isSimulated(keyName) && !process.env.KEEP_SIMULATED ? others : [...others, { to, language: /^Avisos/.test(subject) ? 'es' : 'en', told: [], letters: [] }]
    save(kept)
    log(kept, 'news', token === start ? 'someone wants them' : 'someone stopped them')
    if (token === start) void tellNews(kept)
    return true
  }
  return false
}

const signedHeaders = (raw: Uint8Array) => Buffer.from(raw.subarray(0, bodyStart(raw))).toString('latin1')
const bytes = (headers: string) => Uint8Array.from(Buffer.from(headers, 'latin1'))

async function read(raw: Uint8Array) {
  try {
    return await readEmail(raw.subarray(0, bodyStart(raw)))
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
    if (await takeReader(email)) return
    const entry = jobOf(email, raw)
    if (entry) return takeDelivery(entry, email, raw)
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
  const email = await read(raw)
  const details = unpack(entry.packed)!
  if (!concerns(email, details) && email.sender.toLowerCase() === details.receiver?.email) await takeDelivery(entry, email, raw)
  else await accept(entry, email, raw)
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
    return { ...job, send: async (proof: EncodedProof) => inTurn(async () => approveWork(entry.id, action.milestone, shown, proof, await feeAccount())) }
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
  return { ...job, send: async (proof: EncodedProof) => inTurn(async () => sendEmail(entry.id, action, shown, proof, await feeAccount())) }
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
  if (about === 'wallet') {
    void tellReceiver(entry, 'ready')
    return releaseHeld(entry)
  }
  void tellNews(keptFor(entry))
  await forget(entry)
}

/** Deletes the private part of an escrow that has nothing left to pay. */
async function forget(entry: Entry) {
  const record = await readEscrow(entry.id).catch(() => undefined)
  if (!record) return
  const now = BigInt(Math.floor(Date.now() / 1000))
  const { milestones } = record.escrow
  if (record.outcomes.some(({ status }, index) => status === Status.Open && now < milestones[index].refund_from)) return
  // Whoever wants the news reads the last ones before this is forgotten, unless their mail service does not take them.
  if (toTell.has(entry) && record.outcomes.some(({ at }) => now - at < 2n * 86_400n)) return
  delete entry.packed
  delete entry.news
  entry.emails = {}
}
/** The list of several payments, when nothing is left to pay in any of them. */
function forgetList(list: List) {
  if (toTell.has(list) || [...entries.values()].some(entry => entry.list === list.id && entry.packed)) return
  lists.delete(list.id)
  unlinkSync(join(LISTS, `${list.id}.json`))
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
  const old = Date.now() - 90 * A_DAY
  for (const name of readdirSync(ORIGINALS)) if (statSync(originalOf(name)).mtimeMs < old) unlinkSync(originalOf(name))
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
    await recordDeliveries(entry)
  }
  for (const kept of toTell) await tellNews(kept)
}, 60_000).unref()

/** A testnet account that only pays the network fees. Made here, and never leaves this disk. */
let fees: Promise<Keypair> | undefined
const feeKeys = () => (fees ??= (async () => {
  const path = join(DATA, 'fee-account')
  if (!existsSync(path)) writeFileSync(path, Keypair.random().secret(), { mode: 0o600 })
  const keypair = Keypair.fromSecret(readFileSync(path, 'utf8'))
  const server = new Server(NETWORK.rpcUrl)
  await server.getAccount(keypair.publicKey()).catch(() => server.fundAddress(keypair.publicKey()))
  return keypair
})().catch(reason => { fees = undefined; throw reason }))
const feeAccount = async (): Promise<Wallet> => {
  const keypair = await feeKeys()
  return { address: keypair.publicKey(), signTransaction: keypair }
}
/** Each thing waits for the one before. */
function line() {
  let last: Promise<unknown> = Promise.resolve()
  return <Result>(work: () => Promise<Result>): Promise<Result> => {
    const mine = last.then(work)
    last = mine.catch(() => {})
    return mine
  }
}
/** The transactions of an account have an order. */
const inTurn = line()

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
