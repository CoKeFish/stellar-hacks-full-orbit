import { sync } from './account'
import { unpack } from './details'
import { amountProblem, depositLink, emailDrop, forget, forgetDraft, formatDate, get, keepDraft, message, myWallet, parseAmount, followUpLink, readDraft, remember, remembered, shortKey, showAddress, walk, type Remembered } from './dom'
import { showFileHelp } from './files'
import { idOf, MAX_PARTS, unpackGroup } from './group'
import { t, translate } from './i18n'
import { readList, totalOf } from './list'
import { domainOf, isSimulated, keyHash, readEmail, signsForItself, SIMULATED, type SignedEmail } from './mail'
import { canSendLinks } from './mailbox'
import { emailBy, onMilestones, reference, refundFrom, resetMilestones, rewriteMilestones, rows, showSubjects, subjectOf, subjectProblem, suggest, unsuggest, writtenMilestones } from './milestones'
import { addTestMoney, balanceOf, stock, testWallet, TOKENS, type Currency } from './money'
import { orderForMany, orderForOne } from './order'
import { hasPasskeys, passkeyWallet } from './passkey'
import { approverNote, findApprover, findReceiver, receiverNote, type Mailbox } from './people'
import { personField } from './person'
import { money } from './record'
import { getEscrow, MAX_MILESTONES, varial, type Wallet } from './stellar'
import { getWallet } from './wallet'

// The payer's form, one question at a time: who receives, who approves and how
// much. What was answered folds into one line, which opens again to change it.
// It pays one person or a list of them. In a list, each one has their amount.
const name = get<HTMLInputElement>('#name')
const currency = get<HTMLSelectElement>('#currency')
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
/** Somebody wrote something, so the form is not made again. */
let edited = false
/** Gets test money for the wallet that did not have enough. */
let topUp: (() => Promise<unknown>) | undefined

const approver = personField('#approver', {
  searching: () => t('Looking for the key of their mail service…'), find: findApprover, describe: async found => approverNote(found), changed: update,
})
const receiver = personField('#receiver', {
  searching: () => t('Checking who that is…'), find: findReceiver, describe: found => receiverNote(found, token(), shortKey), changed: update,
})
const people = personField('#people', {
  searching: () => t('Checking the list…'), find: text => readList(text, currency.value as Currency), changed: update,
  describe: async found => ['success', t('People: {count}. In all: {amount}.', { count: String(found.length), amount: priced(totalOf(found)) })],
})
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

const token = () => TOKENS[currency.value as Currency]
/** An amount of the chosen currency, with its name. */
const priced = (amount: bigint) => money(amount, { token: token() })
const total = () => many ? totalOf(people.found() ?? []) : rows().reduce((sum, { amount }) => sum + parseAmount(amount.value), 0n)

function reset(milestones = 1) {
  edited = false
  resetMilestones(milestones)
}
onMilestones(() => {
  update()
  keep()
})

