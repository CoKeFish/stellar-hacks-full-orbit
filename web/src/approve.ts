import { explorer } from './claims'
import { showCompose } from './compose'
import type { Handed } from './delivery'
import { pack } from './details'
import { escrowLink, formatDate, formatPercent, get, isOpen, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t, translate } from './i18n'
import { canSimulate, isSimulated, simulateEmail } from './mail'
import { approvalEmail, bookOf, follow, handIn, whenPaid, type BookProgress, type Progress } from './mailbox'
import { currencyOf } from './money'
import { findEscrow, milestonesOf, money, type Found } from './record'
import { lastFor, readDeliveries, showDelivery } from './story'
import { readEscrow, WORK_FEE } from './trustless'

// The approver's page: one button per milestone, which opens the email that
// releases it already written. There is nothing to sign up for or to install.
type Page = Found & {
  demo: boolean
  progress: Progress
  /** What the receiver delivered. */
  handed: Handed[]
  /** The milestone whose email was opened last. */
  last?: number
  /** The mailbox does not answer, so the receiver has to use the email. */
  alone?: boolean
}
let current: Page | undefined
const details = (page: Page) => page.details!

/** How the last email is going. */
function showDone(page: Page) {
  const {
    record: { escrow, work },
    demo,
    progress,
    alone,
  } = page
  const milestones = milestonesOf(page)
  const index = page.last ?? milestones.find(({ index }) => progress[index])?.index
  const done = get('#approval-done')
  done.hidden = index === undefined
  if (index === undefined) return
  const { state, amount } = milestones[index]
  const { state: job, transaction, problem = '' } = progress[index] ?? {}
  const paid = state === 'paid' || job === 'done'
  // Trustless Work takes its part before the receiver gets theirs.
  const received = work ? amount - (amount * BigInt(WORK_FEE + work.fee)) / 10_000n : amount
  const [title, text] = paid
    ? [t('Approved and paid'), t('The receiver already has {amount}.', { amount: money(received, escrow) })]
    : job === 'held'
      ? [t('Approved'), t('The money leaves as soon as the wallet of the receiver is ready.')]
      : job === 'failed'
        ? [t('Not done yet'), translate(problem)]
        : job
          ? [t('Your email arrived'), whenPaid(progress[index])]
          : demo
            ? [
                t('Approved'),
                alone
                  ? page.record.work
                    ? t('Postpaid does not answer now. Nothing was spent: try again in a few minutes.')
                    : t('The demo sends no real email. Now get the money as the receiver.')
                  : whenPaid(),
              ]
            : [t('Did you send it?'), t('That is all. The money leaves when your email arrives, and you can close this page.')]
  done.querySelector('h2')!.textContent = title
  done.querySelector('p')!.textContent = text
  done.toggleAttribute('data-busy', !paid && !alone && (job === 'queued' || job === 'proving' || (demo && !job)))
  done.toggleAttribute('data-paid', paid)
  get('#approval-next').hidden = !demo || !!page.record.work || (!paid && !alone && job !== 'held')
  const receipt = get<HTMLAnchorElement>('#approval-receipt')
  receipt.hidden = !transaction
  receipt.href = `${explorer}/tx/${transaction}`
}

