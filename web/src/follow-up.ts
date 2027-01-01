import { showCompose } from './compose'
import { offer } from './demo'
import { pack } from './details'
import { approvalsLink, copyButton, escrowLink, get, message, shortKey, showAddress } from './dom'
import { detailsOf, idOf, packGroup, unpackGroup } from './group'
import { t, translate } from './i18n'
import { letterToGroupApprover } from './letters'
import { isSimulated, simulateEmail, WALLET_SUBJECT } from './mail'
import { canSendLinks, handIn, progressOfBook, remind, sendGroupLinks, watch, type BookProgress, type Progress } from './mailbox'
import { fits, reasonOf } from './match'
import { currencyOf, receiverWallet } from './money'
import { milestonesOf, type State } from './record'
import { priced, showRow, urlOf, type Doing } from './row'
import { failureOf, feeAccount, getEscrows, refundMilestone } from './stellar'
import { newsBox, readDeliveries } from './story'
import {
  entryOf,
  FILTERS,
  isArriving,
  isSoon,
  nextOf,
  note,
  passes,
  placeOf,
  type Filter,
  type Milestone,
  type Page,
  type Row,
} from './turns'

// Several payments in one page: what was agreed with each person, what comes
// next, who has to do it and what already happened. Whoever pays follows them
// here, and whoever approves does it here too, with one email for each person.

let current: Page | undefined

/** Whoever approves has to know: with a letter of Postpaid, or with one that the payer sends. */
function showApproverLetter({ group, heard, asked, demo, paying, approving, id, packed, rows }: Page) {
  const missing = paying && !approving && !demo && !!asked && !heard?.approver.length && !entryOf(id)?.receipts.approver
  const sending = !!heard?.sending
  get('#to-group-approver').hidden = !missing && !sending
  get('#to-group-approver h2').textContent = sending ? t('Postpaid is sending them…') : t('Send the approver their link')
  get('#to-group-approver p').textContent = sending
    ? t('Each person gets their link, and the approver only one for everyone.')
    : t('It is only one email, and it is already written.')
  get('#to-group-approver .buttons').hidden = sending
  const { subject, text } = letterToGroupApprover(t, { name: group.name, count: rows.length })
  showCompose(get<HTMLAnchorElement>('#write-group-approver'), {
    to: group.approver.email,
    subject,
    body: `${text}\n\n${urlOf(approvalsLink(id, packed))}`,
  })
}

const nameOf = (filter: Filter) =>
  ({
    all: () => t('Everyone'),
    soon: () => t('Due soon'),
    delivered: () => t('Delivered'),
    wallet: () => t('No wallet yet'),
    approve: () => t('To approve'),
    refund: () => t('To refund'),
    paid: () => t('Paid'),
  })[filter]()

