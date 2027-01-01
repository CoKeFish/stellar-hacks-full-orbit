import { existsSync, readFileSync } from 'node:fs'
import { unseal, type Notice } from '../src/delivery'
import { pack, unpack, type Details } from '../src/details'
import { detailsOf, idOf, packGroup, unpackGroup, type Group } from '../src/group'
import { fits } from '../src/match'
import { Status, type Record as Escrow } from '../src/stellar'
import { bytes, read } from './emails'
import { canAsk, canRemind, languageOf, remindAlone, sendLinks, sendToApprover, writeTo } from './letters'
import { outside } from './outside'
import { canPost } from './post'
import { accept, progressFor } from './proofs'
import { entries, lastChoice, lists, log, originalOf, save, withoutAddresses, type Entry, type List, type Progress } from './store'

// What the pages ask: they come with a link, which is about one payment or
// about several, and get how it is going.

/** Undefined if this mailbox does not know that escrow. */
export function progressOf(id: string) {
  const entry = entries.get(id)
  return entry && progressFor(entry)
}

/** Learns the private part of an escrow, if it is true. */
export const register = async (id: string, packed: string): Promise<Progress | undefined> =>
  (await openBook(`${id}/${packed}`)) && (progressOf(id) ?? {})
/** @returns if it is new. Two pages can ask at once, and an escrow that ended waits for nothing. */
function learn(id: string, packed: string, { outcomes }: Escrow) {
  if (entries.has(id) || outcomes.every(({ status }) => status !== Status.Open)) return false
  const entry: Entry = { id, progress: {}, packed, emails: {} }
  entries.set(id, entry)
  save(entry)
  return true
}
/** That email is good for every escrow, so nobody has to choose again in the next one of the same payer. */
async function recall(id: string, { receiver }: Details, { wallet, escrow: { payer } }: Escrow) {
  const choice = receiver && !wallet ? lastChoice(receiver.email, payer) : undefined
  if (!choice) return
  const entry = entries.get(id)!
  // If their mail service changed its keys, they choose again.
  const raw = bytes(choice.headers)
  await read(raw)
    .then(email => accept(entry, email, raw))
    .catch(reason => log(entry, 'wallet', `the last choice of the receiver does not work here: ${withoutAddresses(reason)}`))
}