/** Shows the escrow to its approver and returns the title and introduction for the page. */
function show(page: Page): [title: string, intro: string] {
  const {
    id,
    record: { escrow, wallet, created_at, work },
    demo,
    progress,
    last,
  } = page
  const { name, approver, receiver } = details(page)
  const milestones = milestonesOf(page)
  const open = milestones.filter(({ state, index }) => state === 'open' && progress[index]?.state !== 'done')
  const single = milestones.length === 1

  get('#approval-amount').textContent = money(
    (open.length ? open : milestones).reduce((all, { amount }) => all + amount, 0n),
    escrow,
  )
  get('#approval-of').textContent = open.length ? t('To approve') : t('Nothing left to approve')
  if (receiver) showAddress(get('#approval-to'), receiver.email)
  else
    get('#approval-to').textContent =
      new Set(work?.milestones.map(({ receiver }) => receiver)).size > 1 ? t('Several wallets') : shortKey(wallet!)
  get('#approval-dollars').hidden = currencyOf(escrow.token) !== 'USDC'
  get('#approval-due').parentElement!.hidden = !single || !!work
  const percent = formatPercent(WORK_FEE)
  get('#approval-fee').textContent = !work
    ? open.length
      ? t('The money is already in escrow. You pay nothing.')
      : ''
    : work.fee
      ? t('Trustless Work has the money. It keeps {percent}% of each payment, and its platform {platform}%.', {
          percent,
          platform: formatPercent(work.fee),
        })
      : t('Trustless Work has the money and keeps {percent}% of each payment.', { percent })
  get('#approval-due').textContent = formatDate(milestones[0].email_by)
  showAddress(get('#approval-from'), approver.email)
  const waiting = (index: number) => progress[index] && progress[index].state !== 'failed'
  get('#approval-help').hidden = !open.length || (single && (last !== undefined || waiting(0)))
  get<HTMLAnchorElement>('#approval-next').href = escrowLink(id, pack(details(page)))
  showDone(page)
  const toLookAt = open.filter(({ index }) => !waiting(index)).flatMap(({ index }) => lastFor(page.handed, index) ?? [])
  get('#approval-handed').replaceChildren(...toLookAt.map(delivery => showDelivery(delivery, details(page))))

  const list = get('#approvals')
  list.hidden = single && (!open.length || waiting(0) || (demo && last !== undefined))
  list.classList.toggle('single', single)
  const first = open.find(({ index }) => !waiting(index))?.index
  list.replaceChildren(
    ...milestones.map(({ index, title, subject, signed, state, amount, email_by }) => {
      const row = get<HTMLTemplateElement>('#approval-row').content.cloneNode(true) as DocumentFragment
      localize(row)
      const place = row.querySelector<HTMLElement>('.place')!
      place.textContent = String(index + 1)
      place.dataset.state = progress[index]?.state === 'done' ? 'paid' : state
      showSubject(row.querySelector('strong')!, title)
      row.querySelector('.status')!.textContent =
        progress[index]?.state === 'done'
          ? t('Paid')
          : waiting(index)
            ? t('Approved')
            : {
                open: () => (work ? t('To approve') : t('Approve by {date}', { date: formatDate(email_by) })),
                late: () => t('The day to approve it has passed'),
                expired: () => t('The day to approve it has passed'),
                paid: () => t('Paid'),
                refunded: () => t('Refunded'),
                disputed: () => t('In dispute'),
              }[state]()
      const link = row.querySelector('a')!
      const again = last === index
      link.hidden = state !== 'open' || waiting(index)
      link.className = index === first && !again ? 'primary' : 'secondary'
      link.textContent = again && !demo ? t('Open it again') : t('Approve {amount}', { amount: money(amount, escrow) })
      showCompose(link, approvalEmail(details(page), subject), approver.email)
      link.addEventListener('click', async event => {
        if (demo) event.preventDefault()
        if (!demo) return void setTimeout(() => update(page, { last: index })) // after the browser follows the link
        update(page, { last: index })
        const answer = canSimulate(approver.keys)
          ? await handIn(id, pack(details(page)), await simulateEmail(signed!, created_at)).catch(() => undefined)
          : undefined
        if (answer) await hear(page, answer)
        else update(page, { alone: true })
      })
      return row
    }),
  )
  return [
    open.length ? t('Do you approve this payment?') : name,
    toLookAt.length
      ? t('You approve “{name}”. Look at what was delivered: one email of yours releases the money.', { name })
      : open.length
        ? t('You approve “{name}”. One email of yours releases the money.', { name })
        : t('There is nothing left to approve.'),
  ]
}

/** Changes something in the page, if it is still open. */
function update(page: Page, changes: Partial<Page>) {
  Object.assign(page, changes)
  if (current !== page || !isOpen('approve')) return
  const [title, intro] = show(page)
  get('#title').textContent = title
  get('#intro').textContent = intro
}

async function hear(page: Page, progress: Progress) {
  const paid = Object.values(progress).some(({ state }) => state === 'done')
  update(page, { progress, ...(paid && { record: (await readEscrow(page.id).catch(() => undefined)) ?? page.record }) })
}

async function hearAll(page: Page, { people: [{ progress, handed }] }: BookProgress) {
  const { id, record } = page
  ;[page.handed] = await readDeliveries(bookOf(id, pack(details(page))), [{ id, details: details(page), record, notices: handed }])
  await hear(page, progress)
}

/** Returns the heading of the page, or undefined if the link is not whole. */
export async function openApproval(id: string, packed?: string): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  const found = await findEscrow(id, packed)
  if (!found?.details) return undefined
  const page: Page = { ...found, demo: found.details.approver.keys.some(isSimulated), progress: {}, handed: [] }
  current = page
  const heading = show(page)
  if (milestonesOf(page).some(({ state }) => state === 'open')) follow(id, pack(found.details), heard => hearAll(page, heard))
  return [...heading, page.demo]
}
