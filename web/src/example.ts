import { amount, checkRecord, explorer, samples, verifyProof, type Claim } from './claims'
import { get, message } from './dom'
import { t } from './i18n'

// Milestones that were already released, with their emails and saved proofs.
const verify = get<HTMLButtonElement>('#verify')
const transaction = get<HTMLAnchorElement>('#transaction')
const result = get('#result')
let current: Claim
let pending: AbortController | undefined

export function openExample(kind: string) {
  pending?.abort()
  const sample = Object.values(samples).find(other => other.kind === kind)
  if (!sample) return false
  current = sample
  result.hidden = transaction.hidden = true
  verify.hidden = verify.disabled = false
  get('#verify span').textContent = t('Verify payment')
  get('#example-amount').textContent = `${amount} XLM`
  get('#sender').textContent = sample.sender
  get('#email').textContent = sample.email
  showSubject(get('#subject'), sample.subject)
  get<HTMLDetailsElement>('#original details').open = false

  const [headers, body] = sample.raw.split('\r\n\r\n')
  get('#from').textContent = `${sample.sender} <${sample.email}>`
  get('#to').textContent = headers.match(/^To: (.+)$/m)?.[1] ?? ''
  showSubject(get('#full-subject'), sample.subject)
  get('#headers').textContent = headers
  get('#body').textContent = body
  const download = get<HTMLAnchorElement>('#download')
  download.href = 'data:message/rfc822;charset=utf-8,' + encodeURIComponent(sample.raw)
  download.download = sample.kind + '.eml'
  transaction.href = `${explorer}/tx/${sample.transaction}`
  return true
}

// Keep a date in a single piece on narrow screens.
export function showSubject(target: HTMLElement, subject: string) {
  const date = subject.match(/\d{4}-\d{2}-\d{2}/)
  if (!date || date.index === undefined) {
    target.textContent = subject
    return
  }
  const time = document.createElement('time')
  time.dateTime = time.textContent = date[0]
  target.replaceChildren(subject.slice(0, date.index), time, subject.slice(date.index + date[0].length))
}

// The action can move below the fold on a short phone after a status change.
function revealAction(action: HTMLElement) {
  if (document.activeElement !== document.body) return
  action.focus({ preventScroll: true })
  if (action.getBoundingClientRect().bottom > window.innerHeight - 12) {
    action.scrollIntoView({ block: 'nearest' })
  }
}

function retry(title: string, description: string) {
  message(result, 'warning', title, description)
  get('#verify span').textContent = t('Try again')
  verify.disabled = false
  revealAction(verify)
}

verify.addEventListener('click', async () => {
  const sample = current
  const request = new AbortController()
  pending = request
  verify.disabled = true
  get('#verify span').textContent = t('Checking proof…')
  result.hidden = true
  try {
    const valid = await verifyProof(sample)
    if (request.signal.aborted) return
    if (!valid) return retry(t('Proof did not match'), t('This copy of the example was altered.'))
  } catch {
    if (!request.signal.aborted) retry(t('Could not check the proof'), t('Check your connection and try again.'))
    return
  }

  get('#verify span').textContent = t('Checking Stellar…')
  message(result, 'success', t('Proof verified locally'), t('Looking up the original claim on Stellar Testnet.'))
  try {
    const matched = await checkRecord(sample, request.signal)
    if (request.signal.aborted) return
    if (!matched) return retry(t('Transaction mismatch'), t('The proof is valid, but the testnet record does not match this payment.'))
    message(
      result,
      'success',
      t('Payment confirmed on Stellar Testnet'),
      t('The receiver got {amount} test XLM in transaction {transaction}.', {
        amount: String(amount),
        transaction: `${sample.transaction.slice(0, 8)}…${sample.transaction.slice(-8)}`,
      }),
    )
    verify.hidden = true
    transaction.hidden = false
    revealAction(transaction)
  } catch {
    if (!request.signal.aborted) {
      retry(t('Proof verified locally'), t('Stellar Testnet is unavailable. Try again to confirm the transaction.'))
    }
  }
})
