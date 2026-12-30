import { sync } from './account'
import { newCode, pack, signerOf, subjectHash, unpack, type Details } from './details'
import { amountProblem, depositLink, emailDrop, forget, formatDate, get, message, myWallet, parseAmount, followUpLink, remember, remembered, shortKey, showAddress, walk, type Remembered } from './dom'
import { showFileHelp } from './files'
import { detailsOf, domainIn, idOf, MAX_PARTS, packGroup, split, unpackGroup, type Draft } from './group'
import { localize, t, translate } from './i18n'
import { readList, totalOf, type Payee } from './list'
import { decodeWords, domainOf, isSimulated, keyHash, MAX_SUBJECT, readEmail, signsForItself, SIMULATED, type SignedEmail } from './mail'
import { canSendLinks } from './mailbox'
import { hasPasskeys, passkeyWallet } from './passkey'
import { addTestMoney, balanceOf, stock, testWallet, TOKENS, type Currency } from './money'
import { approverNote, findApprover, findReceiver, receiverNote, type Mailbox } from './people'
import { money } from './record'
import { depositEscrow, depositTogether, getEscrow, MAX_MILESTONES, varial, type Escrow, type Wallet } from './stellar'
import { getWallet } from './wallet'

// The payer's form, one question at a time: who receives, who approves and how
// much. What was answered folds into one line, which opens again to change it.
// It pays one person or a list of them. In a list, each one has their amount.
const name = get<HTMLInputElement>('#name')
const currency = get<HTMLSelectElement>('#currency')
const list = get('#milestones')
const deposit = get<HTMLButtonElement>('#deposit')
const stages = [...document.querySelectorAll<HTMLElement>('#stages > li')]
const LAST = stages.length - 1
/** The question that is open, and the furthest one that the payer got to. */
let stage = 0
let reached = 0
/** The form of the demo comes filled in and pays with a test wallet. */
let demo: boolean | undefined
/** In the example of the demo, the payer also approves. */
let alone = false
/** It pays a list of people. */
let many = false
const result = get('#deposit-result')
/** An email from the approver, for the services whose keys cannot be found from an address. */
let sample: SignedEmail | undefined
/** The subject that came with the sample, and the field that got it. */
let given: { field: HTMLInputElement, subject: string } | undefined
/** The subject that the app wrote, until the payer writes another. */
let proposed = ''
let edited = false
/** Gets test money for the wallet that did not have enough. */
let topUp: (() => Promise<unknown>) | undefined

/** A field that names a person, and who that is once it is known. */
function personField<Found>(id: string, searching: () => string, find: (text: string) => Promise<Found>, describe: (found: Found) => Promise<[state: string, text: string]>) {
  const input = get<HTMLInputElement>(id)
  const note = get(`${id}-note`)
  const error = get(`${id}-error`)
  let last: { text: string, found?: Found, problem?: string, search: Promise<void> } | undefined
  let typing: ReturnType<typeof setTimeout>

  /** Looks for the person, once for each text. */
  function lookUp() {
    clearTimeout(typing)
    const text = input.value.trim()
    if (last?.text === text && !last.problem) return last.search
    const mine: typeof last = last = { text, search: Promise.resolve() }
    const show = (state: string, words: string) => {
      if (last !== mine) return
      note.dataset.state = state
      note.textContent = words
      update()
    }
    if (!text) return mine.search
    if (/[@*]/.test(text)) show('', searching())
    return mine.search = (async () => {
      try {
        const found = await find(text)
        mine.found = found
        show(...await describe(found))
      } catch (reason) {
        mine.found = undefined
        mine.problem = reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
          : t('Stellar Testnet did not answer. Try again.')
        show('', '')
        if (last === mine) error.textContent = mine.problem
      }
    })()
  }
  function clear() {
    last = undefined
    clearTimeout(typing)
    note.textContent = error.textContent = ''
  }
  input.addEventListener('input', () => {
    clear()
    typing = setTimeout(lookUp, 700)
  })
  input.addEventListener('change', lookUp)
  return {
    input, note, error, lookUp, clear,
    set(text: string) {
      input.value = text
      clear()
      return lookUp()
    },
    found: () => last?.found,
    problem: () => last?.problem,
  }
}
const approver = personField('#approver', () => t('Looking for the key of their mail service…'), findApprover, async found => approverNote(found))
const receiver = personField('#receiver', () => t('Checking who that is…'), findReceiver, found => receiverNote(found, token(), shortKey))
const people = personField('#people', () => t('Checking the list…'), text => readList(text, currency.value as Currency),
  async found => ['success', t('People: {count}. In all: {amount}.', { count: String(found.length), amount: priced(totalOf(found)) })])
