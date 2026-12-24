import { emailDrop, formatAmount, formatDate, get, message, parseAmount, remember, shortKey, showAddress } from './dom'
import { localize, t, translate } from './i18n'
import { decodeWords, domainOf, isSimulated, keyHash, MAX_SUBJECT, readEmail, signsForItself, SIMULATED, simulateEmail, type SignedEmail } from './mail'
import { findReceiver, noteOf, type Receiver } from './receiver'
import { createPayment, MAX_MILESTONES, testWallet, varial, type Wallet } from './stellar'

// The payer's page: who approves, who gets paid, what for, and one signature.
const name = get<HTMLInputElement>('#name')
const holder = get<HTMLInputElement>('#holder')
const list = get('#milestones')
const deposit = get<HTMLButtonElement>('#deposit')
const wallets = get<HTMLDialogElement>('#wallets')
const result = get('#new-result')
let email: SignedEmail | undefined
/** The subject that came with the email, and the field that got it. */
let given: { field: HTMLInputElement, subject: string } | undefined

const rows = () => [...list.children].map(row => {
  const field = (name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!
  return { row, subject: field('subject'), due: field('due'), amount: field('amount'), error: row.querySelector('.error')! }
})
type Row = ReturnType<typeof rows>[number]

/** The subject to promise. One that travels encoded goes exactly as it was signed. */
const subjectOf = ({ subject }: Row) =>
  subject.readOnly && given ? given.subject : subject.value.trim().replace(/\s+/g, ' ')
/** Days to collect after the last moment to send the email. */
const DAYS_TO_CLAIM = 7
/** The last second of the chosen day, where the payer is. */
const emailBy = ({ due }: Row) => due.value ? Math.floor(new Date(`${due.value}T23:59:59`).getTime() / 1000) : 0
const claimBy = (row: Row) => emailBy(row) + DAYS_TO_CLAIM * 86400
const total = () => rows().reduce((sum, { amount }) => sum + parseAmount(amount.value), 0n)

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
    rows().at(-1)!.subject.focus()
    update()
  })
  return subject
}
get('#add').addEventListener('click', () => {
  addMilestone().focus()
  update()
})

export function openNew(stages: boolean) {
  if (rows().every(({ subject, amount }) => !subject.value && !amount.value)) {
    list.replaceChildren()
    for (let i = 0; i < (stages ? 3 : 1); i++) addMilestone()
  }
  result.hidden = true
  showSigner()
  update()
  receiver = undefined // they may have chosen another wallet since
  note.textContent = ''
  lookUp()
}

function showSigner() {
  if (!email) return
  const signer = get('#new-signer')
  const domain = domainOf(email.keyName) ?? ''
  const own = signsForItself(email.sender, email.keyName)
  signer.dataset.state = isSimulated(email.keyName) ? '' : own ? 'success' : 'warning'
  signer.textContent = isSimulated(email.keyName) ? t('Simulated sender')
    : own ? t('Signature of {domain} checked', { domain })
      : t('Signed by {domain}, a different domain. Only continue if you trust it to check who sends.', { domain })
}

function showEmail(next?: SignedEmail) {
  email = next
  get('#no-email').hidden = !!next
  get('#with-email').hidden = !next
  get('#email-error').textContent = ''
  if (given) {
    // Take back what the previous email wrote, unless the payer changed it.
    if (given.field.value === decodeWords(given.subject)) given.field.value = ''
    given.field.readOnly = false
    given = undefined
  }
  const [first, ...others] = rows()
  if (next) {
    showAddress(get('#new-sender'), next.sender)
    showSigner()
    if (!first.subject.value) {
      given = { field: first.subject, subject: next.subject }
      first.subject.value = decodeWords(next.subject)
      // Accents travel encoded, and only the sender's server knows how it will
      // encode another text. Such a subject can be used, but not edited.
      first.subject.readOnly = next.subject !== first.subject.value
      let last = first.subject.readOnly ? '' : first.subject.value
      for (const { subject } of others) last = subject.value ||= following(last)
    }
  }
  update()
}

