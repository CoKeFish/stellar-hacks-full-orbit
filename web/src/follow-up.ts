import { showCompose } from './compose'
import type { Handed } from './delivery'
import { offer } from './demo'
import { pack, type Details } from './details'
import { approvalsLink, copyButton, escrowLink, formatDate, get, message, remember, remembered, shortKey, showAddress } from './dom'
import { detailsOf, idOf, packGroup, unpackGroup, type Group, type Member } from './group'
import { localize, t, translate } from './i18n'
import { letterToGroupApprover, letterToReceiver, reminderToApprover, reminderToReceiver } from './letters'
import { isSimulated, simulateEmail, WALLET_SUBJECT } from './mail'
import { approvalEmail, canSendLinks, handIn, canRemind, progressOfBook, remind, sendGroupLinks, watch, whenPaid, type BookProgress, type Progress } from './mailbox'
import { fits, reasonOf } from './match'
import { currencyOf, receiverWallet } from './money'
import { milestonesOf, money, type State } from './record'
import { SOON } from './news'
import { failureOf, feeAccount, getEscrows, refundMilestone, type Record } from './stellar'
import { eventsOf, isDelivered, lastFor, newsBox, readDeliveries, showDelivery, showHistory, type Event } from './story'

// Several payments in one page: what was agreed with each person, what comes
// next, who has to do it and what already happened. Whoever pays follows them
// here, and whoever approves does it here too, with one email for each person.

type Row = {
  index: number
  member: Member
  details: Details
  record: Record
  progress: Progress
  /** When Postpaid wrote to them. */
  letters: number[]
  /** What they delivered. */
  handed: Handed[]
}
type Page = {
  id: string
  group: Group
  packed: string
  rows: Row[]
  /** This person makes the payments. */
  paying: boolean
  /** This person approves them. It can be the same one. */
  approving: boolean
  demo: boolean
  /** What the mailbox said last, and whether it already had time to say something. */
  heard?: BookProgress
  asked?: boolean
  /** Whether the mailbox can write to people. */
  posts?: boolean
  /** The rows whose history is open, and the subjects whose email was opened. */
  open: Set<number>
  written: Set<string>
  /** The row whose money is going back. */
  refunding?: number
  filter: Filter
}
let current: Page | undefined

/** What comes next for someone, in the order in which it needs attention. */
const TURNS = ['refund', 'delivered', 'link', 'wallet', 'approve', 'late', 'busy', 'paid', 'refunded'] as const
type Turn = typeof TURNS[number]
/** Whoever approves can do nothing about a refund, so it goes with what ended. */
const placeOf = (turn: Turn, approving: boolean) => approving && turn === 'refund' ? TURNS.indexOf('paid') - .5 : TURNS.indexOf(turn)
type Milestone = ReturnType<typeof milestonesOf>[number]
type Next = {
  turn: Turn
  /** The milestone that it is about, unless everything ended. */
  about?: Milestone
  /** The one that still needs an approval, which can also come before the wallet. */
  toApprove?: Milestone
}

const MOVING = ['queued', 'proving', 'done']
const jobOf = ({ progress }: Row, about: string | number) => progress[about]?.state ?? 'failed'

const isHeld = ({ progress }: Row) => Object.values(progress).some(({ state }) => state === 'held')

function nextOf(page: Page, row: Row): Next {
  const milestones = milestonesOf(row)
  const first = (wanted: State) => milestones.find(({ state }) => state === wanted)
  const toApprove = milestones.find(({ state, index }) => state === 'open' && jobOf(row, index) === 'failed')
  const moving = milestones.find(({ state, index }) => state !== 'paid' && MOVING.includes(jobOf(row, index)))
  const [expired, open] = [first('expired'), first('open') ?? first('late')]
  if (expired) return { turn: 'refund', about: expired, toApprove }
  if (moving) return { turn: 'busy', about: moving, toApprove }
  if (!open) return { turn: milestones.every(({ state }) => state === 'paid') ? 'paid' : 'refunded' }
  const turn = toApprove && isDelivered(row.handed, toApprove.index) ? 'delivered' : 'approve'
  if (toApprove && !page.paying) return { turn, about: toApprove, toApprove }
  // Too late to approve it, a wallet only matters if the approval already waits for it.
  if (!row.record.wallet && (open.state === 'open' || isHeld(row))) return { turn: hasLink(page, row) ? 'wallet' : 'link', about: toApprove ?? open, toApprove }
  return toApprove ? { turn, about: toApprove, toApprove } : { turn: 'late', about: open }
}
/** Postpaid sends the links. If it cannot, the payer does. */
const hasLink = ({ id, heard, asked, demo }: Page, { index, letters }: Row) =>
  demo || !asked || !!heard?.sending || letters.length > 0 || entryOf(id)?.receipts[`${index}:link`] !== undefined

