import { formatDate, get, shortKey } from './dom'
import { showFileHelp } from './files'
import { approver, approves, approvesTheirs, chosen, currency, form, people, priced, receiver, total } from './form'
import { showAction } from './funds'
import { MAX_PARTS } from './group'
import { t } from './i18n'
import { dueProblem, emailBy, refundFrom, rows, type Row } from './milestones'
import { MAX_MILESTONES } from './stellar'

// The words of the form that depend on the answers, and the agreement that they make.

const BLANK = '____'
/** The last day of a milestone and the first one to ask for a refund. */
const datesOf = (row: Row) =>
  dueProblem(row) ? { date: BLANK, refund: BLANK } : { date: formatDate(emailBy(row)), refund: formatDate(refundFrom(row)) }
/** What will happen with a list, in words. What is missing shows as a blank. */
function agreementOfMany() {
  const all = rows()
  const last = all.at(-1)!
  const values = {
    count: String(people.found()?.length ?? BLANK),
    amount: total() ? priced(total()) : BLANK,
    approver: approves()?.email ?? BLANK,
    ...datesOf(last),
  }
  return all.length > 1
    ? t(
        '{amount} for {count} people. {approver} approves each milestone of each person with an email, and each one pays an equal part. What is not approved can be refunded to you from a week after its date.',
        values,
      )
    : t(
        '{amount} for {count} people. {approver} approves each one with an email, until the end of {date}. What is not approved can be refunded to you from {refund}.',
        values,
      )
}
/** The same for one person. */
function agreementOfOne() {
  const all = rows()
  const found = receiver.found()
  const values = {
    approver: approves()?.email ?? BLANK,
    amount: total() ? priced(total()) : BLANK,
    receiver: !found ? BLANK : 'email' in found ? found.email : shortKey(found.wallet),
  }
  if (all.length > 1)
    return t(
      'Each email from {approver} releases its milestone to {receiver}, {amount} in all. What nobody collects is refunded to you from a week after its date.',
      values,
    )
  const [row] = all
  return t('If {approver} sends “{subject}” by the end of {date}, {amount} go to {receiver}. If not, you can get a refund from {refund}.', {
    ...values,
    subject: row.subject.value.trim() || BLANK,
    ...datesOf(row),
  })
}

function showMilestones() {
  const all = rows()
  const { many } = form
  for (const [index, { row }] of all.entries()) row.querySelector('.place')!.textContent = String(index + 1)
  get<HTMLButtonElement>('#add').disabled = all.length >= (many ? MAX_PARTS : MAX_MILESTONES)
  get('#add span').textContent = all.length > 1 ? t('Add a milestone') : t('Split it into milestones')
  get('#edit-subjects').hidden = many || get('#milestones').classList.contains('subjects')
  get('#subject-hint').textContent = all[0]?.subject.readOnly
    ? t('The first subject has accents or symbols, so the escrow needs exactly that one.')
    : ''
  get('#total-line').hidden = all.length === 1 && !many
  get('#total').textContent = priced(total())
  const label =
    all.length > 1
      ? currency.value
      : currency.value === 'USDC'
        ? t('Amount in USDC (dollars)')
        : t('Amount in {currency}', { currency: currency.value })
  for (const place of document.querySelectorAll('#milestones .currency')) place.textContent = label
}

function showApprover() {
  const me = chosen('me').checked
  get('#approver-label').textContent = me ? t('Your email') : t('Their email')
  approver.input.autocomplete = me ? 'email' : 'off'
  // Only a few mail services need more than the address.
  get('#sample-help').hidden = !!form.sample || !approver.problem() || !/@/.test(approver.input.value)
  showFileHelp(get('#sample-help'), approver.input.value)
}

/** Writes again everything that depends on the answers. */
export function update() {
  const { many } = form
  get('#last-question').textContent = many ? t('Until when?') : t('How much?')
  get('#name-label').textContent = many ? t('A name for all of it (optional)') : t('Name of the job (optional)')
  showMilestones()
  showApprover()
  const own = approvesTheirs()
  get('#review-note').textContent = [
    !many && receiver.note.dataset.state === 'warning' && receiver.note.textContent,
    own && t('{person} approves their own payment: they can take the money whenever they want.', { person: own }),
  ]
    .filter(Boolean)
    .join(' ')
  const agreement = many ? agreementOfMany() : agreementOfOne()
  for (const place of document.querySelectorAll('.agreement')) place.textContent = agreement
  showAction()
}
