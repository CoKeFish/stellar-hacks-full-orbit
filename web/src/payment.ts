import { encodeProof } from '../../circuits/lib/proof.ts'
import deployment from '../../deployments/testnet.json'
import { contract, explorer, samples } from './claims'
import { copyButton, emailDrop, formatAmount, formatDate, formatMoment, get, message, remember, remembered, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { canSimulate, circuitInput, decodeWords, domainOf, isSimulated, keyHash, nullifierOf, publishesKey, readEmail, signsForItself, simulateEmail } from './mail'
import { prove } from './prover'
import { checkEmail, claimantSignal, claimPayment, Failure, failureOf, feeAccount, getPayment, refundPayment, Status, XLM, type Payment, type Record } from './stellar'

// The page behind a payment link: its state, and the way to collect it.
const result = get('#payment-result')
const steps = get('#steps')
const claim = get('#claim')
const refund = get<HTMLButtonElement>('#refund')
const receipt = get<HTMLAnchorElement>('#receipt')
const progress = get<HTMLProgressElement>('#steps progress')
let current: { id: string, record: Record } | undefined
let working = false

const text = (bytes: Uint8Array) => Array.from(bytes, byte => String.fromCharCode(byte)).join('')
/** Anyone can promise any token, so only XLM goes by its name. */
const moneyOf = ({ amount, token }: Payment) => token === XLM ? `${formatAmount(amount)} XLM` : `${amount} units of an unknown token`
const titleOf = (payment: Payment) => `${moneyOf(payment)} for “${decodeWords(text(payment.subject))}”`

/** Returns the title and introduction for the page, or undefined if there is no such payment. */
export async function openPayment(id: string) {
  const record = await getPayment(id)
  if (!record) return undefined
  const { payment, status } = record
  current = { id, record }
  const money = moneyOf(payment)
  const emailBy = formatMoment(payment.email_by)
  const claimBy = formatMoment(payment.claim_by)
  const expired = Number(payment.claim_by) * 1000 <= Date.now()
  const open = status === Status.Open && !expired

  result.hidden = steps.hidden = true
  showAddress(get('#payment-sender'), text(payment.sender))
  get('#payment-amount').textContent = money
  get('#payment-token').hidden = payment.token === XLM
  get<HTMLAnchorElement>('#payment-token a').href = `${explorer}/contract/${payment.token}`
  get('#payment-holder').textContent = `to ${shortKey(payment.holder)}`
  get('#payment-holder').title = payment.holder
  showSubject(get('#payment-subject'), decodeWords(text(payment.subject)))
  claim.hidden = !open
  get('#share').hidden = !open || !remembered().some(entry => entry.id === id)
  get<HTMLInputElement>('#share-link').value = location.href
  get('#simulated').hidden = !canSimulate(payment.key_name)
  refund.hidden = !(status === Status.Open && expired)
  get('#refund span').textContent = `Return ${money} to the payer`
  showReceipt(status === Status.Open ? undefined : id)
  if (open) showSigner(id, payment)
  else get('#payment-signer').textContent = ''

  if (status === Status.Paid) return ['Paid', `The email arrived and the contract sent ${money} to the receiver.`]
  if (status === Status.Refunded) return ['Returned', `Nobody collected it by ${claimBy}, so the money went back to the payer.`]
  if (expired) return ['Expired', `Nobody collected it by ${claimBy}. The money can go back to the payer.`]
  if (Number(payment.email_by) * 1000 <= Date.now()) return ['Last days to collect', `The email had to be sent by ${emailBy}. If it was, collect before ${claimBy}.`]
  return ['Waiting for an email', `If it is sent by ${emailBy}, the receiver gets ${money}. After ${formatDate(payment.claim_by)}, the payer can take them back.`]
}

/** The receiver should not have to trust the payer about whose key this is. */
async function showSigner(id: string, { sender, key_name, sender_key_hash }: Payment) {
  const signer = get('#payment-signer')
  const domain = domainOf(key_name) ?? 'An unknown sender'
  const show = (state: string, words: string) => {
    if (current?.id !== id) return
    signer.dataset.state = state
    signer.textContent = words
  }
  if (isSimulated(key_name)) return show('', 'Simulated sender, to try the app')
  show('', 'Checking the sender…')
  try {
    if (!(await publishesKey(key_name, sender_key_hash))) show('warning', `${domain} does not publish the key in this payment. It may be impossible to claim.`)
    else if (!signsForItself(text(sender), key_name)) show('warning', `Signed by ${domain}, a different domain`)
    else show('success', `Signature key of ${domain} checked`)
  } catch {
    show('warning', `Could not check the key of ${domain}`)
  }
}

function showReceipt(id?: string) {
  receipt.hidden = !id
  if (!id) return
  const example = Object.values(samples).find(({ kind }) => deployment.claims[kind].id === id)
  const transaction = example?.transaction ?? remembered().find(entry => entry.id === id)?.transaction
  receipt.href = transaction ? `${explorer}/tx/${transaction}` : `${explorer}/contract/${contract}`
  receipt.firstChild!.textContent = transaction ? 'View transaction' : 'View contract on Stellar'
}

function step(index: number) {
  steps.hidden = false
  for (const [i, item] of [...steps.children].entries()) {
    item.setAttribute('data-state', i < index ? 'done' : i === index ? 'current' : '')
    if (i === index) item.setAttribute('aria-current', 'step')
    else item.removeAttribute('aria-current')
  }
}

const FAILURES: Partial<{ [code in Failure]: string }> = {
  [Failure.Closed]: 'This payment was already paid or returned.',
  [Failure.Expired]: 'The time to collect has passed.',
  [Failure.EmailTooEarly]: 'This email was sent before the payment was promised. It needs a newer one.',
  [Failure.EmailTooLate]: 'This email was sent after the deadline of the payment.',
  [Failure.EmailAlreadyUsed]: 'This email already released another payment from the same payer. Each email works once.',
}

/** Tells apart the ways in which an email can be the wrong one. */
function mismatch(email: Awaited<ReturnType<typeof readEmail>>, payment: Payment) {
  const sender = text(payment.sender)
  if (email.sender !== sender) return `This email is from ${email.sender}. The payment needs one from ${sender}.`
  if (email.subject !== text(payment.subject)) return `Its subject is “${decodeWords(email.subject)}”. The payment needs “${decodeWords(text(payment.subject))}”.`
  if (keyHash(email.modulus) !== payment.sender_key_hash) return `${domainOf(email.keyName)} signed it with a different key than the one in this payment. Ask the payer for a new one.`
}

async function collect(raw: Uint8Array) {
  if (!current || working) return
  const { id, record: { payment } } = current
  working = true
  result.hidden = true
  claim.hidden = get('#share').hidden = true
  progress.removeAttribute('value')
  step(0)
  steps.scrollIntoView({ block: 'nearest' })
  try {
    const email = await readEmail(raw)
    const problem = mismatch(email, payment)
    if (problem) throw new Error(problem)
    await checkEmail(id, { nullifier: nullifierOf(email.signature), date: email.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})

    step(1)
    const input = circuitInput(email, await claimantSignal(payment.holder))
    const { proof, publicSignals } = await prove(input, state => {
      if (state.step === 'prove') return step(2)
      progress.value = state.done / state.total
      progress.textContent = `${Math.round(100 * state.done / state.total)}%`
    })

    step(3)
    const transaction = await claimPayment(id, { nullifier: BigInt(publicSignals[1]), date: email.date }, encodeProof(proof), await fees)
    remember({ id, title: titleOf(payment), transaction })
    step(4)
    if (current?.id !== id) return
    message(result, 'success', `${moneyOf(payment)} sent`, `They are now in ${shortKey(payment.holder)}.`)
    get('#title').textContent = 'Paid'
    get('#intro').textContent = 'The email stayed on this computer. Stellar only saw the proof.'
    showReceipt(id)
    receipt.focus()
  } catch (reason) {
    if (current?.id !== id) return
    const failure = failureOf(reason)
    steps.hidden = true
    claim.hidden = failure === Failure.Closed || failure === Failure.Expired
    message(result, 'warning', 'Not paid yet', (failure && FAILURES[failure])
      ?? (reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? reason.message : 'Stellar Testnet did not answer. Nothing was spent: try again.'))
  } finally {
    working = false
  }
}

emailDrop(get<HTMLButtonElement>('#received'), get<HTMLInputElement>('#received-file'), collect)
const simulate = ({ payment, created_at }: Record) => simulateEmail(text(payment.subject), created_at)
get('#simulate-arrival').addEventListener('click', async () => collect(await simulate(current!.record)))
get('#simulated-download').addEventListener('click', async event => {
  const link = event.currentTarget as HTMLAnchorElement
  if (link.href.startsWith('blob:')) return
  event.preventDefault()
  link.href = URL.createObjectURL(new Blob([(await simulate(current!.record)) as BlobPart], { type: 'message/rfc822' }))
  link.download = 'simulated.eml'
  link.click()
  link.removeAttribute('href')
})
copyButton(get<HTMLButtonElement>('#copy-link'), () => get<HTMLInputElement>('#share-link').value)

refund.addEventListener('click', async () => {
  const { id, record: { payment } } = current!
  const label = get('#refund span')
  const before = label.textContent
  refund.disabled = true
  label.textContent = 'Returning…'
  try {
    const transaction = await refundPayment(id, await feeAccount())
    remember({ id, title: titleOf(payment), transaction })
    refund.hidden = true
    message(result, 'success', 'Money returned', `${moneyOf(payment)} went back to ${shortKey(payment.payer)}.`)
    showReceipt(id)
  } catch (reason) {
    message(result, 'warning', 'Not returned yet', FAILURES[failureOf(reason) ?? 0 as Failure] ?? 'Stellar Testnet did not answer. Try again.')
  }
  refund.disabled = false
  label.textContent = before
})

// Closing the page in the middle loses the proof, not the money.
addEventListener('beforeunload', event => { if (working) event.preventDefault() })
