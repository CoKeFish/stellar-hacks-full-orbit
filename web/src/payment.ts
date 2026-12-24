import deployment from '../../deployments/testnet.json'
import { contract, explorer, samples } from './claims'
import { copyButton, emailDrop, formatAmount, formatDate, formatMoment, get, message, remember, remembered, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t, translate } from './i18n'
import { canSimulate, decodeWords, domainOf, isSimulated, keyHash, nullifierOf, publishesKey, readEmail, signsForItself, simulateEmail, type SignedEmail } from './mail'
import { proveEmail, setWorking, step, working } from './proving'
import { checkEmail, claimMilestone, Failure, failureOf, feeAccount, getPayment, refundMilestone, Status, walletOf, XLM, type Holder, type Payment, type Record } from './stellar'

// The page behind a payment link: its milestones, and the way to collect them.
const result = get('#payment-result')
const steps = get('#steps')
const claim = get('#claim')
const refund = get<HTMLButtonElement>('#refund')
const receipt = get<HTMLAnchorElement>('#receipt')
/** The wallet is missing while the owner of an email address has not chosen one. */
let current: { id: string, record: Record, wallet?: string } | undefined

const text = (bytes: Uint8Array) => Array.from(bytes, byte => String.fromCharCode(byte)).join('')
const emailOf = ({ tag, values }: Holder) => tag === 'Email' ? text(values[0]) : undefined
const walletFor = async (holder: Holder) => holder.tag === 'Wallet' ? holder.values[0] : walletOf(text(holder.values[0]), holder.values[1])
/** Anyone can promise any token, so only XLM goes by its name. */
const money = (amount: bigint, { token }: Payment) => token === XLM
  ? `${formatAmount(amount)} XLM` : t('{amount} units of an unknown token', { amount: String(amount) })

/** Open milestones wait for the email, late ones only for the claim, and expired ones for the refund. */
type State = 'open' | 'late' | 'expired' | 'paid' | 'returned'
function milestonesOf({ payment, outcomes }: Record) {
  const now = Date.now() / 1000
  return payment.milestones.map((milestone, index) => {
    const { status, at } = outcomes[index]
    const state: State = status === Status.Paid ? 'paid' : status === Status.Refunded ? 'returned'
      : now >= Number(milestone.claim_by) ? 'expired' : now >= Number(milestone.email_by) ? 'late' : 'open'
    return { ...milestone, index, at, state, subject: decodeWords(text(milestone.subject)), signed: text(milestone.subject) }
  })
}
const collectable = (state: State) => state === 'open' || state === 'late'

/** The transactions that closed the milestones, as far as this browser knows. */
function receiptsOf(id: string): { [milestone: number]: string } {
  const example = Object.values(deployment.claims).find(claim => claim.id === id)
  return { ...example && [example.claim, example.refund], ...remembered().find(entry => entry.id === id)?.receipts }
}

function showLedger(id: string, record: Record) {
  const receipts = receiptsOf(id)
  get('#ledger').replaceChildren(...milestonesOf(record).map(({ index, subject, state, amount, at, email_by, claim_by }) => {
    const row = get<HTMLTemplateElement>('#ledger-row').content.cloneNode(true) as DocumentFragment
    localize(row)
    const place = row.querySelector<HTMLElement>('.place')!
    place.textContent = String(index + 1)
    place.dataset.state = row.querySelector<HTMLElement>('.status')!.dataset.state = state
    showSubject(row.querySelector('strong')!, subject)
    row.querySelector('.status svg')!.toggleAttribute('hidden', state !== 'paid')
    row.querySelector('.status span')!.textContent = {
      open: () => t('Email due {moment}', { moment: formatMoment(email_by) }),
      late: () => t('Collect it before {moment}', { moment: formatMoment(claim_by) }),
      expired: () => t('Nobody collected it by {date}', { date: formatDate(claim_by) }),
      paid: () => t('Paid {date}', { date: formatDate(at) }),
      returned: () => t('Returned to the payer {date}', { date: formatDate(at) }),
    }[state]()
    const link = row.querySelector('a')!
    link.hidden = !receipts[index]
    link.href = `${explorer}/tx/${receipts[index]}`
    row.querySelector('b')!.textContent = money(amount, record.payment)
    return row
  }))
}

