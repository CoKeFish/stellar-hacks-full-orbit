import { unpack } from './details'
import { amountProblem, forgetDraft, get, parseAmount, remembered, shortKey, showAddress, walk } from './dom'
import { draftFor, isFilled, keep, kindOf, rewrite, setFilled, type Draft } from './draft'
import {
  approver,
  approves,
  busy,
  chosen,
  currency,
  deposit,
  form,
  LAST,
  name,
  onAnswers,
  payees,
  people,
  receiver,
  result,
  stages,
  total,
} from './form'
import { describeWallet, showAction, walletStatus, way } from './funds'
import { t } from './i18n'
import { SIMULATED } from './mail'
import { dueProblem, onMilestones, resetMilestones, rows, showSubjects, subjectProblem } from './milestones'
import { testWallet, type Currency } from './money'
import { passkeyWallet } from './passkey'
import { pay } from './pay'
import { showSigner, useSample } from './sample'
import { varial, type Wallet } from './stellar'
import { update } from './summary'
import { getWallet } from './wallet'

// The payer's form, one question at a time: who receives, who approves and how
// much. What was answered folds into one line, which opens again to change it.
// It pays one person or a list of them. In a list, each one has their amount.

/** Somebody wrote something, so the form is not made again. */
let edited = false
onAnswers(update)
onMilestones(() => {
  update()
  keep()
})

// How the form starts.

function reset(milestones = 1) {
  edited = false
  resetMilestones(milestones)
}
const addressOf = (person: string) => person.match(/<(.+)>/)![1]
const demoList = () =>
  [
    `Ana Ruiz, ana@studio.example, 60, ${t('Logo design')}`,
    `Bruno Díaz, bruno@studio.example, 45, ${t('Menu translation')}`,
    `Carla Mena, carla@studio.example, 30, ${t('Photos of the shop')}`,
    `Diego Paz, diego@studio.example, 25, ${t('Window lettering')}`,
  ].join('\n')
/** Empties the form, or writes the example of the demo. */
function start() {
  const { demo, alone, many } = form
  forgetDraft()
  if (form.sample) useSample()
  reset()
  // Whoever paid before starts from what they chose then.
  const last = demo ? undefined : payments()[0]
  chosen(demo ? (alone ? 'me' : 'other') : last && !last.self ? 'other' : 'me').checked = true
  name.value = !demo ? '' : many ? t('Bakery opening') : t('Bakery website')
  approver.set(demo ? addressOf(SIMULATED.approver) : chosen('me').checked ? myEmail() : '')
  currency.value = 'USDC'
  receiver.set(demo && !many ? addressOf(SIMULATED.receiver) : '')
  people.set(demo && many ? demoList() : '')
  if (demo) rows()[0].amount.value = '100'
  edited = demo === true
  form.reached = 0
  go(0)
}

/**
 * Writes the answers of a link, as if the payer had typed them. Never who
 * approves: whoever wrote the link could put themselves there and take the money.
 */
function fillIn(answers: string) {
  const asked = new URLSearchParams(answers)
  const given = (field: string) => (asked.get(field) ?? '').trim()
  receiver.set(given('receiver'))
  name.value = given('name').slice(0, name.maxLength)
  if (parseAmount(given('amount'))) rows()[0].amount.value = given('amount')
  edited = true
}

/** Opens the question that was open. */
async function goBack(draft: Pick<Draft, 'stage' | 'reached'>, lookingUp: Promise<void>[]) {
  const kind = kindOf()
  const first = draft.stage === 0
  // The first one needs nobody else. For the others, the button waits: it is not the same one there.
  if (first) {
    form.reached = draft.reached
    go(0)
  } else busy(t('Checking…'))
  await Promise.all(lookingUp)
  if (!first) busy()
  if (kind !== kindOf()) return // they already left for another form
  if (!first) form.reached = upTo(draft.reached)
  go(first ? form.stage : upTo(draft.stage))
}

