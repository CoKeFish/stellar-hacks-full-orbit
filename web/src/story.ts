import { explorer } from './claims'
import { showCompose } from './compose'
import { isRecorded, newsToken, openDelivery, openOriginal, subjectWith, type Handed, type Notice, type Original } from './delivery'
import type { Details } from './details'
import { formatDate, get, shortKey } from './dom'
import { localize, t } from './i18n'
import { deliveriesOf, MAILBOX, originalOf } from './mailbox'
import { signersOf } from './match'
import { milestonesOf, money } from './record'
import type { Record } from './stellar'

// What already happened in a payment, for everyone who has its link: what the
// receiver delivered, the history, and how whoever pays hears about it. One
// payment and a whole list show it in the same way.

function copyOf(template: string) {
  const part = get<HTMLTemplateElement>(template).content.cloneNode(true) as DocumentFragment
  localize(part)
  return part
}
const within =
  (part: ParentNode) =>
  <T extends HTMLElement = HTMLElement>(selector: string) =>
    part.querySelector<T>(selector)!
function outside(link: HTMLAnchorElement, href: string) {
  link.href = href
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
}

type Payment = { id: string; details: Details; record: Record; notices: Notice[] }
/** Each one is opened and checked once. */
const opened = new Map<string, Handed | undefined>()
/** What the receivers delivered, the oldest first. What does not open is not from this escrow. */
export async function readDeliveries(book: string, payments: Payment[]): Promise<Handed[][]> {
  if (payments.some(({ notices }) => notices.some(({ fingerprint }) => !opened.has(fingerprint)))) {
    const people = await deliveriesOf(book)
    let room = 1e7
    for (const [index, { id, details, record }] of payments.entries()) {
      const signers = signersOf(record).receiver
      for (const delivery of people?.[index] ?? []) {
        const handed = await openDelivery(id, details, signers, delivery)
        opened.set(delivery.fingerprint, handed)
        if (!handed) continue
        books.set(delivery.fingerprint, { book, code: details.code })
        // Past this, each one waits until someone wants its files.
        if (handed.genuine && (room -= handed.size) >= 0) await openWhole(handed)
      }
    }
  }
  return payments.map(({ notices }) =>
    notices.flatMap(notice => {
      const handed = opened.get(notice.fingerprint)
      return handed ? [{ ...handed, transaction: notice.transaction }] : []
    }),
  )
}
const books = new Map<string, { book: string; code: bigint }>()
const originals = new Map<string, Original>()
/** Gets the email itself, and checks that its text and its files are the ones that its sender signed. */
async function openWhole({ fingerprint }: Handed): Promise<Original | undefined> {
  const [known, handed, { book, code }] = [originals.get(fingerprint), opened.get(fingerprint)!, books.get(fingerprint)!]
  if (known) return known
  const closed = await originalOf(book, fingerprint)
  if (!closed) return undefined
  const original = await openOriginal(code, handed, closed)
  handed.whole = !!original
  if (!original) return undefined
  originals.set(fingerprint, original)
  Object.assign(handed, original)
  return original
}
/** The last thing that was delivered for a milestone. */
export const lastFor = (handed: Handed[], milestone: number) => handed.findLast(delivery => delivery.milestone === milestone)
/** Only the receiver can say that a job is done. */
export const isDelivered = (handed: Handed[], milestone: number) =>
  handed.some(delivery => delivery.genuine && delivery.whole !== false && delivery.milestone === milestone)