async function open(raw: Uint8Array) {
  try {
    showEmail(await readEmail(raw))
    rows()[0].subject.focus()
  } catch (reason) {
    get('#email-error').textContent = translate(reason instanceof Error ? reason.message : String(reason))
  }
}
emailDrop(get<HTMLButtonElement>('#sample'), get<HTMLInputElement>('#sample-file'), open)
get('#simulate-sender').addEventListener('click', async () => open(await simulateEmail(t('Approved: BK41-1'))))
get('#other-email').addEventListener('click', () => {
  showEmail()
  get('#sample').focus()
})

/** What the payer wrote as the receiver, and who that is once it is known. */
let receiver: { text: string, found?: Receiver, problem?: string, search: Promise<void> } | undefined
const note = get('#holder-note')
let typing: ReturnType<typeof setTimeout>

/** Looks for the receiver, once for each text. */
function lookUp() {
  clearTimeout(typing)
  const text = holder.value.trim()
  if (receiver?.text === text && !receiver.problem) return receiver.search
  const mine: typeof receiver = receiver = { text, search: Promise.resolve() }
  const show = (state: string, words: string) => {
    if (receiver !== mine) return
    note.dataset.state = state
    note.textContent = words
    update()
  }
  if (!text) return mine.search
  if (/[@*]/.test(text)) show('', t('Looking for their wallet…'))
  return mine.search = (async () => {
    try {
      mine.found = await findReceiver(text)
      show(...await noteOf(mine.found, shortKey))
    } catch (reason) {
      mine.found = undefined
      mine.problem = reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
        : t('Stellar Testnet did not answer. Try again.')
      show('', '')
      if (receiver === mine) get('#holder-error').textContent = mine.problem
    }
  })()
}
function setReceiver(text: string) {
  holder.value = text
  get('#holder-error').textContent = ''
  return lookUp()
}
holder.addEventListener('input', () => {
  receiver = undefined
  note.textContent = get('#holder-error').textContent = ''
  clearTimeout(typing)
  typing = setTimeout(lookUp, 700)
})
holder.addEventListener('change', lookUp)
get('#simulate-receiver').addEventListener('click', () => setReceiver(SIMULATED.receiver.match(/<(.+)>/)![1]))

/** What will be promised, in words. What is missing shows as a blank. */
function summary() {
  const all = rows()
  const blank = '____'
  const found = receiver?.found
  const values = {
    sender: email?.sender ?? blank, holder: found?.email ?? (found?.wallet ? shortKey(found.wallet) : blank), amount: total() ? formatAmount(total()) : blank,
  }
  if (all.length > 1) return t('Each email from {sender} releases its part to {holder}, {amount} XLM in all. What nobody collects, you can take back a week after its date.', values)
  const [row] = all
  return t('If {sender} sends “{subject}” by the end of {date}, {amount} XLM go to {holder}. If not, you can take them back from {refund}.', {
    ...values, subject: row.subject.value.trim() || blank,
    date: emailBy(row) ? formatDate(emailBy(row)) : blank, refund: emailBy(row) ? formatDate(claimBy(row)) : blank,
  })
}

function update() {
  const all = rows()
  for (const [index, { row }] of all.entries()) row.querySelector('.place')!.textContent = String(index + 1)
  get<HTMLButtonElement>('#add').disabled = all.length >= MAX_MILESTONES
  const vague = all.some(({ subject }) => subject.value && !/\d/.test(subject.value))
  get('#subject-hint').textContent = [
    all[0]?.subject.readOnly && t('The first subject has accents or symbols, so the payment needs exactly that one.'),
    vague && t('Better with a reference that only this payment has, such as an invoice number. Any email from this sender with the same subject can release it.'),
  ].filter(Boolean).join(' ')
  get('#total').textContent = `${formatAmount(total())} XLM`
  get('#summary').textContent = summary()
  get('#deposit span').textContent = total() ? t('Deposit {amount} XLM', { amount: formatAmount(total()) }) : t('Deposit')
}
get('#new').addEventListener('input', () => {
  result.hidden = true
  update()
})