type Opening = { demo?: boolean; alone?: boolean; many?: boolean; milestones?: boolean; answers?: string }
export function openDeposit({ demo = false, alone = false, many = false, milestones, answers }: Opening) {
  const fresh = answers !== undefined && !isFilled(answers)
  let draft: Draft | undefined
  if (form.demo !== demo || form.alone !== alone || form.many !== many || fresh) {
    Object.assign(form, { demo, alone, many })
    get('#by-person').hidden = many
    get('#by-list').hidden = !many
    get('#pay-many').hidden = demo
    get('#milestones').classList.toggle('many', many)
    draft = draftFor(answers) // before the form is emptied
    start()
    if (draft) {
      rewrite(draft)
      edited = true
    } else if (fresh) fillIn(answers)
  }
  setFilled(answers ?? draft?.filled)
  if (!edited && !form.sample) reset(milestones ? 3 : 1)
  result.hidden = true
  showSigner()
  go(form.stage)
  const lookingUp = [approver, payees()].map(person => {
    // the notes are in the language of their moment
    person.clear()
    return person.lookUp()
  })
  if ((draft || form.stage) && !deposit.disabled) goBack(draft ?? { ...form }, lookingUp) // not while it pays
}

// One question at a time.

/** A question, or the one before it whose answer does not work any more. */
const upTo = (question: number) => Math.min(question, !payees().found() ? 0 : !approves() ? 1 : LAST)

/** Opens one question. The ones that were answered show their answer. */
function go(next: number) {
  form.stage = next
  form.reached = Math.max(form.reached, next)
  walk(
    get('#stages'),
    stages.map((_, i) => i !== next && i < form.reached),
  )
  stages[next].querySelector('.now')!.append(get('#deposit-buttons'))
  showAnswers()
  offerKnown()
  update()
  describeWallet()
  if (form.reached) keep()
}
/** What was answered, in the line of each question. */
function showAnswers() {
  const to = receiver.found()
  if (form.many) get('#receiver-answer').textContent = people.note.textContent
  else if (to) {
    if ('email' in to) showAddress(get('#receiver-answer'), to.email)
    else get('#receiver-answer').textContent = shortKey(to.wallet)
  }
  const from = approves()
  if (!from) return
  showAddress(get('#approver-answer'), from.email)
  if (chosen('me').checked) get('#approver-answer').prepend(t('Me'), ', ')
}
for (const [i, step] of stages.entries())
  step.querySelector('.then button')?.addEventListener('click', () => {
    go(i)
    focusFirst()
  })
const focusFirst = () =>
  [...stages[form.stage].querySelectorAll<HTMLElement>('.order :is(input, textarea)')].find(input => input.checkVisibility())?.focus()

// The people of other deposits.

/** The real deposits of this browser, the newest first. */
const payments = () =>
  remembered().flatMap(({ details, mine, demo, work, group, self }) => {
    const known = mine && !demo && !work && !group ? unpack(details) : undefined
    return known ? [{ ...known, self }] : []
  })
/** The address with which this payer approved before. */
const myEmail = () => payments().find(({ self }) => self)?.approver.email ?? ''
/** People from other deposits, so nobody writes the same address twice. */
function offerKnown() {
  const all = form.demo ? [] : payments()
  const offer = (field: typeof receiver | typeof approver, emails: (string | undefined)[]) => {
    get(`#${field.input.id}-known`).replaceChildren(
      ...[...new Set(emails)]
        .filter(email => email !== undefined)
        .slice(0, 4)
        .map(email => {
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'person'
          showAddress(button, email)
          button.addEventListener('click', () => {
            field.set(email)
            get<HTMLFormElement>('#deposit-form').requestSubmit(deposit)
          })
          return button
        }),
    )
  }
  offer(
    receiver,
    all.map(({ receiver }) => receiver?.email),
  )
  offer(approver, chosen('me').checked ? [] : all.filter(({ self }) => !self).map(({ approver }) => approver.email))
}

// What the payer does.

