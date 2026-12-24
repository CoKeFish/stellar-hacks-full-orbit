import { newCode, pack, signerOf, subjectHash, type Details } from './details'
import { depositLink, emailDrop, forget, formatAmount, formatDate, get, message, myWallet, parseAmount, remember, shortKey, showAddress } from './dom'
import { localize, t, translate } from './i18n'
import { decodeWords, domainOf, isSimulated, keyHash, MAX_SUBJECT, readEmail, signsForItself, SIMULATED, type SignedEmail } from './mail'
import { passkeyWallet } from './passkey'
import { approverNote, findApprover, findReceiver, receiverNote, type Mailbox } from './people'
import { balanceOf, depositEscrow, getEscrow, MAX_MILESTONES, testWallet, varial, type Wallet } from './stellar'
import { getWallet } from './wallet'

// The payer's page: who approves, who gets paid, what for, and one signature.
const name = get<HTMLInputElement>('#name')
const list = get('#milestones')
const deposit = get<HTMLButtonElement>('#deposit')
const wallets = get<HTMLDialogElement>('#wallets')
const result = get('#deposit-result')
/** An email from the approver, for the services whose keys cannot be found from an address. */
let sample: SignedEmail | undefined
/** The subject that came with the sample, and the field that got it. */
let given: { field: HTMLInputElement, subject: string } | undefined
/** The subject that the app wrote, until the payer writes another. */
let proposed = ''
let edited = false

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
    input, error, lookUp, clear,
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
const receiver = personField('#receiver', () => t('Checking who that is…'), findReceiver, found => receiverNote(found, shortKey))
const addressOf = (person: string) => person.match(/<(.+)>/)![1]

/** Who approves, from the address or from the sample. */
const approves = (): Mailbox | undefined => sample
  ? { email: sample.sender.toLowerCase(), keys: [{ name: sample.keyName, hash: keyHash(sample.modulus) }] } : approver.found()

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
  list.replaceChildren()
  addMilestone().value = propose()
  while (list.children.length < milestones) addMilestone()
}

export function openDeposit(milestones: boolean) {
  if (!edited && !sample) reset(milestones ? 3 : 1)
  result.hidden = true
  showSigner()
  update()
  for (const person of [approver, receiver]) { // the notes are in the language of their moment
    person.clear()
    person.lookUp()
  }
}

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
  get('#sample-help').hidden = !!next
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
    showAddress(get('#sample-sender'), next.sender)
    showSigner()
    suggest(next.subject)
  }
  update()
}

async function open(raw: Uint8Array) {
  try {
    useSample(await readEmail(raw))
    rows()[0].subject.focus()
  } catch (reason) {
    approver.error.textContent = translate(reason instanceof Error ? reason.message : String(reason))
  }
}
emailDrop(get<HTMLButtonElement>('#sample'), get<HTMLInputElement>('#sample-file'), open)
get('#other-approver').addEventListener('click', () => {
  useSample()
  approver.input.focus()
})
get('#simulate-approver').addEventListener('click', () => approver.set(addressOf(SIMULATED.approver)))
get('#simulate-receiver').addEventListener('click', () => receiver.set(addressOf(SIMULATED.receiver)))

/** What will happen, in words. What is missing shows as a blank. */
function summary() {
  const all = rows()
  const blank = '____'
  const found = receiver.found()
  const values = {
    approver: approves()?.email ?? blank, amount: total() ? formatAmount(total()) : blank,
    receiver: !found ? blank : 'email' in found ? found.email : shortKey(found.wallet),
  }
  if (all.length > 1) return t('Each email from {approver} releases its milestone to {receiver}, {amount} XLM in all. What nobody collects is refunded to you from a week after its date.', values)
  const [row] = all
  return t('If {approver} sends “{subject}” by the end of {date}, {amount} XLM go to {receiver}. If not, you can get a refund from {refund}.', {
    ...values, subject: row.subject.value.trim() || blank,
    date: emailBy(row) ? formatDate(emailBy(row)) : blank, refund: emailBy(row) ? formatDate(refundFrom(row)) : blank,
  })
}

function update() {
  const all = rows()
  for (const [index, { row }] of all.entries()) row.querySelector('.place')!.textContent = String(index + 1)
  get<HTMLButtonElement>('#add').disabled = all.length >= MAX_MILESTONES
  const vague = all.some(({ subject }) => subject.value && !/\d/.test(subject.value))
  get('#subject-hint').textContent = [
    all[0]?.subject.readOnly && t('The first subject has accents or symbols, so the escrow needs exactly that one.'),
    vague && t('Better with a reference that only this job has, such as an invoice number. Any email from this person with the same subject can release the money.'),
  ].filter(Boolean).join(' ')
  get('#total').textContent = `${formatAmount(total())} XLM`
  get('#summary').textContent = summary()
  get('#deposit span').textContent = total() ? t('Deposit {amount} XLM', { amount: formatAmount(total()) }) : t('Deposit')
}
get('#deposit-form').addEventListener('input', () => {
  edited = true
  result.hidden = true
  update()
})

