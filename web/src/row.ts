import { showCompose } from './compose'
import { pack } from './details'
import { approvalsLink, copyButton, escrowLink, formatDate, get } from './dom'
import { localize, t } from './i18n'
import { letterToGroupApprover, letterToReceiver, reminderToApprover, reminderToReceiver } from './letters'
import { approvalEmail, canRemind, whenPaid } from './mailbox'
import { milestonesOf, money } from './record'
import { eventsOf, lastFor, showDelivery, showHistory, type Event } from './story'
import { entryOf, isHeld, isSoon, jobOf, MOVING, note, type Milestone, type Next, type Page, type Row } from './turns'

// One person in the page of several payments: what comes next, what can be
// done about it and what already happened.

export const urlOf = (link: string) => new URL(link, location.href).href
export const totalOf = ({ record: { escrow } }: Row) => escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n)
export const priced = (page: Page, amount: bigint) => money(amount, page.rows[0].record.escrow)

/** Who has to do something now, and what. */
function wordsFor(page: Page, row: Row, { turn, about }: Next): string {
  const person = row.member.name
  const words = {
    refund: () => (page.refunding === row.index ? t('Refunding…') : t('Nobody approved it in time. The money can go back to the payer.')),
    link: () => t('Send {person} their link.', { person }),
    wallet: () =>
      MOVING.includes(jobOf(row, 'wallet'))
        ? isHeld(row)
          ? t('Already approved. Postpaid is saving their wallet, and then it pays.')
          : t('Postpaid is saving their wallet.')
        : isHeld(row)
          ? t('Already approved. {person} has to choose a wallet.', { person })
          : t('{person} has to choose a wallet.', { person }),
    approve: () =>
      !page.approving
        ? t('{person} has to approve it.', { person: page.group.approver.email })
        : page.written.has(about!.signed!)
          ? t('Waiting for your email. It can take a minute.')
          : t('You approve it when the job is done.'),
    delivered: () =>
      !page.approving
        ? t('Delivered. {person} has to approve it.', { person: page.group.approver.email })
        : page.written.has(about!.signed!)
          ? t('Waiting for your email. It can take a minute.')
          : t('Delivered. Approve it if it is right.'),
    late: () => t('The day to approve it has passed'),
    busy: () => whenPaid(row.progress[about!.index]),
    paid: () => t('Paid {date}', { date: formatDate(milestonesOf(row).at(-1)!.at) }),
    refunded: () => t('Refunded {date}', { date: formatDate(milestonesOf(row).at(-1)!.at) }),
  }[turn]()
  return about && page.group.milestones > 1 && turn !== 'link' && turn !== 'wallet'
    ? `${t('Milestone {number}', { number: String(about.index + 1) })}: ${words}`
    : words
}

