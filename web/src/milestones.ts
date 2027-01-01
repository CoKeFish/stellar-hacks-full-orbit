import { get } from './dom'
import { localize, t } from './i18n'
import { decodeWords, MAX_SUBJECT } from './mail'

// The milestones of the payer's form: the amount, the subject and the last day
// of each one. The app writes the subjects, and they only show when somebody
// wants another.
const list = get('#milestones')

export const rows = () =>
  [...list.children].map(row => {
    const field = (name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!
    return { row, subject: field('subject'), due: field('due'), amount: field('amount'), error: row.querySelector('.error')! }
  })
export type Row = ReturnType<typeof rows>[number]

/** The subject that came with an email of the approver, and the field that got it. */
let given: { field: HTMLInputElement; subject: string } | undefined
/** The subject that the app wrote, until the payer writes another. */
let proposed = ''
/** What the subjects of this deposit have in common, and no other has. */
export const reference = () => proposed.replace(/-1$/, '')

/** The subject to wait for. One that travels encoded goes exactly as it was signed. */
export const subjectOf = ({ subject }: Row) => (subject.readOnly && given ? given.subject : subject.value.trim().replace(/\s+/g, ' '))
/** Days to collect after the last moment to send the email. */
const DAYS_TO_CLAIM = 7
/** The last second of the chosen day, where the payer is. */
export const emailBy = ({ due }: Row) => (due.value ? Math.floor(new Date(`${due.value}T23:59:59`).getTime() / 1000) : 0)
/** The money of a wrong year would wait for it: nobody can cancel an escrow. */
const MAX_DAYS = 365
export const dueProblem = (row: Row) =>
  emailBy(row) * 1000 <= Date.now()
    ? t('Choose a future date.')
    : row.due.value > day(MAX_DAYS)
      ? t('Choose a date within one year. Until then, nobody can take the money back.')
      : ''
export const refundFrom = (row: Row) => emailBy(row) + DAYS_TO_CLAIM * 86400

/** A day for a date field, counted from today or from another day. */
function day(offset: number, from?: string) {
  const date = from ? new Date(`${from}T12:00:00`) : new Date()
  date.setDate(date.getDate() + offset)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}
/** The next one in a series: after "Approved: BK41-1" comes "Approved: BK41-2". */
const following = (subject = '') =>
  /\d$/.test(subject) ? subject.replace(/\d+$/, digits => String(BigInt(digits) + 1n).padStart(digits.length, '0')) : ''

let changed = () => {}
/** @param listener runs when someone adds or removes a milestone */
export const onMilestones = (listener: () => void) => {
  changed = listener
}

let added = 0
function addMilestone() {
  const last = rows().at(-1)
  const copy = get<HTMLTemplateElement>('#milestone').content.cloneNode(true) as DocumentFragment
  localize(copy)
  list.append(copy)
  const { row, subject, due, amount, error } = rows().at(-1)!
  error.id = `milestone-error-${++added}`
  for (const field of [subject, due, amount])
    field.setAttribute('aria-describedby', `${field.getAttribute('aria-describedby') ?? ''} ${error.id}`.trim())
  due.min = day(1)
  due.max = day(MAX_DAYS)
  due.value = day(14, last?.due.value)
  subject.value = last?.subject.readOnly ? '' : following(last?.subject.value.trim())
  row.querySelector('.remove')!.addEventListener('click', () => {
    if (given?.field === subject) given = undefined
    row.remove()
    focusLast()
    changed()
  })
  return subject
}
/** In a list, the amounts are in the list. */
const focusLast = () => {
  const { amount, due } = rows().at(-1)!
  ;(amount.checkVisibility() ? amount : due).focus()
}
get('#add').addEventListener('click', () => {
  addMilestone()
  focusLast()
  changed()
})
export function showSubjects(open: boolean) {
  list.classList.toggle('subjects', open)
  get('#subject-help').hidden = !open
  get('#edit-subjects').hidden = open
}
get('#edit-subjects').addEventListener('click', () => {
  showSubjects(true)
  rows()[0].subject.focus()
})

/**
 * A subject that no other escrow has, so an email about something else cannot
 * release this one. Without letters or digits that look alike.
 */
function propose() {
  const reference = Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[byte % 31]).join('')
  return (proposed = t('Approved: {reference}', { reference: `${reference}-1` }))
}
export function resetMilestones(count: number) {
  showSubjects(false)
  list.replaceChildren()
  addMilestone().value = propose()
  while (list.children.length < count) addMilestone()
}

/** The milestones as they are written, to write them again after the page reloads. */
export const writtenMilestones = () => ({
  proposed,
  open: list.classList.contains('subjects'),
  rows: rows().map(({ subject, due, amount }) => ({ subject: subject.value, due: due.value, amount: amount.value })),
})
export function rewriteMilestones(written: ReturnType<typeof writtenMilestones>) {
  resetMilestones(written.rows.length)
  proposed = written.proposed
  showSubjects(written.open)
  for (const [index, { subject, due, amount }] of rows().entries()) {
    const row = written.rows[index]
    subject.value = row.subject
    due.value = row.due
    amount.value = row.amount
  }
}

/** Writes the first subject unless the payer did, and numbers the ones that follow. */
export function suggest(subject: string) {
  const [first, ...others] = rows()
  if (first.subject.value && first.subject.value !== proposed) return
  first.subject.value = decodeWords(subject)
  // Accents travel encoded, and only the sender's server knows how it will
  // encode another text. Such a subject can be used, but not edited.
  first.subject.readOnly = subject !== first.subject.value
  given = { field: first.subject, subject }
  let last = first.subject.readOnly ? '' : first.subject.value
  for (const { subject } of others) last = subject.value = following(last)
}
/** Takes back what an email wrote, unless the payer changed it. */
export function unsuggest(next: boolean) {
  if (!given) return
  const written = given.field.value === decodeWords(given.subject)
  given.field.readOnly = false
  if (written) given.field.value = proposed
  given = undefined
  if (written && !next) suggest(proposed)
}

/** Something that names one job, such as BK41-1 or an invoice number. “Approved” or “Milestone 1” can be in other emails. */
const hasReference = (subject: string) => subject.split(/\s+/).some(word => /\d/.test(word) && word.replace(/[^a-z\d]/gi, '').length >= 4)

export function subjectProblem(row: Row) {
  const text = subjectOf(row)
  if (!text) return t('Write the subject that releases this amount.')
  if (/[^\x20-\x7e]/.test(text)) return t('Write the subject without accents or symbols. Mail servers change them on the way.')
  if (!hasReference(row.subject.value))
    return t(
      'Add a reference that only this job has, such as an invoice number. Without it, another email from the same person could release the money.',
    )
  if (text.length > MAX_SUBJECT) return t('The subject can have up to {max} characters.', { max: String(MAX_SUBJECT) })
  if (rows().some(other => other.row !== row.row && subjectOf(other) === text)) return t('Each milestone needs its own subject.')
  return ''
}