const recorded = new Map<string, Promise<boolean | undefined>>()
/** The addresses in what someone wrote can be followed. */
const withLinks = (text: string) =>
  text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/).map((part, index) => {
    if (index % 2 === 0) return part
    const link = document.createElement('a')
    outside(link, part)
    link.textContent = part.replace(/^https?:\/\//, '')
    return link
  })
/** Never opens it here: someone else wrote it. */
function download({ name, bytes }: Original['files'][number]) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
/** What was delivered, who signed it, and how anyone can check it. */
export function showDelivery(delivery: Handed, { receiver, subjects }: Details) {
  const { note, files, at, milestone, genuine, transaction } = delivery
  const part = copyOf('#delivery-card')
  const find = within(part)
  const date = formatDate(at)
  find('h3').textContent =
    subjects.length > 1
      ? t('Milestone {number}, delivered {date}', { number: String(milestone + 1), date })
      : t('Delivered {date}', { date })
  find('.said').replaceChildren(...withLinks(note))
  find('.said').hidden = !note
  const [signer, person] = [find('.signer'), receiver?.email ?? '']
  const sign = (whole?: boolean) => {
    signer.dataset.state = !genuine || whole === false ? 'warning' : whole ? 'success' : ''
    signer.textContent = !genuine
      ? t('Its receiver did not sign this. Do not trust it.')
      : whole === false
        ? t('This is not what {person} signed. Do not trust it.', { person })
        : whole
          ? t('Signed by {person}', { person })
          : t('Sent by {person}', { person })
  }
  sign(delivery.whole)
  find('ul').replaceChildren(
    ...files.map(({ name, size }, index) => {
      const item = document.createElement('li')
      const get = Object.assign(document.createElement('button'), { type: 'button', className: 'text-link', textContent: name })
      get.addEventListener('click', async () => {
        get.disabled = true
        const original = await openWhole(delivery)
        get.disabled = false
        sign(opened.get(delivery.fingerprint)?.whole)
        if (original) download(original.files[index])
        else if (opened.get(delivery.fingerprint)?.whole !== false)
          signer.textContent = t('Postpaid does not answer now. Try again in a few minutes.')
      })
      item.append(get, ` ${size < 1e6 ? `${Math.ceil(size / 1e3)} KB` : `${(size / 1e6).toFixed(1)} MB`}`)
      return item
    }),
  )
  const proof = find<HTMLAnchorElement>('.fingerprint')
  proof.textContent = transaction ? t('See its fingerprint on Stellar') : ''
  if (transaction) {
    outside(proof, `${explorer}/tx/${transaction}`)
    if (!recorded.has(transaction)) recorded.set(transaction, isRecorded(delivery))
    recorded.get(transaction)!.then(answer => {
      if (answer === undefined) return void recorded.delete(transaction) // it asks again next time
      if (answer) return
      proof.dataset.state = 'warning'
      proof.textContent = t('Stellar has another fingerprint. Do not trust it.')
    })
  }
  return part
}
/** In one line, for the history. */
const summaryOf = ({ note, files }: Handed) => {
  const text = note.replace(/\s+/g, ' ') || files.map(({ name }) => name).join(', ')
  return text.length > 140 ? `${text.slice(0, 139)}…` : text
}

export type Event = { at: number; words: string; transaction?: string }
type Past = {
  record: Record
  handed: Handed[]
  /** When Postpaid wrote to the receiver and to whoever approves. */
  letters?: number[]
  approver?: number[]
  /** The transaction of the deposit, of the wallet or of a milestone, if it is known here. */
  transactionOf: (about: string | number) => string | undefined
  /** What only this page knows. */
  more?: Event[]
}
/** What happened, with its moment and its transaction. */
export function eventsOf({ record, handed, letters = [], approver = [], transactionOf, more = [] }: Past): Event[] {
  const { created_at, named_at, wallet, escrow } = record
  const events: Event[] = [{ at: Number(created_at), words: t('Deposit made'), transaction: transactionOf('deposit') }, ...more]
  for (const [number, moment] of letters.entries())
    events.push({ at: moment / 1000, words: number ? t('Postpaid reminded them') : t('Postpaid sent them their link') })
  for (const [number, moment] of approver.entries())
    events.push({
      at: moment / 1000,
      words: number ? t('Postpaid wrote again to the approver') : t('Postpaid sent the approver their link'),
    })
  if (wallet)
    events.push({
      at: Number(named_at),
      words: t('They chose the wallet {wallet}', { wallet: shortKey(wallet) }),
      transaction: transactionOf('wallet'),
    })
  for (const delivery of handed)
    events.push({ at: delivery.at, words: t('Delivered: {what}', { what: summaryOf(delivery) }), transaction: delivery.transaction })
  for (const { index, state, amount, at } of milestonesOf({ record })) {
    if (state === 'paid')
      events.push({ at: Number(at), words: t('{amount} paid', { amount: money(amount, escrow) }), transaction: transactionOf(index) })
    if (state === 'refunded')
      events.push({ at: Number(at), words: t('{amount} refunded', { amount: money(amount, escrow) }), transaction: transactionOf(index) })
  }
  // The date of a wallet that the payer wrote is not a moment.
  return events.filter(({ at }) => at > 0).sort((a, b) => a.at - b.at)
}
export function showHistory(list: HTMLElement, events: Event[]) {
  list.replaceChildren(
    ...events.map(({ at, words, transaction }) => {
      const item = document.createElement('li')
      const time = document.createElement('time')
      time.textContent = formatDate(at)
      item.append(time, words)
      if (transaction) {
        const link = document.createElement('a')
        outside(link, `${explorer}/tx/${transaction}`)
        link.textContent = t('View transaction')
        item.append(' ', link)
      }
      return item
    }),
  )
}

const MINE = 'postpaid:my-email'
export type NewsBox = {
  show(
    about:
      | {
          book: string
          name: string
          /** Someone already gets them. */ on: boolean
          /** The address of whoever pays, if the link has it. */ from?: string
        }
      | undefined,
  ): void
}
/** Where whoever pays asks for the news by email. It is one more signed email, so nobody can ask for someone else. */
export function newsBox(root: HTMLElement): NewsBox {
  root.append(copyOf('#news-box'))
  const find = within(root)
  const [box, address, write, waiting, on] = [
    find<HTMLDetailsElement>('details'),
    find<HTMLInputElement>('input'),
    find<HTMLAnchorElement>('.write-news'),
    find('.waiting'),
    find('.news-on'),
  ]
  let current: { book: string; name: string } | undefined
  const prepare = async () => {
    if (!current || !MAILBOX) return
    const { book, name } = current
    const subject = subjectWith(t('News'), name, await newsToken(book))
    if (current?.book !== book) return
    showCompose(
      write,
      { to: MAILBOX, subject, body: t('With this email I ask Postpaid to write to me about “{name}”.', { name }) },
      address.value.trim(),
    )
  }
  address.addEventListener('input', prepare)
  write.addEventListener('click', () =>
    setTimeout(() => {
      // after the browser follows the link
      if (address.value.trim()) localStorage.setItem(MINE, address.value.trim())
      waiting.hidden = false
    }),
  )
  return {
    show(about) {
      root.hidden = !about
      if (!about) return
      const another = current?.book !== about.book
      current = about
      box.hidden = about.on
      on.hidden = !about.on
      if (!another) return
      box.open = false
      waiting.hidden = true
      address.value = about.from ?? localStorage.getItem(MINE) ?? ''
      prepare()
    },
  }
}
