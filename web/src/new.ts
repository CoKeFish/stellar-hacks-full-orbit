import { emailDrop, formatAmount, formatDate, get, message, parseAmount, remember, shortKey, showAddress } from './dom'
import { decodeWords, domainOf, isSimulated, keyHash, MAX_SUBJECT, readEmail, signsForItself, simulateEmail, SIMULATED_SUBJECT, type SignedEmail } from './mail'
import { createPayment, isAddress, testWallet, varial, type Wallet } from './stellar'

// The payer's page: which email, who gets paid, one signature.
const subject = get<HTMLInputElement>('#new-subject')
const holder = get<HTMLInputElement>('#holder')
const amount = get<HTMLInputElement>('#amount')
const deadline = get<HTMLInputElement>('#deadline')
const deposit = get<HTMLButtonElement>('#deposit')
const wallets = get<HTMLDialogElement>('#wallets')
const result = get('#new-result')
let email: SignedEmail | undefined

const day = (offset: number) => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}
/** Days to collect after the last moment to send the email. */
const DAYS_TO_CLAIM = 7
/** The last second of the chosen day, where the payer is. */
const emailBy = () => deadline.value ? Math.floor(new Date(`${deadline.value}T23:59:59`).getTime() / 1000) : 0

export function openNew() {
  deadline.min = day(1)
  deadline.value ||= day(30)
  result.hidden = true
  update()
}

function showEmail(next?: SignedEmail) {
  email = next
  get('#no-email').hidden = !!next
  get('#with-email').hidden = !next
  get('#email-error').textContent = ''
  if (next) {
    showAddress(get('#new-sender'), next.sender)
    const signer = get('#new-signer')
    const domain = domainOf(next.keyName)
    const own = signsForItself(next.sender, next.keyName)
    signer.dataset.state = isSimulated(next.keyName) ? '' : own ? 'success' : 'warning'
    signer.textContent = isSimulated(next.keyName) ? 'Simulated sender, to try the app'
      : own ? `Signature of ${domain} checked`
        : `Signed by ${domain}, a different domain. Only continue if you trust it to check who sends.`

    // Accents travel encoded, and only the sender's server knows how it will
    // encode another text. Such a subject can be used, but not edited.
    const encoded = next.subject !== decodeWords(next.subject)
    subject.value = decodeWords(next.subject)
    subject.readOnly = encoded
  }
  update()
}

async function open(raw: Uint8Array) {
  try {
    showEmail(await readEmail(raw))
    subject.focus()
  } catch (reason) {
    get('#email-error').textContent = reason instanceof Error ? reason.message : String(reason)
  }
}
emailDrop(get<HTMLButtonElement>('#sample'), get<HTMLInputElement>('#sample-file'), open)
get('#simulate-sender').addEventListener('click', async () => open(await simulateEmail(SIMULATED_SUBJECT)))
get('#other-email').addEventListener('click', () => {
  showEmail()
  get('#sample').focus()
})

/** What will be promised, in one sentence. */
function update() {
  const units = parseAmount(amount.value)
  const sentence = get('#summary')
  sentence.hidden = !email || !units || !emailBy()
  if (email) {
    get('#new-subject-hint').textContent = (subject.readOnly
      ? 'This subject has accents or symbols, so the payment needs exactly this one.'
      : 'Write it exactly as it will arrive.')
      + (/\d/.test(subject.value) ? '' : ' Better with a reference that only this payment has, such as an invoice number. Any email from this sender with the same subject can release it.')
    sentence.textContent = `If ${email.sender} sends “${subject.value.trim()}” by the end of ${formatDate(emailBy())}, ${formatAmount(units)} XLM go to ${isAddress(holder.value.trim()) ? shortKey(holder.value.trim()) : 'that address'}. If not, you can take them back from ${formatDate(emailBy() + DAYS_TO_CLAIM * 86400)}.`
  }
  get('#deposit span').textContent = units ? `Deposit ${formatAmount(units)} XLM` : 'Deposit'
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
    holder.value = (await testWallet()).address
    update()
  } catch {
    get('#holder-error').textContent = 'Could not create a test address. Check your connection and try again.'
  }
  button.disabled = false
})

/** Shows every problem and moves to the first one. */
function validate() {
  const checks: [HTMLElement, string, string][] = [
    [email ? subject : get('#sample'), '#email-error',
      !email ? 'Choose an email, or use the simulated sender.'
        : !subject.value.trim() ? 'Write the subject that releases the payment.'
          : !subject.readOnly && /[^\x20-\x7e]/.test(subject.value) ? 'Accents and symbols travel encoded. Use an email that already has this subject.'
            : subject.value.trim().length > MAX_SUBJECT ? `The subject can have up to ${MAX_SUBJECT} characters.` : ''],
    [holder, '#holder-error', isAddress(holder.value.trim()) ? '' : 'Write a Stellar address. It starts with G and has 56 characters.'],
    [amount, '#amount-error', parseAmount(amount.value) ? '' : 'Write an amount above zero.'],
    [deadline, '#deadline-error', emailBy() * 1000 > Date.now() ? '' : 'Choose a future date.'],
  ]
  for (const [field, output, text] of checks) {
    get(output).textContent = text
    if (field instanceof HTMLInputElement) field.setAttribute('aria-invalid', String(!!text))
  }
  const first = checks.find(([, , text]) => text)
  first?.[0].focus()
  return !first
}

function busy(text?: string) {
  deposit.disabled = text !== undefined
  if (text) get('#deposit span').textContent = text
  else update()
}

get('#new').addEventListener('submit', event => {
  event.preventDefault()
  if (validate()) wallets.showModal()
})

async function pay(connect: () => Promise<Wallet>, waiting: string) {
  wallets.close()
  if (!email) return
  result.hidden = true
  const units = parseAmount(amount.value)
  try {
    busy('Opening the wallet…')
    const wallet = await connect()
    busy(waiting)
    // An unedited subject goes exactly as it was signed.
    const text = subject.readOnly ? email.subject : subject.value.trim()
    const latin = (value: string) => Uint8Array.from(value, char => char.charCodeAt(0))
    const { id, transaction } = await createPayment({
      holder: holder.value.trim(), amount: units, sender: latin(email.sender), key_name: email.keyName,
      sender_key_hash: keyHash(email.modulus), subject: latin(text), email_by: BigInt(emailBy()), claim_by: BigInt(emailBy() + DAYS_TO_CLAIM * 86400),
    }, wallet)
    remember({ id, title: `${formatAmount(units)} XLM for “${decodeWords(text)}”`, transaction })
    showEmail()
    location.hash = `#/p/${id}`
  } catch (reason) {
    const text = String(reason)
    message(result, 'warning', 'The payment was not created',
      /balance|#10\)/i.test(text) ? 'The wallet does not have enough XLM. Lower the amount and try again.'
        : /already|#2\)/i.test(text) ? 'You already promised exactly this payment. Change the amount or the date to make another.'
          : reason instanceof Error && /Varial/.test(text) ? reason.message
            : 'Stellar Testnet did not accept it. No money moved. Try again.')
  }
  busy()
}
get('#use-test').addEventListener('click', () => pay(testWallet, 'Depositing…'))
get('#use-varial').addEventListener('click', () => pay(varial, 'Confirm in Varial…'))