/** Who gets the money: a person or a list. */
const payees = () => many ? people : receiver
const addressOf = (person: string) => person.match(/<(.+)>/)![1]

/** Who approves, from the address or from the sample. */
const approves = (): Mailbox | undefined => sample
  ? { email: sample.sender.toLowerCase(), keys: [{ name: sample.keyName, hash: keyHash(sample.modulus) }] } : approver.found()

/** Someone who would approve their own payment. It is allowed, but the payer has to know. */
function approvesTheirs() {
  const [email, to] = [approves()?.email.toLowerCase(), receiver.found()]
  const paid = many ? people.found() ?? [] : to && 'email' in to ? [to] : []
  return paid.find(person => person.email.toLowerCase() === email)?.email
}

const rows = () => [...list.children].map(row => {
  const field = (name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!
  return { row, subject: field('subject'), due: field('due'), amount: field('amount'), error: row.querySelector('.error')! }
})
type Row = ReturnType<typeof rows>[number]

/** The subject to wait for. One that travels encoded goes exactly as it was signed. */
const subjectOf = ({ subject }: Row) =>
  subject.readOnly && given ? given.subject : subject.value.trim().replace(/\s+/g, ' ')
/** Days to collect after the last moment to send the email. */
const DAYS_TO_CLAIM = 7
/** The last second of the chosen day, where the payer is. */
const emailBy = ({ due }: Row) => due.value ? Math.floor(new Date(`${due.value}T23:59:59`).getTime() / 1000) : 0
const refundFrom = (row: Row) => emailBy(row) + DAYS_TO_CLAIM * 86400
const token = () => TOKENS[currency.value as Currency]
/** An amount of the chosen currency, with its name. */
const priced = (amount: bigint) => money(amount, { token: token() })
const total = () => many ? totalOf(people.found() ?? []) : rows().reduce((sum, { amount }) => sum + parseAmount(amount.value), 0n)

/** A day for a date field, counted from today or from another day. */
function day(offset: number, from?: string) {
  const date = from ? new Date(`${from}T12:00:00`) : new Date()
  date.setDate(date.getDate() + offset)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}
/** The next one in a series: after "Approved: BK41-1" comes "Approved: BK41-2". */
const following = (subject = '') => /\d$/.test(subject)
  ? subject.replace(/\d+$/, digits => String(BigInt(digits) + 1n).padStart(digits.length, '0')) : ''

let added = 0
function addMilestone() {
  const last = rows().at(-1)
  const copy = get<HTMLTemplateElement>('#milestone').content.cloneNode(true) as DocumentFragment
  localize(copy)
  list.append(copy)
  const { row, subject, due, amount, error } = rows().at(-1)!
  error.id = `milestone-error-${++added}`
  for (const field of [subject, due, amount]) field.setAttribute('aria-describedby', `${field.getAttribute('aria-describedby') ?? ''} ${error.id}`.trim())
  due.min = day(1)
  due.value = day(14, last?.due.value)
  subject.value = last?.subject.readOnly ? '' : following(last?.subject.value.trim())
  row.querySelector('.remove')!.addEventListener('click', () => {
    if (given?.field === subject) given = undefined
    row.remove()
    focusLast()
    update()
  })
  return subject
}
const focusLast = () => {
  const { amount, due } = rows().at(-1)!
  ;(many ? due : amount).focus()
}
get('#add').addEventListener('click', () => {
  addMilestone()
  focusLast()
  update()
})
/** The app writes the subjects. They only show when somebody wants another. */
function showSubjects(open: boolean) {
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
  return proposed = t('Approved: {reference}', { reference: `${reference}-1` })
}
function reset(milestones = 1) {
  edited = false
  showSubjects(false)
  list.replaceChildren()
  addMilestone().value = propose()
  while (list.children.length < milestones) addMilestone()
}

const chosen = (who: string) => get<HTMLInputElement>(`#who [value=${who}]`)
const demoList = () => [
  `Ana Ruiz, ana@studio.example, 60, ${t('Logo design')}`, `Bruno Díaz, bruno@studio.example, 45, ${t('Menu translation')}`,
  `Carla Mena, carla@studio.example, 30, ${t('Photos of the shop')}`, `Diego Paz, diego@studio.example, 25, ${t('Window lettering')}`,
].join('\n')
/** Empties the form, or writes the example of the demo. */
function start() {
  if (sample) useSample()
  reset()
  // Whoever paid before starts from what they chose then.
  const last = demo ? undefined : payments()[0]
  chosen(demo ? alone ? 'me' : 'other' : last && !last.self ? 'other' : 'me').checked = true
  name.value = !demo ? '' : many ? t('Bakery opening') : t('Bakery website')
  approver.set(demo ? addressOf(SIMULATED.approver) : chosen('me').checked ? myEmail() : '')
  currency.value = 'USDC'
  receiver.set(demo && !many ? addressOf(SIMULATED.receiver) : '')
  people.set(demo && many ? demoList() : '')
  if (demo) rows()[0].amount.value = '100'
  edited = demo === true
  reached = 0
  go(0)
}

/** The link that filled in the form, to do it only once. */
let filled: string | undefined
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

type Form = { demo?: boolean, alone?: boolean, many?: boolean, milestones?: boolean, answers?: string }
export function openDeposit({ answers, milestones, ...form }: Form) {
  const fresh = answers !== undefined && answers !== filled
  if (demo !== !!form.demo || alone !== !!form.alone || many !== !!form.many || fresh) {
    demo = !!form.demo
    alone = !!form.alone
    many = !!form.many
    get('#by-person').hidden = many
    get('#by-list').hidden = !many
    get('#pay-many').hidden = demo
    list.classList.toggle('many', many)
    start()
  }
  if (fresh) fillIn(answers)
  filled = answers ?? filled
  if (!edited && !sample) reset(milestones ? 3 : 1)
  result.hidden = true
  showSigner()
  go(stage)
  for (const person of [approver, payees()]) { // the notes are in the language of their moment
    person.clear()
    person.lookUp()
  }
}

/** Opens one question. The ones that were answered show their answer. */
function go(next: number) {
  stage = next
  reached = Math.max(reached, stage)
  walk(get('#stages'), stages.map((_, i) => i !== stage && i < reached))
  stages[stage].querySelector('.now')!.append(get('#deposit-buttons'))
  const to = receiver.found()
  if (many) get('#receiver-answer').textContent = people.note.textContent
  else if (to) {
    if ('email' in to) showAddress(get('#receiver-answer'), to.email)
    else get('#receiver-answer').textContent = shortKey(to.wallet)
  }
  const from = approves()
  if (from) {
    showAddress(get('#approver-answer'), from.email)
    if (chosen('me').checked) get('#approver-answer').prepend(t('Me'), ', ')
  }
  offerKnown()
  update()
  describeWallet()
}
for (const [i, step] of stages.entries()) step.querySelector('.then button')?.addEventListener('click', () => {
  go(i)
  focusFirst()
})

const focusFirst = () => [...stages[stage].querySelectorAll<HTMLElement>('.order :is(input, textarea)')].find(input => input.checkVisibility())?.focus()

/** The real deposits of this browser, the newest first. */
const payments = () => remembered().flatMap(({ details, mine, demo, work, group, self }) => {
  const known = mine && !demo && !work && !group ? unpack(details) : undefined
  return known ? [{ ...known, self }] : []
})
/** The address with which this payer approved before. */
const myEmail = () => payments().find(({ self }) => self)?.approver.email ?? ''
/** People from other deposits, so nobody writes the same address twice. */
function offerKnown() {
  const all = demo ? [] : payments()
  const offer = (field: typeof receiver | typeof approver, emails: (string | undefined)[]) => {
    get(`#${field.input.id}-known`).replaceChildren(...[...new Set(emails)].filter(email => email !== undefined).slice(0, 4).map(email => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'person'
      showAddress(button, email)
      button.addEventListener('click', () => {
        field.set(email)
        get<HTMLFormElement>('#deposit-form').requestSubmit(deposit)
      })
      return button
    }))
  }
  offer(receiver, all.map(({ receiver }) => receiver?.email))
  offer(approver, chosen('me').checked ? [] : all.filter(({ self }) => !self).map(({ approver }) => approver.email))
}
get('#who').addEventListener('change', () => {
  if (sample) useSample()
  approver.set(chosen('me').checked ? myEmail() : '')
  offerKnown()
  approver.input.focus()
})