get('#pay-myself').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  get('#holder-error').textContent = ''
  try {
    await setReceiver((await testWallet()).address)
  } catch {
    get('#holder-error').textContent = t('Could not create a test address. Check your connection and try again.')
  }
  button.disabled = false
})

function subjectProblem(row: Row) {
  const text = subjectOf(row)
  if (!text) return t('Write the subject that releases this amount.')
  if (/[^\x20-\x7e]/.test(text)) return t('Write the subject without accents or symbols. Mail servers change them on the way.')
  if (text.length > MAX_SUBJECT) return t('The subject can have up to {max} characters.', { max: String(MAX_SUBJECT) })
  if (rows().some(other => other.row !== row.row && subjectOf(other) === text)) return t('Each milestone needs its own subject.')
  return ''
}

/** Shows every problem and moves to the first one. */
function validate() {
  const checks: [HTMLElement, Element, string][] = [
    [get('#sample'), get('#email-error'), email ? '' : t('Choose an email, or use the simulated sender.')],
    [holder, get('#holder-error'), receiver?.found ? '' : receiver?.problem ?? t('Write who gets paid.')],
    ...rows().flatMap((row): typeof checks => [
      [row.subject, row.error, subjectProblem(row)],
      [row.due, row.error, emailBy(row) * 1000 > Date.now() ? '' : t('Choose a future date.')],
      [row.amount, row.error, parseAmount(row.amount.value) ? '' : t('Write an amount above zero, such as 12.5.')],
    ]),
  ]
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

get('#new').addEventListener('submit', async event => {
  event.preventDefault()
  await lookUp()
  if (!validate()) return
  get('#wallets-title').textContent = t('Deposit {amount} XLM', { amount: formatAmount(total()) })
  wallets.showModal()
})

async function pay(connect: () => Promise<Wallet>, waiting: string) {
  wallets.close()
  const found = receiver?.found
  if (!email || !found) return
  result.hidden = true
  try {
    busy(t('Opening the wallet…'))
    const wallet = await connect()
    busy(waiting)
    const latin = (value: string) => Uint8Array.from(value, char => char.charCodeAt(0))
    const title = name.value.trim() || decodeWords(subjectOf(rows()[0]))
    const amount = formatAmount(total())
    const { id } = await createPayment({
      holder: found.holder, name: title, sender: latin(email.sender), sender_key: { name: email.keyName, hash: keyHash(email.modulus) },
      milestones: rows().map(row => ({
        amount: parseAmount(row.amount.value), subject: latin(subjectOf(row)), email_by: BigInt(emailBy(row)), claim_by: BigInt(claimBy(row)),
      })),
    }, wallet)
    remember({ id, title: `${title}, ${amount} XLM`, receipts: {} })
    showEmail()
    name.value = ''
    list.replaceChildren()
    addMilestone()
    location.hash = `#/p/${id}`
  } catch (reason) {
    const text = String(reason)
    message(result, 'warning', t('The payment was not created'),
      /balance|#10\)/i.test(text) ? t('The wallet does not have enough XLM. Lower the amount and try again.')
        : /#2\)/.test(text) ? t('You already promised exactly this payment. Change something to make another.')
          : reason instanceof Error && /^Varial/.test(text.replace('Error: ', '')) ? translate(reason.message)
            : t('Stellar Testnet did not accept it. No money moved. Try again.'))
  }
  busy()
}
get('#use-test').addEventListener('click', () => pay(testWallet, t('Depositing…')))
get('#use-varial').addEventListener('click', () => pay(varial, t('Confirm in Varial…')))