const isSoon = ({ turn, about }: Next) => ['wallet', 'approve', 'delivered', 'link'].includes(turn) && about?.state === 'open' && Number(about.email_by) - Date.now() / 1000 < SOON

// The parts of the list that someone can look at alone.
const FILTERS = ['all', 'soon', 'delivered', 'wallet', 'approve', 'refund', 'paid'] as const
type Filter = typeof FILTERS[number]
const passes = (filter: Filter, next: Next) => filter === 'all' || (filter === 'soon' ? isSoon(next) : filter === 'wallet' ? next.turn === 'wallet' || next.turn === 'link' : filter === 'approve' ? next.turn === 'approve' || next.turn === 'delivered' : next.turn === filter)
const nameOf = (filter: Filter) => ({
  all: () => t('Everyone'), soon: () => t('Due soon'), delivered: () => t('Delivered'), wallet: () => t('No wallet yet'), approve: () => t('To approve'), refund: () => t('To refund'), paid: () => t('Paid'),
})[filter]()

const entryOf = (id: string) => remembered().find(entry => entry.id === id && entry.group)
/** Writes down something of this group in this browser, and in the account of whoever signed in. */
function note(id: string, receipts: { [about: string]: string }) {
  const entry = entryOf(id)
  if (entry && Object.entries(receipts).some(([about, value]) => entry.receipts[about] !== value)) remember({ ...entry, receipts: { ...entry.receipts, ...receipts } })
}

const urlOf = (link: string) => new URL(link, location.href).href
const totalOf = ({ record: { escrow } }: Row) => escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n)
const priced = (page: Page, amount: bigint) => money(amount, page.rows[0].record.escrow)

/** Who has to do something now, and what. */
function wordsFor(page: Page, row: Row, { turn, about }: Next): string {
  const person = row.member.name
  const words = {
    refund: () => page.refunding === row.index ? t('Refunding…') : t('Nobody approved it in time. The money can go back to the payer.'),
    link: () => t('Send {person} their link.', { person }),
    wallet: () => MOVING.includes(jobOf(row, 'wallet')) ? t('Postpaid is saving their wallet.')
      : isHeld(row) ? t('Already approved. {person} has to choose a wallet.', { person }) : t('{person} has to choose a wallet.', { person }),
    approve: () => !page.approving ? t('{person} has to approve it.', { person: page.group.approver.email })
      : page.written.has(about!.signed!) ? t('Waiting for your email. It can take a minute.') : t('You approve it when the job is done.'),
    delivered: () => !page.approving ? t('Delivered. {person} has to approve it.', { person: page.group.approver.email })
      : page.written.has(about!.signed!) ? t('Waiting for your email. It can take a minute.') : t('Delivered. Approve it if it is right.'),
    late: () => t('The day to approve it has passed'),
    busy: () => whenPaid(row.progress[about!.index]),
    paid: () => t('Paid {date}', { date: formatDate(milestonesOf(row).at(-1)!.at) }),
    refunded: () => t('Refunded {date}', { date: formatDate(milestonesOf(row).at(-1)!.at) }),
  }[turn]()
  return about && page.group.milestones > 1 && turn !== 'link' && turn !== 'wallet' ? `${t('Milestone {number}', { number: String(about.index + 1) })}: ${words}` : words
}