function showSigner() {
  if (!sample) return
  const signer = get('#sample-signer')
  const domain = domainOf(sample.keyName) ?? ''
  const own = signsForItself(sample.sender, sample.keyName)
  signer.dataset.state = isSimulated(sample.keyName) ? '' : own ? 'success' : 'warning'
  signer.textContent = isSimulated(sample.keyName) ? t('Simulated sender')
    : own ? t('Signature of {domain} checked', { domain })
      : t('Signed by {domain}, a different domain. Only continue if you trust it to check who sends.', { domain })
}

/** Writes the first subject unless the payer did, and numbers the ones that follow. */
function suggest(subject: string) {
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

function useSample(next?: SignedEmail) {
  sample = next
  get('#by-address').hidden = !!next
  get('#by-sample').hidden = !next
  approver.error.textContent = ''
  if (given) {
    // Take back what the previous email wrote, unless the payer changed it.
    const written = given.field.value === decodeWords(given.subject)
    given.field.readOnly = false
    if (written) given.field.value = proposed
    given = undefined
    if (written && !next) suggest(proposed)
  }
  if (next) {
    showSubjects(true)
    showAddress(get('#sample-sender'), next.sender)
    showSigner()
    suggest(next.subject)
  }
  update()
}

async function open(raw: Uint8Array) {
  try {
    useSample(await readEmail(raw))
  } catch (reason) {
    approver.error.textContent = translate(reason instanceof Error ? reason.message : String(reason))
  }
}
emailDrop([get('#sample')], get<HTMLInputElement>('#sample-file'), open)
get('#other-approver').addEventListener('click', () => {
  useSample()
  approver.input.focus()
})
/** What will happen, in words. What is missing shows as a blank. */
function summary() {
  const all = rows()
  const blank = '____'
  if (many) {
    const last = all.at(-1)!
    const values = {
      count: String(people.found()?.length ?? blank), amount: total() ? priced(total()) : blank, approver: approves()?.email ?? blank,
      date: emailBy(last) ? formatDate(emailBy(last)) : blank, refund: emailBy(last) ? formatDate(refundFrom(last)) : blank,
    }
    return all.length > 1
      ? t('{amount} for {count} people. {approver} approves each milestone of each person with an email, and each one pays an equal part. What is not approved can be refunded to you from a week after its date.', values)
      : t('{amount} for {count} people. {approver} approves each one with an email, until the end of {date}. What is not approved can be refunded to you from {refund}.', values)
  }
  const found = receiver.found()
  const values = {
    approver: approves()?.email ?? blank, amount: total() ? priced(total()) : blank,
    receiver: !found ? blank : 'email' in found ? found.email : shortKey(found.wallet),
  }
  if (all.length > 1) return t('Each email from {approver} releases its milestone to {receiver}, {amount} in all. What nobody collects is refunded to you from a week after its date.', values)
  const [row] = all
  return t('If {approver} sends “{subject}” by the end of {date}, {amount} go to {receiver}. If not, you can get a refund from {refund}.', {
    ...values, subject: row.subject.value.trim() || blank,
    date: emailBy(row) ? formatDate(emailBy(row)) : blank, refund: emailBy(row) ? formatDate(refundFrom(row)) : blank,
  })
}

function update() {
  const all = rows()
  for (const [index, { row }] of all.entries()) row.querySelector('.place')!.textContent = String(index + 1)
  get<HTMLButtonElement>('#add').disabled = all.length >= (many ? MAX_PARTS : MAX_MILESTONES)
  get('#last-question').textContent = many ? t('Until when?') : t('How much?')
  get('#name-label').textContent = many ? t('A name for all of it (optional)') : t('Name of the job (optional)')
  get('#edit-subjects').hidden = many || list.classList.contains('subjects')
  get('#add span').textContent = all.length > 1 ? t('Add a milestone') : t('Split it into milestones')
  get('#total-line').hidden = all.length === 1 && !many
  get('#approver-label').textContent = chosen('me').checked ? t('Your email') : t('Their email')
  approver.input.autocomplete = chosen('me').checked ? 'email' : 'off'
  // Only a few mail services need more than the address.
  get('#sample-help').hidden = !!sample || !approver.problem() || !/@/.test(approver.input.value)
  showFileHelp(get('#sample-help'), approver.input.value)
  const vague = all.some(({ subject }) => subject.value && !/\d/.test(subject.value))
  get('#subject-hint').textContent = [
    all[0]?.subject.readOnly && t('The first subject has accents or symbols, so the escrow needs exactly that one.'),
    vague && t('Better with a reference that only this job has, such as an invoice number. Any email from this person with the same subject can release the money.'),
  ].filter(Boolean).join(' ')
  get('#total').textContent = priced(total())
  for (const label of list.querySelectorAll('.currency')) label.textContent = all.length > 1 ? currency.value : currency.value === 'USDC' ? t('Amount in USDC (dollars)') : t('Amount in {currency}', { currency: currency.value })
  const own = approvesTheirs()
  get('#review-note').textContent = [
    !many && receiver.note.dataset.state === 'warning' && receiver.note.textContent,
    own && t('{person} approves their own payment: they can take the money whenever they want.', { person: own }),
  ].filter(Boolean).join(' ')
  for (const agreement of document.querySelectorAll('.agreement')) agreement.textContent = summary()
  if (!deposit.disabled) showAction()
}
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
})