/** What the page does when someone presses a button of a row. */
export type Doing = {
  refund: (row: Row) => unknown
  /** Only in the demo: everybody else approves with their own email. */
  approve: (row: Row, milestone: Milestone) => unknown
  remind: (who: 'approver' | number) => unknown
  refresh: () => void
}
type Action = {
  label: string
  /** The email that it opens, already written. Without one, this page does it. */
  draft?: Parameters<typeof showCompose>[1]
  act?: () => unknown
}
/** What this person can do now about a row, the most important first. */
function actionsFor(page: Page, row: Row, { turn, about, toApprove }: Next, does: Doing): Action[] {
  const { group, demo, paying, approving, id, written } = page
  const { name, email, job } = row.member
  const [amount, what] = [priced(page, totalOf(row)), job ? `${name}, ${job}` : name]
  const actions: Action[] = []
  if (turn === 'refund' && paying && page.refunding === undefined)
    actions.push({ label: t('Refund {amount}', { amount: priced(page, about!.amount) }), act: () => does.refund(row) })
  if (toApprove && approving)
    actions.push(
      demo
        ? { label: t('Approve {amount}', { amount: priced(page, toApprove.amount) }), act: () => does.approve(row, toApprove) }
        : {
            label: written.has(toApprove.signed!) ? t('Open it again') : t('Approve {amount}', { amount: priced(page, toApprove.amount) }),
            draft: approvalEmail({ ...row.details, name: what }, toApprove.subject),
            act: () => written.add(toApprove.signed!),
          },
    )
  if (!paying || demo) return actions
  const link = urlOf(escrowLink(row.member.id, pack(row.details)))
  const { subject, text } = letterToReceiver(t, { name: row.details.name, amount })
  if (turn === 'link')
    actions.push({
      label: t('Write the email'),
      draft: { to: email, subject, body: `${text}\n\n${link}` },
      act: () => note(id, { [`${row.index}:link`]: String(Date.now()) }),
    })
  const toApprover = (turn === 'approve' || turn === 'delivered') && !approving
  if ((turn === 'wallet' && jobOf(row, 'wallet') === 'failed') || toApprover) {
    const letters = toApprover ? (page.heard?.approver ?? []) : row.letters
    if (!page.posts || !letters.length)
      actions.push({
        label: t('Remind them'),
        draft: toApprover
          ? {
              to: group.approver.email,
              subject: `Re: ${letterToGroupApprover(t, { name: group.name, count: page.rows.length }).subject}`,
              body: `${reminderToApprover(t, { name: what })}\n\n${urlOf(approvalsLink(id, page.packed))}`,
            }
          : { to: email, subject: `Re: ${subject}`, body: `${reminderToReceiver(t, { name: row.details.name, amount })}\n\n${link}` },
      })
    // Postpaid does it in the thread of its first email, once a day.
    else if (canRemind(letters)) actions.push({ label: t('Remind them'), act: () => does.remind(toApprover ? 'approver' : row.index) })
  }
  return actions
}
function showAction(page: Page, { label, draft, act }: Action, main: boolean, refresh: () => void) {
  const control = document.createElement(draft ? 'a' : 'button')
  control.textContent = label
  control.className = main ? (page.approving ? 'primary' : 'secondary') : 'text-link'
  if (control instanceof HTMLButtonElement) {
    control.type = 'button'
    control.addEventListener('click', () => act!())
  } else {
    showCompose(control, draft!, page.approving ? page.group.approver.email : undefined)
    control.addEventListener('click', () =>
      setTimeout(() => {
        // after the browser follows the link
        act?.()
        refresh()
      }),
    )
  }
  return control
}

/** What already happened, with its moment and its transaction. */
function historyOf(page: Page, { record, progress, index, letters, handed }: Row) {
  const receipts = entryOf(page.id)?.receipts ?? {}
  const byHand = receipts[`${index}:link`]
  const more: Event[] = byHand ? [{ at: Number(byHand) / 1000, words: t('You wrote to them with their link') }] : []
  return eventsOf({
    record,
    handed,
    letters,
    more,
    transactionOf: about => (about === 'deposit' ? receipts.deposit : (progress[about]?.transaction ?? receipts[`${index}:${about}`])),
  })
}

export function showRow(page: Page, row: Row, next: Next, does: Doing) {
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
  else if (next.about?.state === 'open' && next.turn !== 'busy')
    due.textContent = t('Until {date}', { date: formatDate(next.about.email_by) })
  due.toggleAttribute('data-soon', isSoon(next))
  find('b').textContent = priced(page, totalOf(row))
  const [first, ...others] = actionsFor(page, row, next, does)
  if (first) find('.act').append(showAction(page, first, true, does.refresh))

  const history = find<HTMLDetailsElement>('details')
  history.open = page.open.has(index)
  history.addEventListener('toggle', () => page.open[history.open ? 'add' : 'delete'](index))
  showHistory(find('.history'), historyOf(page, row))
  const delivery = next.toApprove && lastFor(row.handed, next.toApprove.index)
  if (delivery) find('.handed').append(showDelivery(delivery, details))
  const more = find('.more')
  more.hidden = !page.paying || page.demo
  more.prepend(...others.map(action => showAction(page, action, false, does.refresh)))
  const write = find<HTMLAnchorElement>('.write')
  write.textContent = t('Write to {person}', { person: member.name })
  const { subject } = letterToReceiver(t, { name: details.name, amount: priced(page, totalOf(row)) })
  showCompose(write, { to: member.email, subject: `Re: ${subject}` }, page.approving ? page.group.approver.email : undefined)
  copyButton(find<HTMLButtonElement>('.copy'), () => urlOf(escrowLink(member.id, pack(details))))
  return part
}