type Action = {
  label: string
  /** The email that it opens, already written. Without one, this page does it. */
  draft?: Parameters<typeof showCompose>[1]
  act?: () => unknown
}
/** What this person can do now about a row, the most important first. */
function actionsFor(page: Page, row: Row, { turn, about, toApprove }: Next): Action[] {
  const { group, demo, paying, approving, id, written } = page
  const { name, email, job } = row.member
  const [amount, what] = [priced(page, totalOf(row)), job ? `${name}, ${job}` : name]
  const actions: Action[] = []
  if (turn === 'refund' && paying && page.refunding === undefined) actions.push({ label: t('Refund {amount}', { amount: priced(page, about!.amount) }), act: () => refund(page, row) })
  if (toApprove && approving) actions.push(demo ? { label: t('Approve {amount}', { amount: priced(page, toApprove.amount) }), act: () => approveInDemo(page, row, toApprove) } : {
    label: written.has(toApprove.signed!) ? t('Open it again') : t('Approve {amount}', { amount: priced(page, toApprove.amount) }),
    draft: approvalEmail({ ...row.details, name: what }, toApprove.subject), act: () => written.add(toApprove.signed!),
  })
  if (!paying || demo) return actions
  const link = urlOf(escrowLink(row.member.id, pack(row.details)))
  const { subject, text } = letterToReceiver(t, { name: row.details.name, amount })
  if (turn === 'link') actions.push({ label: t('Write the email'), draft: { to: email, subject, body: `${text}\n\n${link}` }, act: () => note(id, { [`${row.index}:link`]: String(Date.now()) }) })
  const toApprover = (turn === 'approve' || turn === 'delivered') && !approving
  if (turn === 'wallet' && jobOf(row, 'wallet') === 'failed' || toApprover) {
    const letters = toApprover ? page.heard?.approver ?? [] : row.letters
    if (!page.posts || !letters.length) actions.push({ label: t('Remind them'), draft: toApprover
      ? { to: group.approver.email, subject: `Re: ${letterToGroupApprover(t, { name: group.name, count: page.rows.length }).subject}`, body: `${reminderToApprover(t, { name: what })}\n\n${urlOf(approvalsLink(id, page.packed))}` }
      : { to: email, subject: `Re: ${subject}`, body: `${reminderToReceiver(t, { name: row.details.name, amount })}\n\n${link}` } })
    // Postpaid does it in the thread of its first email, once a day.
    else if (canRemind(letters)) actions.push({ label: t('Remind them'), act: () => askAgain(page, toApprover ? 'approver' : row.index) })
  }
  return actions
}
function showAction(page: Page, { label, draft, act }: Action, main: boolean) {
  const control = document.createElement(draft ? 'a' : 'button')
  control.textContent = label
  control.className = main ? page.approving ? 'primary' : 'secondary' : 'text-link'
  if (control instanceof HTMLButtonElement) {
    control.type = 'button'
    control.addEventListener('click', () => act!())
  } else {
    showCompose(control, draft!, page.approving ? page.group.approver.email : undefined)
    control.addEventListener('click', () => setTimeout(() => { // after the browser follows the link
      act?.()
      refresh(page)
    }))
  }
  return control
}

/** What already happened, with its moment and its transaction. */
function historyOf(page: Page, { record, progress, index, letters, handed }: Row) {
  const receipts = entryOf(page.id)?.receipts ?? {}
  const byHand = receipts[`${index}:link`]
  const more: Event[] = byHand ? [{ at: Number(byHand) / 1000, words: t('You wrote to them with their link') }] : []
  return eventsOf({ record, handed, letters, more, transactionOf: about => about === 'deposit' ? receipts.deposit : progress[about]?.transaction ?? receipts[`${index}:${about}`] })
}

function showRow(page: Page, row: Row, next: Next) {
  const { member, details, index } = row
  const part = get<HTMLTemplateElement>('#follow-row').content.cloneNode(true) as DocumentFragment
  localize(part)
  const find = <T extends HTMLElement>(selector: string) => part.querySelector<T>(selector)!
  const place = find('.place')
  place.textContent = String(index + 1)
  const state = next.turn === 'refund' ? 'expired' : next.turn
  place.dataset.state = state
  find('strong').textContent = member.name
  find('.job').textContent = member.job
  const status = find('.status')
  status.textContent = wordsFor(page, row, next)
  status.dataset.state = state
  const due = find('.due')
  if (next.turn === 'late') due.textContent = t('It can be refunded from {date}', { date: formatDate(next.about!.refund_from) })
  else if (next.about?.state === 'open' && next.turn !== 'busy') due.textContent = t('Until {date}', { date: formatDate(next.about.email_by) })
  due.toggleAttribute('data-soon', isSoon(next))
  find('b').textContent = priced(page, totalOf(row))
  const [first, ...others] = actionsFor(page, row, next)
  if (first) find('.act').append(showAction(page, first, true))

  const history = find<HTMLDetailsElement>('details')
  history.open = page.open.has(index)
  history.addEventListener('toggle', () => page.open[history.open ? 'add' : 'delete'](index))
  showHistory(find('.history'), historyOf(page, row))
  const delivery = next.toApprove && lastFor(row.handed, next.toApprove.index)
  if (delivery) find('.handed').append(showDelivery(delivery, details))
  const more = find('.more')
  more.hidden = !page.paying || page.demo
  more.prepend(...others.map(action => showAction(page, action, false)))
  const write = find<HTMLAnchorElement>('.write')
  write.textContent = t('Write to {person}', { person: member.name })
  const { subject } = letterToReceiver(t, { name: details.name, amount: priced(page, totalOf(row)) })
  showCompose(write, { to: member.email, subject: `Re: ${subject}` }, page.approving ? page.group.approver.email : undefined)
  copyButton(find<HTMLButtonElement>('.copy'), () => urlOf(escrowLink(member.id, pack(details))))
  return part
}