/** For whoever has the link of one payment or of several. The moments are when each letter left. */
export type BookProgress = {
  people: { progress: Progress; letters: number[]; handed: Notice[] }[]
  approver: number[]
  /** It is writing to them now. */
  sending: boolean
  /** Someone gets the news of these payments by email. */
  news: boolean
}
/** What a link is about: one payment, or the ones of a list. */
export type Book = {
  /** As the links have it after the name of the page. */
  text: string
  people: { id: string; details: Details; entry?: Entry }[]
  group?: Group
  /** Where the people who want its news are written down, while there is something left to pay. */
  kept?: Entry | List
}
/** Undefined if the link is not about them. Learns the ones that it does not know. */
async function openBook(text: string): Promise<Book | undefined> {
  const [, one, packed] = text.match(/^([0-9a-f]{64}|C[A-Z2-7]{55})\/([\w-]+)$/) ?? []
  const group = one ? undefined : unpackGroup(text)
  const alone = one ? unpack(packed) : undefined
  const all = group
    ? group.people.map(({ id }, index) => ({ id, details: detailsOf(group, index) }))
    : alone
      ? [{ id: one, details: alone }]
      : []
  if (!all.length) return undefined
  const unknown = all.filter(({ id }) => !entries.has(id))
  if (unknown.length) {
    const records = group ? await outside.getEscrows(unknown.map(({ id }) => id)) : [await outside.readEscrow(one)]
    if (!unknown.every(({ details }, index) => records[index] && fits(details, records[index]))) return undefined
    const news = unknown.flatMap(({ id, details }, index) =>
      learn(id, pack(details), records[index]!) ? [{ id, details, record: records[index]! }] : [],
    )
    const recalled = (async () => {
      for (const { id, details, record } of news) await recall(id, details, record)
    })()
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
  const open = people.flatMap(({ entry }) => (entry?.packed ? [entry] : []))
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

/** The lists whose people are getting their letters now. */
const sending = new Set<string>()
export async function progressOfBook(text: string): Promise<BookProgress | undefined> {
  const book = await openBook(text)
  return (
    book && {
      people: book.people.map(({ entry }) => ({
        progress: entry ? progressFor(entry) : {},
        letters: entry?.letters?.receiver ?? [],
        handed: (entry?.handed ?? []).map(({ sealed: _, ...notice }) => notice),
      })),
      // What was written about one payment is also in the thread of the list.
      approver: [...new Set(book.people.flatMap(({ entry }) => entry?.letters?.approver ?? []))].sort((a, b) => a - b),
      sending: !!book.group && sending.has(idOf(book.group)),
      news: !!book.kept?.news?.length,
    }
  )
}

/**
 * Each person gets their link, and whoever approves only one for all of them.
 * It takes a while with many people, so nobody waits for it here.
 * @param request as for one escrow, and the private part of the link on the second line
 * @returns false if it cannot write, or this visitor already asked for too many
 */
export async function sendGroupLinks(request: string, visitor: string) {
  const [first, packed = ''] = request.split('\n')
  const [language, only] = first.split(' ')
  const { group, people } = (canPost ? await openBook(packed) : undefined) ?? {}
  const about = people?.flatMap(({ entry }) => (entry?.packed ? [entry] : [])) ?? []
  if (!group || !about.length) return false
  const id = idOf(group)
  if (sending.has(id)) return true
  const wanted = (who: 'receiver' | 'approver') => about.filter(({ told }) => !told?.includes(who)).length
  const toApprover = only !== 'receiver' && wanted('approver') === about.length
  if (!canAsk(visitor, wanted('receiver') + Number(toApprover))) return false
  sending.add(id)
  void (async () => {
    // First whoever approves: they are the one who moves the money of everyone.
    for (const entry of about) entry.language ??= languageOf(language)
    if (toApprover) await writeTo('approver', about, () => sendToApprover(group, packed, about, false))
    for (const entry of about) await sendLinks(entry.id, `${language} receiver`)
  })()
    .catch(reason => log(about[0], 'letters', withoutAddresses(reason)))
    .finally(() => sending.delete(id))
  return true
}
/** @param request whoever approves or the number of a person, and what comes after the name of the page in the link on the second line */
export async function remind(request: string) {
  const [who, text = ''] = request.split('\n')
  const { group, people = [] } = (canPost ? await openBook(text) : undefined) ?? {}
  if (who === 'approver') {
    const about = people.flatMap(({ entry }) => (entry?.packed ? [entry] : []))
    return (
      about.length > 0 &&
      about.every(entry => canRemind('approver', entry)) &&
      writeTo('approver', about, () => (group ? sendToApprover(group, text, about, true) : remindAlone('approver', people[0])))
    )
  }
  const person = /^\d+$/.test(who) ? people[Number(who)] : undefined
  if (!person?.entry?.packed || !canRemind('receiver', person.entry)) return false
  return writeTo('receiver', [person.entry], () => remindAlone('receiver', person))
}

/** Everything that was delivered, for whoever has the link: open for a reader without the keys of a browser, and sealed for one who wants to check it. */
export async function deliveriesOf(text: string) {
  const book = await openBook(text)
  return (
    book && {
      people: await Promise.all(
        book.people.map(async ({ entry, details }) =>
          (
            await Promise.all(
              (entry?.handed ?? []).map(async delivery => ({
                ...delivery,
                content: (await unseal(details.code, delivery.sealed))?.content,
              })),
            )
          ).filter(({ content }) => content),
        ),
      ),
    }
  )
}
/** An email that delivered something, closed, for whoever has the link. @param request its fingerprint, and the link on the second line */
export async function originalFor(request: string) {
  const [fingerprint, text = ''] = request.split('\n')
  const book = await openBook(text)
  const isTheirs = book?.people.some(({ entry }) => entry?.handed?.some(other => other.fingerprint === fingerprint))
  return isTheirs && existsSync(originalOf(fingerprint)) ? readFileSync(originalOf(fingerprint)) : undefined
}