function subjectProblem(row: Row) {
  const text = subjectOf(row)
  if (!text) return t('Write the subject that releases this amount.')
  if (/[^\x20-\x7e]/.test(text)) return t('Write the subject without accents or symbols. Mail servers change them on the way.')
  if (text.length > MAX_SUBJECT) return t('The subject can have up to {max} characters.', { max: String(MAX_SUBJECT) })
  if (rows().some(other => other.row !== row.row && subjectOf(other) === text)) return t('Each milestone needs its own subject.')
  return ''
}

/** Shows every problem of this question and moves to the first one. */
function validate() {
  const to = payees()
  const checks: [HTMLElement, Element, string][] = stage === 0 ? [
    [to.input, to.error, to.found() ? '' : to.problem() ?? t('Write who receives the money.')],
  ] : stage === 1 ? [
    [approver.input, approver.error, approves() ? '' : approver.problem() ?? t('Write the email of who approves.')],
  ] : rows().flatMap((row): typeof checks => [
    ...many ? [] : [
      [row.subject, row.error, subjectProblem(row)],
      [row.amount, row.error, amountProblem(row.amount.value)],
    ] satisfies typeof checks,
    [row.due, row.error, emailBy(row) * 1000 > Date.now() ? '' : t('Choose a future date.')],
  ])
  if (stage === LAST && !many && rows().some(subjectProblem)) showSubjects(true)
  for (const output of new Set(checks.map(([, output]) => output))) {
    output.textContent = checks.filter(check => check[1] === output).map(([, , text]) => text).filter(Boolean).join(' ')
  }
  for (const [field, , text] of checks) if (field instanceof HTMLInputElement) field.setAttribute('aria-invalid', String(!!text))
  const first = checks.find(([, , text]) => text)
  first?.[0].focus()
  return !first
}

