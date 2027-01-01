import { showCompose } from './compose'
import { newCode, pack, signerOf, unpack } from './details'
import { sync } from './account'
import {
  approvalLink,
  copyButton,
  get,
  message,
  myWallet,
  remember,
  remembered,
  rememberTold,
  shortKey,
  showAddress,
  walk,
  workLink,
} from './dom'
import { localize, t, translate } from './i18n'
import { approvalDraft, sendLinks } from './mailbox'
import { fits } from './match'
import { passkeyWallet } from './passkey'
import { findApprover } from './people'
import { milestonesOf, money } from './record'
import { varial, type Record } from './stellar'
import { APPROVER, getWork, isWork, setApprover, subjectsOf } from './trustless'

// For someone who pays with Trustless Work: its escrow names Postpaid as the
// one who approves, and here its admin says whose emails count.
const address = get<HTMLInputElement>('#work-id')
const email = get<HTMLInputElement>('#work-approver')
const save = get<HTMLButtonElement>('#save-approver')
const result = get('#work-result')
let current: { id: string; record: Record } | undefined

/** The private part of the link of the approver, if this browser made it. */
function linkOf(id: string, record: Record) {
  const packed = remembered().find(entry => entry.id === id)?.details
  const details = packed ? unpack(packed) : undefined
  return details && fits(details, record) ? { packed: packed!, details } : undefined
}

function show() {
  const { id = '', record } = current ?? {}
  const { work, escrow } = record ?? {}
  const set = !!escrow?.approver.length
  const told = set && remembered().find(entry => entry.id === id)?.told === 'postpaid'
  walk(get('#work-steps'), [!!work?.named, set, told])
  get('#trustless .who').hidden = !record
  get('#trustless').classList.toggle('single', !record)
  if (!record || !work || !escrow) return

  const link = linkOf(id, record)
  get('#work-told').textContent =
    told && link ? t('Postpaid wrote to {people}. If they do not see it, it may be in Spam.', { people: link.details.approver.email }) : ''
  get('#work-amount').textContent = money(
    escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n),
    escrow,
  )
  get('#work-balance').textContent = work.balance
    ? t('{amount} in escrow', { amount: money(work.balance, escrow) })
    : t('Without a deposit')
  get('#work-admin').textContent = shortKey(escrow.payer)
  if (link) showAddress(get('#work-who'), link.details.approver.email)
  else get('#work-who').textContent = set ? t('Private') : t('Not chosen yet')
  get('#work-milestones').replaceChildren(
    ...milestonesOf({ record }).map(({ index, title, amount, state }) => {
      const row = get<HTMLTemplateElement>('#ledger-row').content.cloneNode(true) as DocumentFragment
      localize(row)
      const place = row.querySelector<HTMLElement>('.place')!
      place.textContent = String(index + 1)
      place.dataset.state = state
      row.querySelector('strong')!.textContent = title
      row.querySelector('.status')!.textContent = state === 'paid' ? t('Paid') : state === 'disputed' ? t('In dispute') : t('To approve')
      row.querySelector('b')!.textContent = money(amount, escrow)
      return row
    }),
  )
  get('#save-from').textContent = shortKey(escrow.payer)
  save.textContent = escrow.payer === myWallet() ? t('Confirm with my wallet') : t('Confirm with Varial')
  get('#work-link').hidden = !link
  get('#work-lost').hidden = !!link
  if (link) {
    const { subject, body } = approvalDraft(link.details, new URL(approvalLink(id, link.packed), location.href).href)
    showCompose(get<HTMLAnchorElement>('#send-work'), { to: link.details.approver.email, subject, body })
  }
}