get('#who').addEventListener('change', () => {
  if (form.sample) useSample()
  approver.set(chosen('me').checked ? myEmail() : '')
  offerKnown()
  approver.input.focus()
})
// Whether a wallet can take the money depends on which one it is, and so does what the payer has.
currency.addEventListener('change', async () => {
  payees().clear()
  await payees().lookUp()
  describeWallet()
})
/** What someone is correcting is not a mistake any more. */
function unmark(field: HTMLInputElement) {
  const row = rows().find(({ row }) => row.contains(field))
  if (row) row.error.textContent = ''
  for (const input of row ? [row.subject, row.due, row.amount] : [field]) input.setAttribute('aria-invalid', 'false')
}
get('#deposit-form').addEventListener('input', ({ target }) => {
  edited = true
  result.hidden = true
  if (target instanceof HTMLInputElement) unmark(target)
  update()
  keep()
})

// Until it is corrected, the agreement does not have the date either.
get('#deposit-form').addEventListener('focusout', ({ target }) => {
  const row = rows().find(({ due }) => due === target)
  if (!row?.due.value || !dueProblem(row)) return
  row.error.textContent = dueProblem(row)
  row.due.setAttribute('aria-invalid', 'true')
})

type Check = [field: HTMLElement, output: Element, problem: string]
/** What each question needs before the next one. */
const checksOf = [
  (): Check[] => [[payees().input, payees().error, payees().found() ? '' : (payees().problem() ?? t('Write who receives the money.'))]],
  (): Check[] => [[approver.input, approver.error, approves() ? '' : (approver.problem() ?? t('Write the email of who approves.'))]],
  (): Check[] =>
    rows().flatMap((row): Check[] => {
      const due: Check = [row.due, row.error, dueProblem(row)]
      return form.many
        ? [due]
        : [[row.subject, row.error, subjectProblem(row)], [row.amount, row.error, amountProblem(row.amount.value)], due]
    }),
]
/** Shows every problem of this question and moves to the first one. */
function validate() {
  const checks = checksOf[form.stage]()
  if (form.stage === LAST && !form.many && rows().some(subjectProblem)) showSubjects(true)
  for (const output of new Set(checks.map(([, output]) => output))) {
    output.textContent = checks
      .filter(check => check[1] === output)
      .map(([, , problem]) => problem)
      .filter(Boolean)
      .join(' ')
  }
  for (const [field, , problem] of checks) if (field instanceof HTMLInputElement) field.setAttribute('aria-invalid', String(!!problem))
  const first = checks.find(([, , problem]) => problem)
  first?.[0].focus()
  return !first
}

async function payWith(connect: () => Promise<Wallet>, waiting: string) {
  await pay(connect, waiting, start)
  if (!result.hidden) keep() // it was not paid
}
get('#deposit-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (deposit.disabled) return
  busy(t('Checking…'))
  await Promise.all([approver.lookUp(), payees().lookUp()])
  busy()
  if (!validate()) return
  if (form.stage < LAST) {
    // After changing an answer, back to where the payer was.
    go(upTo(Math.max(form.stage + 1, form.reached)))
    return focusFirst()
  }
  switch (way()) {
    case 'test':
      return payWith(() => testWallet(currency.value as Currency, total()), t('Depositing…'))
    case 'varial':
      return payWith(varial, t('Confirm in Varial…'))
    case 'create':
      if (!(await getWallet(deposit, walletStatus, 'create', [currency.value as Currency, total()]))) return
  }
  // A new wallet asks for the finger again, to pay. A browser that wants another
  // tap for that says no, and the button is there to try again.
  await payWith(passkeyWallet, t('Confirm with your fingerprint or face…'))
  describeWallet()
})
get('#find-passkey').addEventListener('click', async ({ currentTarget }) => {
  if (!(await getWallet(currentTarget as HTMLButtonElement, walletStatus, 'find'))) return
  showAction()
  describeWallet()
})
get('#use-varial').addEventListener('click', () => {
  if (validate()) payWith(varial, t('Confirm in Varial…'))
})