function busy(text?: string) {
  deposit.disabled = text !== undefined
  if (text) get('#deposit span').textContent = text
  else update()
}

const walletStatus = get('#wallets-status')
/** How the button of the last question pays: the first time it also creates the wallet. */
const way = () => demo ? 'test' : myWallet() ? 'passkey' : hasPasskeys() ? 'create' : 'varial'
function showAction() {
  const paying = stage === LAST
  get('#deposit span').textContent = !paying ? t('Continue')
    : way() === 'varial' ? t('Pay with Varial')
      : total() ? t('Deposit {amount}', { amount: priced(total()) }) : t('Deposit')
  get('#find-passkey').hidden = !paying || way() !== 'create'
  get('#use-varial').hidden = !paying || way() === 'test' || way() === 'varial'
}
/** Says where the money comes from. */
let links: Promise<boolean> | undefined
/** The payer knows before paying that the others will get an email. */
async function tellAboutLinks() {
  const note = get('#links-note')
  note.textContent = ''
  const to = receiver.found()
  const others = many || to && 'email' in to || chosen('other').checked
  if (!demo && others && await (links ??= canSendLinks()) && stage === LAST) note.textContent = t('Postpaid will send each person their link by email.')
}

async function describeWallet() {
  offerMoney()
  if (stage !== LAST) return
  tellAboutLinks()
  const address = myWallet()
  walletStatus.textContent = {
    test: () => t('The demo pays with test money.'),
    passkey: () => t('From your wallet {wallet}.', { wallet: shortKey(address!) }),
    create: () => t('You pay with your fingerprint or face. Nothing to install.'),
    varial: () => t('This browser cannot use fingerprints or faces.'),
  }[way()]()
  if (way() !== 'passkey') return
  const paying = token()
  const balance = await balanceOf(address!, paying).catch(() => undefined)
  if (balance === undefined || paying !== token() || stage !== LAST) return
  walletStatus.textContent = t('From your wallet {wallet}, which has {amount}.', { wallet: shortKey(address!), amount: priced(balance) })
  offerMoney(balance < total() ? () => addTestMoney(address!, currency.value as Currency, total()) : undefined)
}
function offerMoney(way?: typeof topUp) {
  topUp = way
  get('#top-up').hidden = !way
}
get('#top-up').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  result.hidden = true
  walletStatus.textContent = t('Getting test money…')
  try {
    await topUp!()
    offerMoney()
    walletStatus.textContent = t('The test money arrived.')
    if (way() === 'passkey') await describeWallet()
  } catch (reason) {
    walletStatus.textContent = reason instanceof Error && /^There was no test/.test(reason.message) ? translate(reason.message)
      : t('There was no test {currency} to get now. Try again, or use another currency.', { currency: currency.value })
  }
  button.disabled = false
})