/** Shows a payment and returns the title and introduction for the page. */
function show({ id, record, wallet }: NonNullable<typeof current>): [title: string, intro: string] {
  const { payment } = record
  const email = emailOf(payment.holder)
  const milestones = milestonesOf(record)
  const sum = (...states: State[]) => milestones.filter(({ state }) => states.includes(state)).reduce((all, { amount }) => all + amount, 0n)
  const [paid, waiting, expired, returned] = [sum('paid'), sum('open', 'late'), sum('expired'), sum('returned')]
  const parts = [
    paid && t('{amount} paid', { amount: money(paid, payment) }),
    waiting + expired && t('{amount} waiting', { amount: money(waiting + expired, payment) }),
    returned && t('{amount} returned', { amount: money(returned, payment) }),
  ].filter(part => typeof part === 'string')
  const busy = working() === id

  get('#worth').textContent = money(paid + waiting + expired + returned, payment)
  get('#worth-of').textContent = parts.length > 1 ? parts.join(', ')
    : paid ? t('Paid') : returned ? t('Returned to the payer') : t('Waiting in the contract')
  get('#payment-token').hidden = payment.token === XLM
  get<HTMLAnchorElement>('#payment-token a').href = `${explorer}/contract/${payment.token}`
  showAddress(get('#payment-sender'), text(payment.sender))
  const [holder, account] = [get('#payment-holder'), get('#payment-wallet')]
  if (email) showAddress(holder, email)
  account.parentElement!.hidden = !email
  const shown = email ? account : holder
  shown.textContent = wallet ? shortKey(wallet) : t('Not chosen yet')
  shown.title = wallet ?? ''
  showLedger(id, record)
  get('#ledger').hidden = busy
  get('#proof').hidden = !busy
  claim.hidden = !waiting || !wallet || busy
  get('#unlinked').hidden = !waiting || !!wallet
  get<HTMLAnchorElement>('#unlinked a').href = `#/receive/${id}`
  get('#share').hidden = !waiting || busy || !remembered().some(entry => entry.id === id)
  get<HTMLInputElement>('#share-link').value = location.href
  get('#simulated').hidden = !canSimulate(payment.sender_key.name) || !milestones.some(({ state }) => state === 'open')
  refund.hidden = !expired || busy
  get('#refund span').textContent = t('Return {amount} to the payer', { amount: money(expired, payment) })
  showReceipt(waiting || expired ? undefined : Object.values(receiptsOf(id)).at(-1) ?? '')

  return [payment.name || t('Payment'),
    waiting && !wallet ? t('The money is safe in the contract until {email} chooses a wallet.', { email: email ?? '' })
      : waiting ? milestones.length > 1 ? t('Each email releases its amount to the receiver.') : t('This email releases the money to the receiver.')
      : expired ? t('The time to collect has passed. What is left can go back to the payer.')
        : returned ? t('This payment has ended.') : t('Everything was paid.')]
}

/** Returns the title and introduction for the page, or undefined if there is no such payment. */
export async function openPayment(id: string) {
  const record = await getPayment(id)
  if (!record) return undefined
  current = { id, record, wallet: await walletFor(record.payment.holder) }
  result.hidden = true
  const heading = show(current)
  if (claim.hidden && get('#unlinked').hidden) get('#payment-signer').textContent = ''
  else showSigner(id, record.payment)
  return heading
}

/** The receiver should not have to trust the payer about whose key this is. */
async function showSigner(id: string, { sender, sender_key: { name, hash } }: Payment) {
  const signer = get('#payment-signer')
  const domain = domainOf(name) ?? t('An unknown sender')
  const show = (state: string, words: string) => {
    if (current?.id !== id) return
    signer.dataset.state = state
    signer.textContent = words
  }
  if (isSimulated(name)) return show('', t('Simulated sender'))
  show('', t('Checking the sender…'))
  try {
    if (!(await publishesKey(name, hash))) show('warning', t('{domain} does not publish the key in this payment. It may be impossible to collect.', { domain }))
    else if (!signsForItself(text(sender), name)) show('warning', t('Signed by {domain}, a different domain', { domain }))
    else show('success', t('Signature key of {domain} checked', { domain }))
  } catch {
    show('warning', t('Could not check the key of {domain}', { domain }))
  }
}

/** @param transaction empty if it is not known here: then the contract has the answer */
function showReceipt(transaction?: string) {
  receipt.hidden = transaction === undefined
  receipt.href = transaction ? `${explorer}/tx/${transaction}` : `${explorer}/contract/${contract}`
  receipt.querySelector('span')!.textContent = transaction ? t('View transaction') : t('View contract on Stellar')
}

/** Why the contract said no. Read when it is needed, in the language of that moment. */
const reasonOf = (failure?: Failure) => failure && ({
  [Failure.Closed]: () => t('This milestone was already paid or returned.'),
  [Failure.Expired]: () => t('The time to collect has passed.'),
  [Failure.NotExpired]: () => t('There is still time to collect it.'),
  [Failure.EmailTooEarly]: () => t('This email was sent before the payment was promised. It needs a newer one.'),
  [Failure.EmailTooLate]: () => t('This email was sent after its last day.'),
  [Failure.NotLinked]: () => t('The receiver has not chosen a wallet yet.'),
  [Failure.EmailAlreadyUsed]: () => t('This email already released another payment from the same payer. Each email works once.'),
} as { [code in Failure]?: () => string })[failure]?.()