/** Whoever approves has to know: with a letter of Postpaid, or with one that the payer sends. */
function showApproverLetter({ group, heard, asked, demo, paying, approving, id, packed, rows }: Page) {
  const missing = paying && !approving && !demo && !!asked && !heard?.approver.length && !entryOf(id)?.receipts.approver
  const sending = !!heard?.sending
  get('#to-group-approver').hidden = !missing && !sending
  get('#to-group-approver h2').textContent = sending ? t('Postpaid is sending them…') : t('Send the approver their link')
  get('#to-group-approver p').textContent = sending ? t('Each person gets their link, and the approver only one for everyone.') : t('It is only one email, and it is already written.')
  get('#to-group-approver .buttons').hidden = sending
  const { subject, text } = letterToGroupApprover(t, { name: group.name, count: rows.length })
  showCompose(get<HTMLAnchorElement>('#write-group-approver'), { to: group.approver.email, subject, body: `${text}\n\n${urlOf(approvalsLink(id, packed))}` })
}

const news = newsBox(get('#group-news'))
/** Shows everything, and returns the introduction of the page. */
function show(page: Page): string {
  const { group, rows, approving, paying } = page
  const all = rows.map(row => ({ row, next: nextOf(page, row) }))
    .sort((a, b) => Number(isSoon(b.next)) - Number(isSoon(a.next)) || placeOf(a.next.turn, approving) - placeOf(b.next.turn, approving) || a.row.index - b.row.index)
  const sum = (...states: State[]) => rows.flatMap(milestonesOf).filter(({ state }) => states.includes(state)).reduce((total, { amount }) => total + amount, 0n)
  const [paid, waiting, refunded] = [sum('paid'), sum('open', 'late', 'expired'), sum('refunded')]
  get('#group-worth').textContent = priced(page, paid + waiting + refunded)
  get('#group-parts').textContent = [
    paid && t('{amount} paid', { amount: priced(page, paid) }), waiting && t('{amount} in escrow', { amount: priced(page, waiting) }), refunded && t('{amount} refunded', { amount: priced(page, refunded) }),
  ].filter(part => typeof part === 'string').join(', ')
  get('#group-dollars').hidden = currencyOf(rows[0].record.escrow.token) !== 'USDC'
  get('#group-people').textContent = String(rows.length)
  showAddress(get('#group-approver'), group.approver.email)

  const counts = FILTERS.map(filter => [filter, all.filter(({ next }) => passes(filter, next)).length] as const).filter(([filter, count]) => count || filter === 'all' || filter === page.filter)
  get('#group-filter').hidden = counts.length < 3
  get('#group-filter div').replaceChildren(...counts.map(([filter, count]) => {
    const label = document.createElement('label')
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'group-filter', value: filter, checked: filter === page.filter })
    const words = document.createElement('span')
    words.textContent = `${nameOf(filter)} ${count}`
    label.append(input, words)
    return label
  }))
  get('#group-rows').replaceChildren(...all.filter(({ next }) => passes(page.filter, next)).map(({ row, next }) => showRow(page, row, next)))

  const toApprove = all.some(({ next }) => next.toApprove)
  get('#group-help').hidden = !approving || !toApprove
  showAddress(get('#group-from'), group.approver.email)
  get('#group-done').hidden = waiting > 0n || !paid
  showApproverLetter(page)
  offerNext(page)
  // Before it answers, the mailbox may not know these escrows, and it would refuse the email.
  news.show(paying && page.posts && page.heard && !page.demo && waiting > 0n
    ? { book: page.packed, name: group.name, on: page.heard.news, from: approving ? group.approver.email : undefined } : undefined)
  return waiting === 0n ? refunded ? t('Every payment has ended.') : t('Everything was paid.')
    : approving && !paying ? toApprove ? t('You approve these payments. Each one needs an email of yours.') : t('There is nothing left to approve.')
      : approving ? t('You pay and approve. What needs attention comes first.') : t('You pay. What needs attention comes first.')
}