get('#deposit-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (deposit.disabled) return
  busy(t('Checking…'))
  await Promise.all([approver.lookUp(), payees().lookUp()])
  busy()
  if (!validate()) return
  if (stage < LAST) {
    // After changing an answer, back to where the payer was.
    go(Math.max(stage + 1, reached))
    return focusFirst()
  }
  switch (way()) {
    case 'test': return pay(() => testWallet(currency.value as Currency, total()), t('Depositing…'))
    case 'varial': return pay(varial, t('Confirm in Varial…'))
    case 'create': if (!(await getWallet(deposit, walletStatus, 'create', [currency.value as Currency, total()]))) return
  }
  // A new wallet asks for the finger again, to pay. A browser that wants another
  // tap for that says no, and the button is there to try again.
  await pay(passkeyWallet, t('Confirm with your fingerprint or face…'))
  describeWallet()
})
get('#find-passkey').addEventListener('click', async ({ currentTarget }) => {
  if (!(await getWallet(currentTarget as HTMLButtonElement, walletStatus, 'find'))) return
  showAction()
  describeWallet()
})
get('#use-varial').addEventListener('click', () => { if (validate()) pay(varial, t('Confirm in Varial…')) })

/** What the payer signs, and what this browser has to remember of it. */
type Order = {
  title: string
  /** The private part of its link. */
  packed(ids: string[]): string
  /** @returns the transaction */
  send(wallet: Wallet, accepted: (ids: string[]) => void): Promise<string>
}
const namesOf = ({ email, keys }: Mailbox) => ({ email, keys: keys.map(key => key.name) })
const signersOf = ({ email, keys }: Mailbox, code: bigint) => keys.map(({ hash }) => signerOf(email, hash, code))
const termsOf = (amounts: bigint[], subjects: string[], code: bigint): Escrow['milestones'] => rows().map((row, index) => ({
  amount: amounts[index], subject: subjectHash(subjects[index], code), email_by: BigInt(emailBy(row)), refund_from: BigInt(refundFrom(row)),
}))