/** Finds the milestone that an email releases, or tells why there is none. */
function match(email: SignedEmail, record: Record) {
  const { payment } = record
  const sender = text(payment.sender)
  if (email.sender !== sender) throw new Error(t('This email is from {actual}. The payment needs one from {sender}.', { actual: email.sender, sender }))
  const milestones = milestonesOf(record)
  const found = milestones.find(({ signed }) => signed === email.subject)
  if (!found) {
    const subjects = milestones.filter(({ state }) => collectable(state)).map(({ subject }) => `“${subject}”`).join(', ')
    throw new Error(t('Its subject is “{actual}”. The payment waits for {subjects}.', { actual: decodeWords(email.subject), subjects }))
  }
  if (keyHash(email.modulus) !== payment.sender_key.hash) {
    throw new Error(t('{domain} signed it with a different key than the one in this payment. Ask the payer for a new one.', { domain: domainOf(email.keyName) ?? '' }))
  }
  return found
}

/** Shows the payment again if the person is still on its page. */
function refresh(id: string) {
  if (current?.id !== id) return false
  get('#intro').textContent = show(current)[1]
  return true
}

async function collect(raw: Uint8Array) {
  if (!current) return
  const { id, record } = current
  if (working()) return message(result, 'warning', t('Not paid yet'), t('Wait until the other proof finishes.'))
  setWorking(id)
  result.hidden = true
  get('#proof-subject').textContent = t('Checking the email…')
  step(steps, 0)
  refresh(id)
  get('#proof').scrollIntoView({ block: 'nearest' })
  try {
    const email = await readEmail(raw)
    const { index, amount, subject } = match(email, record)
    // The owner of an email address may have changed the wallet since the page opened.
    const wallet = current.wallet = await walletFor(record.payment.holder)
    if (!wallet) throw new Error(t('The receiver has not chosen a wallet yet.'))
    get('#proof-subject').textContent = subject
    await checkEmail(id, index, { nullifier: nullifierOf(email.signature), date: email.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})

    const { shown, proof } = await proveEmail(email, wallet, steps)
    const transaction = await claimMilestone(id, index, shown, proof, await fees)
    close(id, record, index, Status.Paid, transaction)
    setWorking()
    if (!refresh(id)) return
    message(result, 'success', t('{amount} sent', { amount: money(amount, record.payment) }),
      t('It is now in {holder}. Stellar only saw the proof, not the email.', { holder: shortKey(wallet) }))
    showReceipt(transaction)
    result.scrollIntoView({ block: 'nearest' })
    receipt.focus({ preventScroll: true })
  } catch (reason) {
    setWorking()
    if (!refresh(id)) return
    message(result, 'warning', t('Not paid yet'), reasonOf(failureOf(reason))
      ?? (reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
        : t('Stellar Testnet did not answer. Nothing was spent: try again.')))
  }
}

/** Writes down how a milestone ended, without asking the network again. */
function close(id: string, record: Record, index: number, status: Status, transaction: string) {
  const { payment, outcomes } = record
  outcomes[index] = { status, at: BigInt(Math.floor(Date.now() / 1000)) }
  const total = payment.milestones.reduce((sum, { amount }) => sum + amount, 0n)
  const title = remembered().find(entry => entry.id === id)?.title ?? `${payment.name}, ${money(total, payment)}`
  remember({ id, title, receipts: { ...receiptsOf(id), [index]: transaction } })
}

emailDrop(get<HTMLButtonElement>('#received'), get<HTMLInputElement>('#received-file'), collect)
/** Writes the next approval as the simulated sender. */
function simulate({ record }: NonNullable<typeof current>) {
  const next = milestonesOf(record).find(({ state }) => state === 'open')
  return simulateEmail(next?.signed ?? '', record.created_at)
}
get('#simulate-arrival').addEventListener('click', async () => collect(await simulate(current!)))
get('#simulated-download').addEventListener('click', async event => {
  const link = event.currentTarget as HTMLAnchorElement
  if (link.href.startsWith('blob:')) return
  event.preventDefault()
  link.href = URL.createObjectURL(new Blob([(await simulate(current!)) as BlobPart], { type: 'message/rfc822' }))
  link.download = 'simulated.eml'
  link.click()
  link.href = '#'
})
copyButton(get<HTMLButtonElement>('#copy-link'), () => get<HTMLInputElement>('#share-link').value)
copyButton(get<HTMLButtonElement>('#copy-subjects'), () =>
  milestonesOf(current!.record).filter(({ state }) => state === 'open').map(({ subject }) => subject).join('\n'))

refund.addEventListener('click', async () => {
  const { id, record } = current!
  refund.disabled = true
  get('#refund span').textContent = t('Returning…')
  let returned = 0n
  let transaction: string | undefined
  let problem: string | undefined
  try {
    const fees = await feeAccount()
    for (const { index, amount, state } of milestonesOf(record)) {
      if (state !== 'expired') continue
      transaction = await refundMilestone(id, index, fees)
      close(id, record, index, Status.Refunded, transaction)
      returned += amount
    }
  } catch (reason) {
    problem = reasonOf(failureOf(reason)) ?? t('Stellar Testnet did not answer. Try again.')
  }
  refund.disabled = false
  if (!refresh(id)) return
  if (transaction) showReceipt(transaction)
  if (problem) message(result, 'warning', t('Not returned yet'), problem)
  else message(result, 'success', t('Money returned'), t('{amount} went back to {payer}.', { amount: money(returned, record.payment), payer: shortKey(record.payment.payer) }))
})