const news = newsBox(get('#group-news'))
const doing = (page: Page): Doing => ({
  refund: row => refund(page, row),
  approve: (row, milestone) => approveInDemo(page, row, milestone),
  remind: who => askAgain(page, who),
  refresh: () => refresh(page),
})
/** Shows everything, and returns the introduction of the page. */
function show(page: Page): string {
  const { group, rows, approving, paying } = page
  const all = rows
    .map(row => ({ row, next: nextOf(page, row) }))
    .sort(
      (a, b) =>
        Number(isSoon(b.next)) - Number(isSoon(a.next)) ||
        placeOf(a.next.turn, approving) - placeOf(b.next.turn, approving) ||
        a.row.index - b.row.index,
    )
  const sum = (...states: State[]) =>
    rows
      .flatMap(milestonesOf)
      .filter(({ state }) => states.includes(state))
      .reduce((total, { amount }) => total + amount, 0n)
  const [paid, waiting, refunded] = [sum('paid'), sum('open', 'late', 'expired'), sum('refunded')]
  get('#group-worth').textContent = priced(page, paid + waiting + refunded)
  get('#group-parts').textContent = [
    paid && t('{amount} paid', { amount: priced(page, paid) }),
    waiting && t('{amount} in escrow', { amount: priced(page, waiting) }),
    refunded && t('{amount} refunded', { amount: priced(page, refunded) }),
  ]
    .filter(part => typeof part === 'string')
    .join(', ')
  get('#group-dollars').hidden = currencyOf(rows[0].record.escrow.token) !== 'USDC'
  get('#group-people').textContent = String(rows.length)
  showAddress(get('#group-approver'), group.approver.email)

  const counts = FILTERS.map(filter => [filter, all.filter(({ next }) => passes(filter, next)).length] as const).filter(
    ([filter, count]) => count || filter === 'all' || filter === page.filter,
  )
  get('#group-filter').hidden = counts.length < 3
  get('#group-filter div').replaceChildren(
    ...counts.map(([filter, count]) => {
      const label = document.createElement('label')
      const input = Object.assign(document.createElement('input'), {
        type: 'radio',
        name: 'group-filter',
        value: filter,
        checked: filter === page.filter,
      })
      const words = document.createElement('span')
      words.textContent = `${nameOf(filter)} ${count}`
      label.append(input, words)
      return label
    }),
  )
  get('#group-rows').replaceChildren(
    ...all.filter(({ next }) => passes(page.filter, next)).map(({ row, next }) => showRow(page, row, next, doing(page))),
  )

  const toApprove = all.some(({ next }) => next.toApprove)
  get('#group-help').hidden = !approving || !toApprove
  showAddress(get('#group-from'), group.approver.email)
  get('#group-done').hidden = waiting > 0n || !paid
  showApproverLetter(page)
  offerNext(page)
  // Before it answers, the mailbox may not know these escrows, and it would refuse the email.
  news.show(
    paying && page.posts && page.heard && !page.demo && waiting > 0n
      ? { book: page.packed, name: group.name, on: page.heard.news, from: approving ? group.approver.email : undefined }
      : undefined,
  )
  return waiting === 0n
    ? refunded
      ? t('Every payment has ended.')
      : t('Everything was paid.')
    : approving && !paying
      ? toApprove
        ? t('You approve these payments. Each one needs an email of yours.')
        : rows.some(isArriving)
          ? t('Your approvals arrived. Each payment leaves when its turn comes and the receiver has a wallet.')
          : t('There is nothing left to approve.')
      : approving
        ? t('You pay and approve. What needs attention comes first.')
        : t('You pay. What needs attention comes first.')
}

/** Shows what changed, if the page is still open. */
function refresh(page: Page) {
  if (current !== page || document.body.dataset.view !== 'group') return
  const focused = document.activeElement?.closest('#group-rows .row')?.querySelector('.place')?.textContent
  const chose = document.activeElement?.closest('#group-filter') !== null
  get('#intro').textContent = show(page)
  // The rows are new, and the keyboard goes on where it was.
  if (chose) get<HTMLInputElement>('#group-filter :checked').focus()
  else if (focused)
    [...document.querySelectorAll<HTMLElement>('#group-rows .row')]
      .find(row => row.querySelector('.place')!.textContent === focused)
      ?.querySelector<HTMLElement>('.act > *, summary')
      ?.focus()
}
get('#group-filter').addEventListener('change', event => {
  current!.filter = (event.target as HTMLInputElement).value as Filter
  refresh(current!)
})

// The list moves after a click, so the second one of a double click would approve someone else.
get('#group-rows').addEventListener(
  'click',
  event => {
    if (event.detail < 2) return
    event.preventDefault()
    event.stopPropagation()
  },
  true,
)

async function readAgain(page: Page) {
  const records = await getEscrows(page.group.people.map(({ id }) => id)).catch(() => [])
  for (const [index, record] of records.entries()) if (record) page.rows[index].record = record
}