function orderForOne(from: Mailbox, to: NonNullable<ReturnType<typeof receiver.found>>): Order {
  const [code, subjects] = [newCode(), rows().map(subjectOf)]
  const details: Details = {
    name: name.value.trim() || t('Payment of {amount}', { amount: priced(total()) }), code, subjects, approver: namesOf(from), ...'email' in to && { receiver: namesOf(to) },
  }
  const packed = pack(details)
  const escrow = {
    token: token(), approver: signersOf(from, code),
    receiver: 'email' in to ? { tag: 'Email', values: [signersOf(to, code)] } : { tag: 'Wallet', values: [to.wallet] },
    milestones: termsOf(rows().map(row => parseAmount(row.amount.value)), subjects, code),
  } satisfies Omit<Escrow, 'payer'>
  return {
    title: name.value.trim() ? `${details.name}, ${priced(total())}` : details.name, packed: () => packed,
    send: (wallet, accepted) => depositEscrow(escrow, wallet, id => accepted([id])),
  }
}

/** One escrow for each person, with the same approver and the same dates. */
function orderForMany(from: Mailbox, to: Payee[]): Order {
  const draft: Draft = {
    name: name.value.trim() || t('Payments to {count} people', { count: String(to.length) }), secret: newCode(), reference: proposed.replace(/-1$/, ''),
    approver: namesOf(from), milestones: rows().length, people: to.map(({ name, email, job }) => ({ name, email, job })),
    keys: Object.fromEntries(to.map(person => [domainIn(person.email), namesOf(person).keys])),
  }
  const escrows = to.map((person, index): Omit<Escrow, 'payer'> => {
    const { code, subjects } = detailsOf(draft, index)
    return {
      token: token(), approver: signersOf(from, code), receiver: { tag: 'Email', values: [signersOf(person, code)] },
      milestones: termsOf(split(person.amount, draft.milestones), subjects, code),
    }
  })
  return {
    title: `${draft.name}, ${priced(total())}`,
    packed: ids => packGroup({ ...draft, people: draft.people.map((person, index) => ({ ...person, id: ids[index] })) }),
    send: (wallet, accepted) => depositTogether(escrows, wallet, accepted),
  }
}

async function pay(connect: () => Promise<Wallet>, waiting: string) {
  const [from, one, list] = [approves(), receiver.found(), people.found()]
  const order = from && (many ? list && orderForMany(from, list) : one && orderForOne(from, one))
  if (!order) return
  result.hidden = true
  let ids: string[] = []
  let entry: Remembered | undefined
  let wallet: Wallet | undefined
  const finish = () => {
    sync()
    location.hash = (many ? followUpLink : depositLink)(entry!.id, entry!.details)
    start()
  }
  try {
    busy(t('Opening the wallet…'))
    wallet = await connect()
    busy(waiting)
    const transaction = await order.send(wallet, accepted => {
      // Before the money moves: only this browser has the code that the receivers need.
      ids = accepted
      const details = order.packed(ids)
      remember(entry = {
        id: many ? idOf(unpackGroup(details)!) : ids[0], title: order.title, details, receipts: {}, mine: true, demo, self: chosen('me').checked, ...many && { group: true },
      })
    })
    remember({ ...entry!, receipts: { deposit: transaction } })
    finish()
  } catch (reason) {
    const text = String(reason)
    // The payer said no in Varial, or did not put the finger. Without test money it did not even start.
    const canceled = /NotAllowedError|ceremony|not allowed/i.test(text)
    const refused = canceled || reason instanceof Error && /^(Varial|There was no test)/.test(reason.message)
    if (entry && refused) forget(entry.id)
    // The answer can get lost after the money moved.
    if (entry && !refused && await getEscrow(ids[0]).catch(() => undefined)) finish()
    else {
      // How the contract of a token says that there is not enough of it, or none at all.
      const poor = /balance|trustline|#1[03]\)/i.test(text)
      if (poor && wallet && !wallet.contract && currency.value !== 'XLM') offerMoney(() => stock(wallet!, currency.value as Currency, total()))
      message(result, 'warning', t('The deposit was not made'),
        poor ? t('The wallet does not have enough {currency}. Lower the amount and try again.', { currency: currency.value })
          : canceled ? t('It was not confirmed. No money moved. Try again.')
            : refused ? translate((reason as Error).message)
              : t('Stellar Testnet did not accept it. No money moved. Try again.'))
    }
  }
  busy()
}