get('#pay-myself').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  receiver.error.textContent = ''
  try {
    await receiver.set((await testWallet()).address)
  } catch {
    receiver.error.textContent = t('Could not create a test address. Check your connection and try again.')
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
    [approver.input, approver.error, approves() ? '' : approver.problem() ?? t('Write the email of who approves.')],
    [receiver.input, receiver.error, receiver.found() ? '' : receiver.problem() ?? t('Write who gets paid.')],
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

get('#deposit-form').addEventListener('submit', async event => {
  event.preventDefault()
  await Promise.all([approver.lookUp(), receiver.lookUp()])
  if (!validate()) return
  get('#wallets-title').textContent = t('Deposit {amount} XLM', { amount: formatAmount(total()) })
  walletStatus.textContent = ''
  describeWallet()
  wallets.showModal()
})

const usePasskey = get<HTMLButtonElement>('#use-passkey')
const walletStatus = get('#wallets-status')
/** The wallet that opens with a fingerprint: what tapping it does now. */
async function describeWallet() {
  const address = myWallet()
  const words = usePasskey.querySelector('span')!
  get('#find-passkey').hidden = !!address
  if (!address) return void (words.textContent = t('Creates your wallet in seconds, with test XLM. Nothing to install.'))
  words.textContent = t('Pay with your wallet {wallet}.', { wallet: shortKey(address) })
  const balance = await balanceOf(address).catch(() => undefined)
  if (balance !== undefined) words.textContent = t('Pay with your wallet {wallet}. It has {amount} XLM.', { wallet: shortKey(address), amount: formatAmount(balance) })
}
usePasskey.addEventListener('click', async () => {
  if (myWallet()) return pay(passkeyWallet, t('Confirm with your fingerprint or face…'))
  if (!(await getWallet(usePasskey, walletStatus, 'create', true))) return
  // The device only asks for a fingerprint right after a tap.
  walletStatus.textContent = t('Your wallet is ready. Tap it again to deposit.')
  await describeWallet()
})
get('#find-passkey').addEventListener('click', async ({ currentTarget }) => {
  if (await getWallet(currentTarget as HTMLButtonElement, walletStatus, 'find')) await describeWallet()
})

async function pay(connect: () => Promise<Wallet>, waiting: string) {
  wallets.close()
  const [from, to] = [approves(), receiver.found()]
  if (!from || !to) return
  result.hidden = true
  const subjects = rows().map(subjectOf)
  const code = newCode()
  const namesOf = ({ email, keys }: Mailbox) => ({ email, keys: keys.map(key => key.name) })
  const signersOf = ({ email, keys }: Mailbox) => keys.map(({ hash }) => signerOf(email, hash, code))
  const details: Details = {
    name: name.value.trim() || decodeWords(subjects[0]), code, subjects, approver: namesOf(from), ...'email' in to && { receiver: namesOf(to) },
  }
  const packed = pack(details)
  let id = ''
  const finish = () => {
    useSample()
    approver.set('')
    receiver.set('')
    name.value = ''
    reset()
    location.hash = depositLink(id, packed)
  }
  try {
    busy(t('Opening the wallet…'))
    const wallet = await connect()
    busy(waiting)
    await depositEscrow({
      receiver: 'email' in to ? { tag: 'Email', values: [signersOf(to)] } : { tag: 'Wallet', values: [to.wallet] },
      approver: signersOf(from),
      milestones: rows().map((row, index) => ({
        amount: parseAmount(row.amount.value), subject: subjectHash(subjects[index], code), email_by: BigInt(emailBy(row)), refund_from: BigInt(refundFrom(row)),
      })),
    }, wallet, accepted => {
      // Before the money moves: only this browser has the code that the receiver needs.
      id = accepted
      remember({ id, title: `${details.name}, ${formatAmount(total())} XLM`, details: packed, receipts: {}, mine: true })
    })
    finish()
  } catch (reason) {
    const text = String(reason)
    // The payer said no in Varial, or did not put the finger.
    const canceled = /NotAllowedError|ceremony|not allowed/i.test(text)
    const refused = canceled || reason instanceof Error && /^Varial/.test(reason.message)
    if (id && refused) forget(id)
    // The answer can get lost after the money moved.
    if (id && !refused && await getEscrow(id).catch(() => undefined)) finish()
    else message(result, 'warning', t('The deposit was not made'),
      /balance|#10\)/i.test(text) ? t('The wallet does not have enough XLM. Lower the amount and try again.')
        : canceled ? t('It was not confirmed. No money moved. Try again.')
          : refused ? translate((reason as Error).message)
            : t('Stellar Testnet did not accept it. No money moved. Try again.'))
  }
  busy()
}
get('#use-test').addEventListener('click', () => pay(testWallet, t('Depositing…')))
get('#use-varial').addEventListener('click', () => pay(varial, t('Confirm in Varial…')))