const chosen = (who: string) => get<HTMLInputElement>(`#who [value=${who}]`)
const demoList = () => [
  `Ana Ruiz, ana@studio.example, 60, ${t('Logo design')}`, `Bruno Díaz, bruno@studio.example, 45, ${t('Menu translation')}`,
  `Carla Mena, carla@studio.example, 30, ${t('Photos of the shop')}`, `Diego Paz, diego@studio.example, 25, ${t('Window lettering')}`,
].join('\n')
/** Empties the form, or writes the example of the demo. */
function start() {
  forgetDraft()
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

/** The answers of the form that is open. The kind says which one: they are not for another. */
const written = () => ({
  kind: [demo, alone, many].join(), filled, stage, reached, me: chosen('me').checked, name: name.value, currency: currency.value,
  receiver: receiver.input.value, approver: approver.input.value, people: people.input.value, milestones: writtenMilestones(),
})
type Draft = ReturnType<typeof written>
/** An email of the approver is not kept, nor what was written after it. While it pays, nothing is. */
function keep() {
  if (!sample && !deposit.disabled) keepDraft(written())
}
function rewrite(draft: Draft) {
  keepDraft(draft) // until the payer writes something else
  chosen(draft.me ? 'me' : 'other').checked = true
  name.value = draft.name
  currency.value = draft.currency
  for (const [field, text] of [[receiver, draft.receiver], [approver, draft.approver], [people, draft.people]] as const) field.input.value = text
  rewriteMilestones(draft.milestones)
  edited = true
}
/** A question, or the one before it whose answer does not work any more. */
const upTo = (question: number) => Math.min(question, !payees().found() ? 0 : !approves() ? 1 : LAST)
/** Opens the question that was open. */
async function goBack({ kind, ...draft }: Draft, lookingUp: Promise<void>[]) {
  const first = draft.stage === 0
  // The first one needs nobody else. For the others, the button waits: it is not the same one there.
  if (first) {
    reached = draft.reached
    go(0)
  } else busy(t('Checking…'))
  await Promise.all(lookingUp)
  if (!first) busy()
  if (kind !== written().kind) return // they already left for another form
  if (!first) reached = upTo(draft.reached)
  go(first ? stage : upTo(draft.stage))
}

type Form = { demo?: boolean, alone?: boolean, many?: boolean, milestones?: boolean, answers?: string }
export function openDeposit({ answers, milestones, ...form }: Form) {
  const fresh = answers !== undefined && answers !== filled
  let draft: Draft | null = null
  if (demo !== !!form.demo || alone !== !!form.alone || many !== !!form.many || fresh) {
    demo = !!form.demo
    alone = !!form.alone
    many = !!form.many
    get('#by-person').hidden = many
    get('#by-list').hidden = !many
    get('#pay-many').hidden = demo
    get('#milestones').classList.toggle('many', many)
    draft = readDraft<Draft>()
    if (draft?.kind !== written().kind || answers !== undefined && answers !== draft.filled) draft = null
    start()
    if (draft) rewrite(draft)
    else if (fresh) fillIn(answers)
  }
  filled = answers ?? draft?.filled ?? filled
  if (!edited && !sample) reset(milestones ? 3 : 1)
  result.hidden = true
  showSigner()
  go(stage)
  const lookingUp = [approver, payees()].map(person => { // the notes are in the language of their moment
    person.clear()
    return person.lookUp()
  })
  if ((draft || stage) && !deposit.disabled) goBack(draft ?? written(), lookingUp) // not while it pays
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
  if (reached) keep()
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

function useSample(next?: SignedEmail) {
  sample = next
  get('#by-address').hidden = !!next
  get('#by-sample').hidden = !next
  approver.error.textContent = ''
  unsuggest(!!next)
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
  get('#edit-subjects').hidden = many || get('#milestones').classList.contains('subjects')
  get('#add span').textContent = all.length > 1 ? t('Add a milestone') : t('Split it into milestones')
  get('#total-line').hidden = all.length === 1 && !many
  get('#approver-label').textContent = chosen('me').checked ? t('Your email') : t('Their email')
  approver.input.autocomplete = chosen('me').checked ? 'email' : 'off'
  // Only a few mail services need more than the address.
  get('#sample-help').hidden = !!sample || !approver.problem() || !/@/.test(approver.input.value)
  showFileHelp(get('#sample-help'), approver.input.value)
  get('#subject-hint').textContent = all[0]?.subject.readOnly ? t('The first subject has accents or symbols, so the escrow needs exactly that one.') : ''
  get('#total').textContent = priced(total())
  for (const label of document.querySelectorAll('#milestones .currency')) label.textContent = all.length > 1 ? currency.value : currency.value === 'USDC' ? t('Amount in USDC (dollars)') : t('Amount in {currency}', { currency: currency.value })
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
  keep()
})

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
    go(upTo(Math.max(stage + 1, reached)))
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

async function pay(connect: () => Promise<Wallet>, waiting: string) {
  const [from, one, list] = [approves(), receiver.found(), people.found()]
  const terms = from && { name: name.value.trim(), token: token(), approver: from, dates: rows().map(row => ({ email_by: BigInt(emailBy(row)), refund_from: BigInt(refundFrom(row)) })) }
  const order = terms && (many ? list && orderForMany(terms, list, reference())
    : one && orderForOne(terms, one, rows().map(row => ({ amount: parseAmount(row.amount.value), subject: subjectOf(row) }))))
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
      // And after a reload nobody finds the form ready to pay again.
      ids = accepted
      forgetDraft()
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
  if (!result.hidden) keep() // it was not paid
}
