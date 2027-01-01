import { contract, explorer } from './claims'
import { pack } from './details'
import { get, isOpen, message, remember, remembered, shortKey } from './dom'
import { t, translate } from './i18n'
import { bookOf, progressOfBook, whenPaid, type BookProgress, type Progress } from './mailbox'
import { receiptsOf, type Page } from './page'
import { working } from './proving'
import { money } from './record'
import { getEscrow, Status } from './stellar'
import { readDeliveries } from './story'

// The escrow that is on the screen. Each part of its page changes what it knows
// here, and this shows it again and says what happened.

export const result = get('#escrow-result')
export const receipt = get<HTMLAnchorElement>('#receipt')
let current: Page | undefined
export const currentPage = () => current
export const openPage = (page: Page) => {
  current = page
}

let draw: (page: Page) => string = () => ''
/** @param show writes the whole page, and returns its introduction */
export const onChange = (show: typeof draw) => {
  draw = show
}

/** Changes something in the page and shows its next step. */
export function update(changes: Partial<Page>) {
  Object.assign(current!, changes)
  result.hidden = true
  refresh(current!.id)
}

export const ask = async (page: Page) => {
  const heard = await progressOfBook(bookOf(page.id, pack(page.details!)))
  if (heard) await hearAll(page, heard)
}
export async function hearAll(page: Page, heard: BookProgress) {
  const [{ progress, handed }] = heard.people
  const [delivered] = await readDeliveries(bookOf(page.id, pack(page.details!)), [
    { id: page.id, details: page.details!, record: page.record, notices: handed },
  ])
  Object.assign(page, { heard, handed: delivered })
  await hear(page, progress)
}
/** Shows what changed in the mailbox since the last time. */
export async function hear(page: Page, progress: Progress) {
  const before = page.progress
  page.progress = progress
  if (current !== page || working()) return
  const changed = Object.entries(progress)
    .filter(([about, { state }]) => before && before[about]?.state !== state)
    .sort(([a], [b]) => Number(b === 'wallet') - Number(a === 'wallet')) // the payment is the last news, if both came at once
  if (!before || changed.some(([, { state }]) => state === 'done'))
    page.record = (await getEscrow(page.id).catch(() => undefined)) ?? page.record
  if (!refresh(page.id)) return
  for (const [about, { state, transaction = '', problem }] of changed) {
    if (state === 'failed') message(result, 'warning', t('Not done yet'), translate(problem ?? ''))
    if (state === 'held' && !page.paying)
      message(result, 'success', t('Approved'), t('The money leaves as soon as the wallet of the receiver is ready.'))
    if (state !== 'done') continue
    if (about === 'wallet') {
      page.chosen = undefined
      page.changing = page.wrote = false
      refresh(page.id)
      const approved = Object.values(progress).find(({ state }) => state === 'held' || state === 'queued' || state === 'proving')
      if (!page.paying)
        message(result, 'success', t('Wallet confirmed'), approved ? whenPaid(approved) : t('Now only the approval is missing.'))
    } else {
      message(result, 'success', ...sent(page, Number(about)))
      showReceipt(transaction)
    }
  }
}
export const sent = ({ record: { escrow, wallet } }: Page, index: number): [title: string, text: string] => [
  t('{amount} sent', { amount: money(escrow.milestones[index].amount, escrow) }),
  t('It is now in {wallet}. Stellar only saw the proof, not the email.', { wallet: shortKey(wallet ?? '') }),
]

/** @param transaction empty if it is not known here: then the contract has the answer */
export function showReceipt(transaction?: string) {
  receipt.hidden = transaction === undefined
  receipt.href = transaction ? `${explorer}/tx/${transaction}` : `${explorer}/contract/${contract}`
  receipt.querySelector('span')!.textContent = transaction ? t('View transaction') : t('View contract on Stellar')
}

/** Shows the escrow again if the person is still on its page. */
export function refresh(id: string) {
  if (current?.id !== id || !isOpen('escrow', 'deposit')) return false
  get('#intro').textContent = draw(current)
  return true
}

/** Writes down how a milestone ended, without asking the network again. */
export function settle(page: Page, index: number, status: Status, transaction: string) {
  const {
    id,
    record: { escrow, outcomes },
    details,
  } = page
  outcomes[index] = { status, at: BigInt(Math.floor(Date.now() / 1000)) }
  const known = remembered().find(entry => entry.id === id)
  if (!known && !details) return
  const total = escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n)
  remember({
    title: `${details?.name}, ${money(total, escrow)}`,
    details: details ? pack(details) : '',
    ...known,
    id,
    receipts: { ...known?.receipts, ...receiptsOf(page), [index]: transaction },
  })
}