/** @returns the heading of the page */
export async function openWork(id = ''): Promise<[title: string, intro: string]> {
  current = undefined
  result.hidden = true
  get('#work-error').textContent = get('#work-approver-error').textContent = ''
  if (id) {
    address.value = id
    const record = isWork(id) ? await getWork(id) : undefined
    if (record) current = { id, record }
    get('#work-error').textContent = !record
      ? t('This is not an escrow of Trustless Work that Postpaid can approve. It has to be a multi-release one, version 2, on testnet.')
      : record.work!.named
        ? ''
        : t('This escrow does not name Postpaid. Create it with the address above as its approver and its release signer.')
  }
  show()
  return [
    current?.record.work?.title || t('Approve in Trustless Work'),
    t('Trustless Work holds the money. With Postpaid, whoever approves only sends an email.'),
  ]
}

copyButton(get<HTMLButtonElement>('#copy-postpaid'), () => APPROVER)
get('#postpaid-address').textContent = APPROVER
get('#open-work').addEventListener('submit', event => {
  event.preventDefault()
  const id = address.value.trim().match(/C[A-Z2-7]{55}/)?.[0] ?? ''
  if (!id) get('#work-error').textContent = t('Write the address of the escrow. It starts with C.')
  else if (location.hash === workLink(id))
    dispatchEvent(new HashChangeEvent('hashchange')) // to look again
  else location.hash = workLink(id)
})

get('#name-approver').addEventListener('submit', async event => {
  event.preventDefault()
  const page = current!
  const {
    id,
    record: { escrow, work },
  } = page
  const error = get('#work-approver-error')
  error.textContent = ''
  result.hidden = true
  save.disabled = true
  let kept = false
  try {
    const { email: who, keys } = await findApprover(email.value.trim())
    const code = newCode()
    const wallet = await (escrow.payer === myWallet() ? passkeyWallet() : varial())
    if (wallet.address !== escrow.payer)
      throw new Error(t('That wallet is not the admin of this escrow. Use {wallet}.', { wallet: shortKey(escrow.payer) }))
    // Before it is on Stellar: only this browser has the code that the link needs.
    remember({
      id,
      title: work!.title || t('Approve in Trustless Work'),
      receipts: {},
      mine: true,
      work: true,
      details: pack({
        name: work!.title || 'Trustless Work',
        code,
        subjects: subjectsOf(id, escrow.milestones.length),
        approver: { email: who, keys: keys.map(({ name }) => name) },
        key: keys[0].hash,
      }),
    })
    kept = true
    await setApprover(
      id,
      keys.map(({ hash }) => signerOf(who, hash, code)),
      wallet,
    )
  } catch (reason) {
    const text = reason instanceof Error ? reason.message : ''
    if (!kept)
      error.textContent = text && !/HostError|HTTP|fetch/i.test(text) ? translate(text) : t('Stellar Testnet did not answer. Try again.')
    else
      message(
        result,
        'warning',
        t('Not done yet'),
        text.startsWith('Varial') ? translate(text) : t('It was not confirmed. No money moved. Try again.'),
      )
  }
  save.disabled = false
  if (current !== page) return
  // The answer can get lost after Stellar accepted it.
  if (kept) page.record = (await getWork(id).catch(() => undefined)) ?? page.record
  if (page.record.escrow.approver.length) {
    result.hidden = true
    sync()
    if (await sendLinks(id, linkOf(id, page.record)?.packed ?? '')) rememberTold(id, 'postpaid')
    if (current !== page) return
  }
  show()
})
copyButton(
  get<HTMLButtonElement>('#copy-work'),
  () => new URL(approvalLink(current!.id, linkOf(current!.id, current!.record)!.packed), location.href).href,
)

get('#try-work').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  const status = get('#work-status')
  const page = location.hash
  button.disabled = true
  try {
    const { id, packed } = await (
      await import('./trustless-example')
    ).createExample(step => {
      status.textContent = step
    })
    if (location.hash === page) location.hash = approvalLink(id, packed)
    status.textContent = ''
  } catch (reason) {
    const text = reason instanceof Error ? reason.message : ''
    status.textContent = text.startsWith('There was no test') ? translate(text) : t('Stellar Testnet did not answer. Try again.')
  }
  button.disabled = false
})
