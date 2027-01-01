import { createHash } from 'node:crypto'
import { newsToken, subjectWith, tokenIn } from '../src/delivery'
import { unpack, type Details } from '../src/details'
import { detailsOf, idOf, unpackGroup, type Group } from '../src/group'
import { isSimulated, signsForItself, type SignedEmail } from '../src/mail'
import { keysIn, signersOf } from '../src/match'
import { factsOf } from '../src/news'
import type { Record as Escrow } from '../src/stellar'
import { say } from '../src/words'
import { ADDRESS } from './emails'
import { outside } from './outside'
import { APP_URL, canPost, noticeFor, noticeForGroup, noticeOfDelivery, noticeOfNews, noticeToDeliver, post } from './post'
import { entries, isList, lists, log, save, textOf, withoutAddresses, type Entry, type List, type Who } from './store'
import { daily } from './visitors'

// What Postpaid writes to people, and to whom. The addresses come from the
// links, so nobody gets a letter unless the escrow has their fingerprint.

export const languageOf = (text: string) => (text === 'es' ? 'es' : 'en')
/** The answer to a letter goes to the other person, not to this mailbox. */
const other = (who: Who, { approver, receiver }: Details) => (who === 'receiver' ? approver : receiver)?.email
/** Anyone can write another address in a link, but not in the escrow. */
const isReal = async (who: Who, details: Details, record: Escrow) => {
  const person = details[who]!
  return !person.keys.some(isSimulated) && (await keysIn(person, signersOf(record)[who], details.code)).length > 0
}
/** Writes to someone about one escrow or several, and writes down in all of them that it did. */
export async function writeTo(who: Who, about: Entry[], send: () => Promise<boolean>) {
  const now = Date.now()
  const before = about.map(({ told = [], letters }) => ({ told, letters }))
  for (const entry of about) {
    // before it leaves: two pages can ask at once
    entry.told = [...new Set([...(entry.told ?? []), who])]
    entry.letters = { ...entry.letters, [who]: [...(entry.letters?.[who] ?? []), now] }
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
export const canRemind = (who: Who, { letters }: Entry) => {
  const sent = letters?.[who] ?? []
  return sent.length === 1 || (sent.length > 1 && Date.now() - sent.at(-1)! > A_DAY)
}

/** Half of the letters of a day: a whole list, and some more. */
export const canAsk = daily(40)
/**
 * Sends each person their link, once.
 * @param request the language and, if the payer is the other person, the only one to write to: `es receiver`
 * @param visitor who asks, unless it is for a list that was already counted
 * @returns false if someone did not get it
 */
export async function sendLinks(id: string, request: string, visitor?: string) {
  const [language, only] = request.split(' ')
  const entry = entries.get(id)
  if (!canPost || !entry?.packed) return false
  const details = unpack(entry.packed)!
  const record = await outside.readEscrow(id)
  if (!record) return false
  const missing = (['receiver', 'approver'] as const).filter(who => details[who] && (!only || who === only) && !entry.told?.includes(who))
  if (visitor !== undefined && !canAsk(visitor, missing.length)) return false
  entry.language ??= languageOf(language)
  let all = true
  for (const who of missing) {
    all = (await writeTo(who, [entry], () => sendLetter(who, entry, details, record, false))) && all
  }
  return all
}
async function sendLetter(who: Who, { id, packed = '', language = 'en' }: Entry, details: Details, record: Escrow, again: boolean) {
  return (
    (await isReal(who, details, record)) &&
    post(
      details[who]!,
      noticeFor(who, { id, packed, details, record, language, again }),
      { root: `${id}.${who}`, again, replyTo: other(who, details) },
      language,
    )
  )
}

export async function sendToApprover(group: Group, packed: string, about: Entry[], again: boolean) {
  const [{ id, language = 'en' }] = about
  const details = unpack(about[0].packed!)!
  const record = await outside.readEscrow(id)
  return (
    !!record &&
    (await isReal('approver', details, record)) &&
    post(group.approver, noticeForGroup(group, idOf(group), packed, language, again), { root: `${idOf(group)}.approver`, again }, language)
  )
}
export async function remindAlone(who: Who, { id, details, entry }: { id: string; details: Details; entry?: Entry }) {
  const record = await outside.readEscrow(id)
  // Whoever has a wallet only waits.
  return !!record && !(who === 'receiver' && record.wallet) && sendLetter(who, entry!, details, record, true)
}

/** In the thread that they already have, because it is about the same payment. */
export async function tellApprover(entry: Entry, details: Details, record: Escrow) {
  if (!canPost) return
  const list = entry.list ? lists.get(entry.list) : undefined
  const group = list && unpackGroup(list.packed)
  const { language = 'en' } = entry
  const again = group ? group.people.some(({ id }) => entries.get(id)?.letters?.approver) : !!entry.letters?.approver
  const notice = group
    ? noticeForGroup(group, list.id, list.packed, language, again)
    : noticeFor('approver', { id: entry.id, packed: entry.packed!, details, record, language, again })
  await writeTo(
    'approver',
    [entry],
    async () =>
      (await isReal('approver', details, record)) &&
      post(
        details.approver,
        noticeOfDelivery(notice, details, language),
        { root: `${list?.id ?? entry.id}.approver`, again, replyTo: details.receiver!.email },
        language,
      ),
  )
}

/**
 * How to deliver, when only the job is missing, and that a delivery arrived.
 * The answer to these letters comes here: it is the delivery, or a better one.
 */
export async function tellReceiver(entry: Entry, what: 'ready' | 'delivered') {
  const { id, packed, language = 'en', told = [] } = entry
  if (!canPost || !packed || (what === 'ready' && told.includes('deliver'))) return
  const details = unpack(packed)!
  entry.told = [...new Set([...told, 'deliver' as const])]
  save(entry)
  try {
    const record = await outside.readEscrow(id)
    if (!record || !(await isReal('receiver', details, record))) return
    await post(
      details.receiver!,
      noticeToDeliver(what, { id, packed, details, record, language, again: true }),
      { root: `${id}.receiver`, again: !!entry.letters?.receiver || told.includes('deliver'), replyTo: ADDRESS },
      language,
    )
  } catch (reason) {
    log(entry, 'receiver', `the letter did not leave: ${withoutAddresses(reason)}`)
  }
}

/** The payments with something to tell. What happens close together goes in one email. */
export const toTell = new Set<Entry | List>()
const BETWEEN = 15 * 60_000
export async function tellNews(kept?: Entry | List) {
  if (!canPost || !kept?.news?.length || !kept.packed) return
  toTell.add(kept) // until everyone knows
  const text = textOf(kept)
  const group = isList(kept) ? unpackGroup(kept.packed) : undefined
  const people = group
    ? group.people.map((member, index) => ({
        id: member.id,
        details: detailsOf(group, index),
        person: member.name,
        job: member.job || group.name,
      }))
    : [{ id: kept.id, details: unpack(kept.packed)! }].map(({ id, details }) => ({
        id,
        details,
        person: details.receiver?.email ?? '',
        job: details.name,
      }))
  try {
    const records = group ? await outside.getEscrows(people.map(({ id }) => id)) : [await outside.readEscrow(kept.id)]
    const news = people.flatMap(({ id, person, job }, index) =>
      records[index]
        ? factsOf(id, records[index], entries.get(id)?.handed ?? []).map(fact => ({ fact, record: records[index]!, person, job }))
        : [],
    )
    let waiting = false
    for (const reader of kept.news ?? []) {
      // Whoever approves reads about what was delivered in their own thread.
      const fresh = news.filter(
        ({ fact: { key, kind } }) =>
          !reader.told.includes(key) && !(kind === 'delivered' && reader.to === people[0].details.approver.email),
      )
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
      const left = await post(
        { email: reader.to },
        noticeOfNews(name, last ? fresh : [], link, stop, reader.language),
        { root: `${kept.id.slice(0, 16)}.news.${createHash('sha256').update(reader.to).digest('hex').slice(0, 8)}`, again: !!last },
        reader.language,
      ).catch(reason => {
        log(kept, 'news', `the letter did not leave: ${withoutAddresses(reason)}`)
        return false
      })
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
export async function takeReader(email: SignedEmail) {
  const { sender, subject, keyName } = email
  const token = tokenIn(subject)
  if (!token) return false
  for (const kept of [...lists.values(), ...entries.values()]) {
    if (!kept.packed) continue
    const [start, stop] = await Promise.all([true, false].map(wanted => newsToken(textOf(kept), wanted)))
    if (token !== start && token !== stop) continue
    // Otherwise, whoever has the link could sign up someone else, or stop the news of the payer.
    if (!signsForItself(sender, keyName))
      throw new Error(
        say(
          'Another domain signed this email, and not the one of its address. These news only take emails that their own mail service signs.',
        ),
      )
    const to = sender.toLowerCase()
    const { news = [] } = kept
    const others = news.filter(reader => reader.to !== to)
    if (token === start && others.length < news.length) return true // they already get them
    if (token === start && others.length >= MAX_READERS) throw new Error(say('Too many people get these news.'))
    kept.news =
      token === stop || (isSimulated(keyName) && !process.env.KEEP_SIMULATED)
        ? others
        : [...others, { to, language: subject.startsWith('Avisos') ? 'es' : 'en', told: [], letters: [] }]
    save(kept)
    log(kept, 'news', token === start ? 'someone wants them' : 'someone stopped them')
    if (token === start) void tellNews(kept)
    return true
  }
  return false
}