/** Shows what changed, if the page is still open. */
function refresh(page: Page) {
  if (current !== page || document.body.dataset.view !== 'group') return
  const focused = document.activeElement?.closest('#group-rows .row')?.querySelector('.place')?.textContent
  const chose = document.activeElement?.closest('#group-filter') !== null
  get('#intro').textContent = show(page)
  // The rows are new, and the keyboard goes on where it was.
  if (chose) get<HTMLInputElement>('#group-filter :checked').focus()
  else if (focused) [...document.querySelectorAll<HTMLElement>('#group-rows .row')].find(row => row.querySelector('.place')!.textContent === focused)?.querySelector<HTMLElement>('.act > *, summary')?.focus()
}
get('#group-filter').addEventListener('change', event => {
  current!.filter = (event.target as HTMLInputElement).value as Filter
  refresh(current!)
})

// The list moves after a click, so the second one of a double click would approve someone else.
get('#group-rows').addEventListener('click', event => {
  if (event.detail < 2) return
  event.preventDefault()
  event.stopPropagation()
}, true)

async function readAgain(page: Page) {
  const records = await getEscrows(page.group.people.map(({ id }) => id)).catch(() => [])
  for (const [index, record] of records.entries()) if (record) page.rows[index].record = record
}

async function hear(page: Page, heard: BookProgress) {
  const done = ({ people }: BookProgress) => people.map(({ progress }) => Object.keys(progress).filter(about => progress[about].state === 'done').length).join()
  const news = !page.heard || done(page.heard) !== done(heard)
  page.heard = heard
  const handed = await readDeliveries(page.packed, page.rows.map(({ member: { id }, details, record }, index) => ({ id, details, record, notices: heard.people[index].handed })))
  for (const [index, { progress, letters }] of heard.people.entries()) Object.assign(page.rows[index], { progress, letters, handed: handed[index] })
  note(page.id, Object.fromEntries(heard.people.flatMap(({ progress }, index) => Object.entries(progress).flatMap(([about, { transaction }]) => transaction ? [[`${index}:${about}`, transaction]] : []))))
  if (news) await readAgain(page)
  refresh(page)
  if (current !== page) return
  const failed = page.rows.flatMap(({ progress, member }) => Object.values(progress).flatMap(({ state, problem }) => state === 'failed' ? [`${member.name}: ${translate(problem ?? '')}`] : []))
  const result = get('#group-result')
  if (failed.length) message(result, 'warning', t('Not done yet'), failed.join(' '))
  else if (result.dataset.state === 'warning') result.hidden = true
}

const approveInDemo = (page: Page, row: Row, { signed, index }: Milestone) =>
  give(page, row, { [index]: { state: 'queued' } }, () => simulateEmail(signed!, row.record.created_at, page.group.approver.email))
/** Hands in the email of a simulated person: nobody else could send it. */
async function give(page: Page, row: Row, meanwhile: Progress, write: () => Promise<Uint8Array>) {
  const before = row.progress
  row.progress = { ...before, ...meanwhile }
  get('#group-result').hidden = true
  refresh(page)
  try {
    const progress = await handIn(row.member.id, pack(row.details), await write())
    if (!progress) throw new Error('Postpaid does not answer now. Nothing was spent: try again in a few minutes.')
    row.progress = progress
  } catch (reason) {
    row.progress = before
    if (current === page) message(get('#group-result'), 'warning', t('Not done yet'), reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message) : t('Stellar Testnet did not answer. Nothing was spent: try again.'))
  }
  refresh(page)
}
/** The bar of the demo writes for the receivers, one after another. */
function offerNext(page: Page) {
  if (!page.paying) return
  const row = page.demo ? page.rows.find(({ record, progress }) => !record.wallet && (progress.wallet?.state ?? 'failed') === 'failed') : undefined
  offer(row && { label: t('Simulate the email of {name}', { name: row.member.name.split(' ')[0] }), write: () => choose(page, row), use: email => give(page, row, { wallet: { state: 'queued' } }, async () => email) })
}
const choose = async (page: Page, { member: { email }, record }: Row) =>
  simulateEmail(WALLET_SUBJECT + (await receiverWallet(currencyOf(record.escrow.token) ?? 'XLM', email)).address, 0n, email)