async function hear(page: Page, heard: BookProgress) {
  const done = ({ people }: BookProgress) =>
    people.map(({ progress }) => Object.keys(progress).filter(about => progress[about].state === 'done').length).join()
  const news = !page.heard || done(page.heard) !== done(heard)
  page.heard = heard
  const handed = await readDeliveries(
    page.packed,
    page.rows.map(({ member: { id }, details, record }, index) => ({ id, details, record, notices: heard.people[index].handed })),
  )
  for (const [index, { progress, letters }] of heard.people.entries())
    Object.assign(page.rows[index], { progress, letters, handed: handed[index] })
  note(
    page.id,
    Object.fromEntries(
      heard.people.flatMap(({ progress }, index) =>
        Object.entries(progress).flatMap(([about, { transaction }]) => (transaction ? [[`${index}:${about}`, transaction]] : [])),
      ),
    ),
  )
  if (news) await readAgain(page)
  refresh(page)
  if (current !== page) return
  const failed = page.rows.flatMap(({ progress, member }) =>
    Object.values(progress).flatMap(({ state, problem }) => (state === 'failed' ? [`${member.name}: ${translate(problem ?? '')}`] : [])),
  )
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
    if (current === page)
      message(
        get('#group-result'),
        'warning',
        t('Not done yet'),
        reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message)
          ? translate(reason.message)
          : t('Stellar Testnet did not answer. Nothing was spent: try again.'),
      )
  }
  refresh(page)
}
/** The bar of the demo writes for the receivers, one after another. */
function offerNext(page: Page) {
  if (!page.paying) return
  const row = page.demo
    ? page.rows.find(({ record, progress }) => !record.wallet && (progress.wallet?.state ?? 'failed') === 'failed')
    : undefined
  offer(
    row && {
      label: t('Simulate the email of {name}', { name: row.member.name.split(' ')[0] }),
      write: () => choose(page, row),
      use: email => give(page, row, { wallet: { state: 'queued' } }, async () => email),
    },
  )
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
  if (sent)
    message(
      get('#group-result'),
      'success',
      t('Reminder sent'),
      t('It is in the same thread as the first email, and the answers do not go to Postpaid. If they do not see it, it may be in Spam.'),
    )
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
    message(
      result,
      'success',
      t('Money refunded'),
      t('{amount} went back to {payer}.', { amount: priced(page, back), payer: shortKey(row.record.escrow.payer) }),
    )
  } catch (reason) {
    message(
      result,
      'warning',
      t('Not refunded yet'),
      translate(reasonOf(failureOf(reason)) ?? 'Stellar Testnet did not answer. Try again.'),
    )
  }
  page.refunding = undefined
  refresh(page)
}

/** Returns the heading of the page, or undefined if the link is not whole. */
export async function openGroup(
  id: string,
  link: string | undefined,
  paying: boolean,
): Promise<[title: string, intro: string, demo: boolean] | undefined> {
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
  const page: Page = {
    id,
    group,
    rows,
    demo,
    paying,
    packed: packGroup(group),
    approving: !paying || !!entry?.self,
    open: new Set(),
    written: new Set(),
    filter: 'all',
  }
  current = page
  get('#group-result').hidden = true
  const intro = show(page)
  listen(page)
  return [group.name, intro, demo]
}

async function listen(page: Page) {
  const { packed, paying, demo, rows } = page
  const ask = () => progressOfBook(packed)
  if (paying && !demo)
    canSendLinks().then(posts => {
      page.posts = posts
      refresh(page)
    })
  const ended = rows.every(row => milestonesOf(row).every(({ state }) => state === 'paid' || state === 'refunded'))
  if (ended) return ask().then(heard => heard && hear(page, heard)) // it has the transactions
  await watch(
    ask,
    heard => hear(page, heard),
    async () => {
      const heard = await ask()
      page.asked = true
      if (!heard) refresh(page)
      // Only the browser of the payer asks for the letters, and the mailbox writes each one once.
      const missing = heard && ((!page.approving && !heard.approver.length) || heard.people.some(({ letters }) => !letters.length))
      if (!missing || !paying || demo || !entryOf(page.id)?.mine) return heard
      return (await sendGroupLinks(packed, page.approving ? 'receiver' : undefined)) ? { ...heard, sending: true } : heard
    },
  )
}

get('#write-group-approver').addEventListener('click', () => {
  const page = current!
  setTimeout(() => {
    // after the browser follows the link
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