async function askAgain(page: Page, who: 'approver' | number) {
  const sent = await remind(page.packed, who)
  const heard = sent ? await progressOfBook(page.packed) : undefined
  if (heard) await hear(page, heard)
  else page.posts = false // the next tap opens an email of the payer
  if (current !== page) return
  refresh(page)
  if (sent) message(get('#group-result'), 'success', t('Reminder sent'), t('It is in the same thread as the first email, and the answers do not go to Postpaid. If they do not see it, it may be in Spam.'))
  else message(get('#group-result'), 'warning', t('Postpaid could not write to them now'), t('Try again to send it from your own email.'))
}

async function refund(page: Page, row: Row) {
  const result = get('#group-result')
  result.hidden = true
  page.refunding = row.index
  refresh(page)
  try {
    const fees = await feeAccount()
    let back = 0n
    for (const { index, amount, state } of milestonesOf(row)) {
      if (state !== 'expired') continue
      note(page.id, { [`${row.index}:${index}`]: await refundMilestone(row.member.id, index, fees) })
      back += amount
    }
    await readAgain(page)
    message(result, 'success', t('Money refunded'), t('{amount} went back to {payer}.', { amount: priced(page, back), payer: shortKey(row.record.escrow.payer) }))
  } catch (reason) {
    message(result, 'warning', t('Not refunded yet'), translate(reasonOf(failureOf(reason)) ?? 'Stellar Testnet did not answer. Try again.'))
  }
  page.refunding = undefined
  refresh(page)
}

/** Returns the heading of the page, or undefined if the link is not whole. */
export async function openGroup(id: string, link: string | undefined, paying: boolean): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  const entry = entryOf(id)
  const group = unpackGroup(link || entry?.details || '')
  if (!group || idOf(group) !== id) return undefined
  const records = await getEscrows(group.people.map(({ id }) => id))
  const rows = group.people.flatMap((member, index): Row[] => {
    const [details, record] = [detailsOf(group, index), records[index]]
    return record && fits(details, record) ? [{ index, member, details, record, progress: {}, letters: [], handed: [] }] : []
  })
  // Anyone can write a link: this one has to say what Stellar says about every escrow.
  if (rows.length < group.people.length) return undefined
  const demo = group.approver.keys.some(isSimulated)
  const page: Page = { id, group, rows, demo, paying, packed: packGroup(group), approving: !paying || !!entry?.self, open: new Set(), written: new Set(), filter: 'all' }
  current = page
  get('#group-result').hidden = true
  const intro = show(page)
  listen(page)
  return [group.name, intro, demo]
}

async function listen(page: Page) {
  const { packed, paying, demo, rows } = page
  const ask = () => progressOfBook(packed)
  if (paying && !demo) canSendLinks().then(posts => {
    page.posts = posts
    refresh(page)
  })
  const ended = rows.every(row => milestonesOf(row).every(({ state }) => state === 'paid' || state === 'refunded'))
  if (ended) return ask().then(heard => heard && hear(page, heard)) // it has the transactions
  await watch(ask, heard => hear(page, heard), async () => {
    const heard = await ask()
    page.asked = true
    if (!heard) refresh(page)
    // Only the browser of the payer asks for the letters, and the mailbox writes each one once.
    const missing = heard && (!page.approving && !heard.approver.length || heard.people.some(({ letters }) => !letters.length))
    if (!missing || !paying || demo || !entryOf(page.id)?.mine) return heard
    return await sendGroupLinks(packed, page.approving ? 'receiver' : undefined) ? { ...heard, sending: true } : heard
  })
}

get('#write-group-approver').addEventListener('click', () => {
  const page = current!
  setTimeout(() => { // after the browser follows the link
    note(page.id, { approver: String(Date.now()) })
    refresh(page)
  })
})
copyButton(get<HTMLButtonElement>('#copy-group-approver'), () => urlOf(approvalsLink(current!.id, current!.packed)))

/** One of the receivers, for whoever wants to see what they see in the demo. */
export function linkOfFirst(details: string) {
  const group = unpackGroup(details)!
  return escrowLink(group.people[0].id, pack(detailsOf(group, 0)))
}
