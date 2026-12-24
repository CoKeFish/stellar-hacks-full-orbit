import deployment from '../../deployments/testnet.json'
import { contract, explorer, samples } from './claims'
import { pack, signerOf, subjectHash, unpack, type Details, type Person } from './details'
import { copyButton, emailDrop, escrowLink, formatAmount, formatDate, formatMoment, get, message, remember, remembered, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t, translate } from './i18n'
import { canSimulate, decodeWords, domainOf, isSimulated, keyHash, nullifierOf, publishedKeys, readEmail, signsForItself, SIMULATED, simulateEmail, WALLET_SUBJECT, walletIn, type SignedEmail } from './mail'
import { proveEmail, setWorking, step, working } from './proving'
import { checkEmail, Failure, failureOf, feeAccount, getEscrow, hasTestWallet, isAccount, isAddress, refundMilestone, sendEmail, Status, testWallet, XLM, type Action, type Escrow, type Record } from './stellar'

// The page behind the link of an escrow: its milestones, and the way to collect them.
const result = get('#escrow-result')
const steps = get('#steps')
const claim = get('#claim')
const choose = get('#choose')
const wallet = get<HTMLInputElement>('#wallet')
const refund = get<HTMLButtonElement>('#refund')
const receipt = get<HTMLAnchorElement>('#receipt')
let current: {
  id: string
  record: Record
  /** Missing for someone who only has the id: then the page shows what everyone can see. */
  details?: Details
  /** The people whose emails this browser can simulate. */
  plays: { approver: boolean, receiver: boolean }
  /** The receiver wants another wallet than the one they named. */
  changing?: boolean
} | undefined
type Page = NonNullable<typeof current>

/** Anyone can deposit any token, so only XLM goes by its name. */
const money = (amount: bigint, { token }: Escrow) => token === XLM
  ? `${formatAmount(amount)} XLM` : t('{amount} units of an unknown token', { amount: String(amount) })

/** Open milestones wait for the email, late ones only for the claim, and expired ones for the refund. */
type State = 'open' | 'late' | 'expired' | 'paid' | 'refunded'
function milestonesOf({ record: { escrow, outcomes }, details }: Pick<Page, 'record' | 'details'>) {
  const now = Date.now() / 1000
  return escrow.milestones.map((milestone, index) => {
    const { status, at } = outcomes[index]
    const state: State = status === Status.Paid ? 'paid' : status === Status.Refunded ? 'refunded'
      : now >= Number(milestone.refund_from) ? 'expired' : now >= Number(milestone.email_by) ? 'late' : 'open'
    const signed = details?.subjects[index]
    return { ...milestone, index, at, state, signed, subject: signed === undefined ? t('Milestone {number}', { number: String(index + 1) }) : decodeWords(signed) }
  })
}
const collectable = (state: State) => state === 'open' || state === 'late'

/** The transactions that closed the milestones, as far as this browser knows. */
function receiptsOf(id: string): { [milestone: number]: string } {
  const example = Object.values(deployment.escrows).find(escrow => escrow.id === id)
  return { ...example && [example.release, example.refund], ...remembered().find(entry => entry.id === id)?.receipts }
}

function showLedger(page: Page) {
  const receipts = receiptsOf(page.id)
  get('#ledger').replaceChildren(...milestonesOf(page).map(({ index, subject, state, amount, at, email_by, refund_from }) => {
    const row = get<HTMLTemplateElement>('#ledger-row').content.cloneNode(true) as DocumentFragment
    localize(row)
    const place = row.querySelector<HTMLElement>('.place')!
    place.textContent = String(index + 1)
    place.dataset.state = row.querySelector<HTMLElement>('.status')!.dataset.state = state
    showSubject(row.querySelector('strong')!, subject)
    row.querySelector('.status svg')!.toggleAttribute('hidden', state !== 'paid')
    row.querySelector('.status span')!.textContent = {
      open: () => t('Email due {moment}', { moment: formatMoment(email_by) }),
      late: () => t('Collect it before {moment}', { moment: formatMoment(refund_from) }),
      expired: () => t('Nobody collected it by {date}', { date: formatDate(refund_from) }),
      paid: () => t('Paid {date}', { date: formatDate(at) }),
      refunded: () => t('Refunded {date}', { date: formatDate(at) }),
    }[state]()
    const link = row.querySelector('a')!
    link.hidden = !receipts[index]
    link.href = `${explorer}/tx/${receipts[index]}`
    row.querySelector('b')!.textContent = money(amount, page.record.escrow)
    return row
  }))
}

/** What only the people with the whole link can read. */
function showPerson(target: HTMLElement, person?: Person) {
  target.classList.toggle('private', !person)
  if (person) return showAddress(target, person.email)
  const redacted = document.createElement('span')
  redacted.className = 'redacted'
  redacted.ariaHidden = 'true'
  target.replaceChildren(redacted, t('Private'))
}
function showWallet(target: HTMLElement, address?: string) {
  target.classList.remove('private')
  target.textContent = address ? shortKey(address) : t('Not chosen yet')
  target.title = address ?? ''
}

/** Shows an escrow and returns the title and introduction for the page. */
function show(page: Page): [title: string, intro: string] {
  const { id, record, details, plays, changing } = page
  const { escrow } = record
  const milestones = milestonesOf(page)
  const sum = (...states: State[]) => milestones.filter(({ state }) => states.includes(state)).reduce((all, { amount }) => all + amount, 0n)
  const [paid, waiting, expired, refunded] = [sum('paid'), sum('open', 'late'), sum('expired'), sum('refunded')]
  const parts = [
    paid && t('{amount} paid', { amount: money(paid, escrow) }),
    waiting + expired && t('{amount} in escrow', { amount: money(waiting + expired, escrow) }),
    refunded && t('{amount} refunded', { amount: money(refunded, escrow) }),
  ].filter(part => typeof part === 'string')
  const busy = working() === id
  const byEmail = escrow.receiver.tag === 'Email'

  get('#worth').textContent = money(paid + waiting + expired + refunded, escrow)
  get('#worth-of').textContent = parts.length > 1 ? parts.join(', ')
    : paid ? t('Paid') : refunded ? t('Refunded') : t('In escrow')
  get('#escrow-token').hidden = escrow.token === XLM
  get<HTMLAnchorElement>('#escrow-token a').href = `${explorer}/contract/${escrow.token}`
  showPerson(get('#escrow-approver'), details?.approver)
  if (byEmail) showPerson(get('#escrow-receiver'), details?.receiver)
  else showWallet(get('#escrow-receiver'), record.wallet)
  get('#escrow-wallet').parentElement!.hidden = !byEmail
  showWallet(get('#escrow-wallet'), record.wallet)
  showLedger(page)
  get('#ledger').hidden = busy
  get('#proof').hidden = !busy
  const collecting = !!details && waiting > 0n && !busy
  const choosing = byEmail && (!record.wallet || !!changing)
  claim.hidden = !collecting || choosing
  choose.hidden = !collecting || !choosing
  get('#change-wallet').hidden = !byEmail
  get('#simulated').hidden = !plays.approver || !milestones.some(({ state }) => state === 'open')
  get('#simulate-choice').parentElement!.hidden = !plays.receiver
  get('#share').hidden = !collecting || !remembered().some(entry => entry.id === id && entry.mine)
  if (details) get<HTMLInputElement>('#share-link').value = new URL(escrowLink(id, pack(details)), location.href).href
  refund.hidden = !expired || busy
  get('#refund span').textContent = t('Refund {amount} to the payer', { amount: money(expired, escrow) })
  showReceipt(waiting || expired ? undefined : Object.values(receiptsOf(id)).at(-1) ?? '')

  return [details?.name || t('Escrow'),
    !details && waiting ? t('This is what everyone can see on Stellar. To collect, ask the payer for the whole link.')
      : waiting && !record.wallet ? t('The money is in escrow until {email} chooses a wallet.', { email: details!.receiver!.email })
        : waiting ? milestones.length > 1 ? t('Each email releases its milestone to the receiver.') : t('This email releases the money to the receiver.')
          : expired ? t('The time to collect has passed. What is left can be refunded to the payer.')
            : refunded ? t('This escrow has ended.') : t('Everything was paid.')]
}

/** Anyone can write a link. This one is about this escrow only if its fingerprints are the same. */
const fits = ({ subjects, code, receiver }: Details, { escrow: { milestones, receiver: { tag } } }: Record) =>
  subjects.length === milestones.length && (tag === 'Email') === !!receiver
  && milestones.every(({ subject }, index) => subjectHash(subjects[index], code) === subject)

const signersOf = ({ escrow: { approver, receiver } }: Record) =>
  ({ approver, receiver: receiver.tag === 'Email' ? receiver.values[0] : [] })
/** The published keys with which a person can sign for this escrow. */
const keysIn = async ({ email, keys }: Person, signers: bigint[], code: bigint) =>
  (await publishedKeys(keys)).filter(({ hash }) => signers.includes(signerOf(email, hash, code)))

/** Returns the title and introduction for the page, or undefined if there is no such escrow. */
export async function openEscrow(id: string, packed?: string): Promise<[title: string, intro: string] | undefined> {
  const record = await getEscrow(id)
  if (!record) return undefined
  const link = packed || remembered().find(entry => entry.id === id)?.details
  const details = link ? unpack(link) : undefined
  if (link && !(details && fits(details, record))) return undefined
  const signers = signersOf(record)
  const canPlay = async (person: Person | undefined, signers: bigint[]) =>
    !!person && canSimulate(person.keys) && (await keysIn(person, signers, details!.code)).length > 0
  current = { id, record, details, plays: { approver: await canPlay(details?.approver, signers.approver), receiver: await canPlay(details?.receiver, signers.receiver) } }
  result.hidden = true
  if (hasTestWallet() && !wallet.value) wallet.value = (await testWallet()).address
  updateSubject()
  const heading = show(current)
  get('#escrow-signer').textContent = ''
  if (details && !(claim.hidden && choose.hidden)) showSigner(current, details)
  return heading
}

/** The receiver should not have to trust the payer about the people that the link names. */
async function showSigner({ id, record }: Page, { approver, receiver, code }: Details) {
  const signer = get('#escrow-signer')
  const domain = domainOf(approver.keys[0] ?? '') ?? t('An unknown sender')
  const show = (state: string, words: string) => {
    if (current?.id !== id) return
    signer.dataset.state = state
    signer.textContent = words
  }
  show('', t('Checking the approver…'))
  const signers = signersOf(record)
  try {
    if (receiver && !(await keysIn(receiver, signers.receiver, code)).length) {
      return show('warning', t('The key of {domain} is not the one of the receiver in this escrow. Before you start, check that the wallet is yours.', { domain: receiver.email.split('@').pop()! }))
    }
    if (approver.keys.some(isSimulated)) return show('', t('Simulated sender'))
    const [key] = await keysIn(approver, signers.approver, code)
    if (!key) show('warning', t('{domain} does not publish the key in this escrow. It may be impossible to collect.', { domain }))
    else if (!signsForItself(approver.email, key.name)) show('warning', t('Signed by {domain}, a different domain', { domain }))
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
  [Failure.Closed]: () => t('This milestone was already paid or refunded.'),
  [Failure.Expired]: () => t('The time to collect has passed.'),
  [Failure.NotExpired]: () => t('There is still time to collect it.'),
  [Failure.EmailTooEarly]: () => t('This email was sent before the deposit. It needs a newer one.'),
  [Failure.EmailTooLate]: () => t('This email was sent after its last day.'),
  [Failure.NoWallet]: () => t('The receiver has not chosen a wallet yet.'),
  [Failure.EmailAlreadyUsed]: () => t('This email already released another milestone from the same payer. Each email works once.'),
} as { [code in Failure]?: () => string })[failure]?.()

/** What an email does here, with the words for each outcome. */
type Plan = { action: Action, signers: bigint[], wallet: string, title: string, last: string, done: (transaction: string) => [title: string, text: string] }

/** An email of the receiver that names their wallet. */
async function naming(page: Page, named: string): Promise<Plan> {
  const { record } = page
  // The email decides, not the form: whoever got it can finish this for its owner.
  if (!isAddress(named)) throw new Error(t('Its subject is “{actual}”. It has to be exactly the one in step 2.', { actual: WALLET_SUBJECT + named }))
  if (!(await isAccount(named))) throw new Error(t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: shortKey(named) }))
  return {
    action: { wallet: named }, signers: signersOf(record).receiver, wallet: named,
    title: t('Choosing your wallet'), last: t('Save your wallet on Stellar'),
    done() {
      record.wallet = named
      page.changing = false
      return [t('Wallet chosen'), t('The money goes to {wallet}. Keep that email: it also works for your other escrows.', { wallet: shortKey(named) })]
    },
  }
}

/** An approval, for the milestone that it names. */
function releasing(page: Page, email: SignedEmail): Plan {
  const { record } = page
  const milestones = milestonesOf(page)
  const found = milestones.find(({ signed }) => signed === email.subject)
  if (!found) {
    const subjects = milestones.filter(({ state }) => collectable(state)).map(({ subject }) => `“${subject}”`).join(', ')
    throw new Error(t('Its subject is “{actual}”. The escrow waits for {subjects}.', { actual: decodeWords(email.subject), subjects }))
  }
  if (!record.wallet) throw new Error(t('The receiver has not chosen a wallet yet.'))
  const { index, amount, subject } = found
  const wallet = record.wallet
  return {
    action: { milestone: index }, signers: record.escrow.approver, wallet,
    title: subject, last: t('Get paid'),
    done(transaction) {
      close(page, index, Status.Paid, transaction)
      return [t('{amount} sent', { amount: money(amount, record.escrow) }),
        t('It is now in {wallet}. Stellar only saw the proof, not the email.', { wallet: shortKey(wallet) })]
    },
  }
}

/** Shows the escrow again if the person is still on its page. */
function refresh(id: string) {
  if (current?.id !== id) return false
  get('#intro').textContent = show(current)[1]
  return true
}

/** Takes an email of the receiver or of the approver, proves it and sends the proof. */
async function take(raw: Uint8Array) {
  const page = current
  if (!page?.details) return
  const { id, details: { approver, receiver, subjects, code } } = page
  if (working()) return message(result, 'warning', t('Not done yet'), t('Wait until the other proof finishes.'))
  setWorking(id)
  result.hidden = true
  get('#proof-title').textContent = t('Checking the email…')
  step(steps, 0)
  refresh(id)
  get('#proof').scrollIntoView({ block: 'nearest' })
  let choosing = false
  try {
    const email = await readEmail(raw)
    const from = email.sender.toLowerCase()
    const named = subjects.includes(email.subject) ? undefined : walletIn(email.subject)
    if (named !== undefined && !receiver) throw new Error(t('The payer already wrote the wallet of this escrow, and nobody can change it.'))
    choosing = named !== undefined
    const expected = named === undefined ? approver.email : receiver!.email
    if (from !== expected) throw new Error(t('This email is from {actual}. The escrow needs one from {expected}.', { actual: email.sender, expected }))
    // The receiver may have changed the wallet since the page opened.
    page.record = await getEscrow(id) ?? page.record
    const { action, signers, wallet, title, last, done } = named === undefined ? releasing(page, email) : await naming(page, named)
    const signer = signerOf(email.sender, keyHash(email.modulus), code)
    if (!signers.includes(signer)) {
      throw new Error(t('{domain} signed it with a different key than the ones in this escrow. Ask the payer for a new one.', { domain: domainOf(email.keyName) ?? '' }))
    }
    get('#proof-title').textContent = title
    get('#last-step').textContent = last
    await checkEmail(id, action, { signer, nullifier: nullifierOf(email.signature), date: email.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})

    const { shown, proof } = await proveEmail(email, wallet, code, steps)
    const transaction = await sendEmail(id, action, shown, proof, await fees)
    const words = done(transaction)
    setWorking()
    if (!refresh(id)) return
    message(result, 'success', ...words)
    showReceipt(transaction)
    result.scrollIntoView({ block: 'nearest' })
    receipt.focus({ preventScroll: true })
  } catch (reason) {
    setWorking()
    if (!refresh(id)) return
    const failure = failureOf(reason)
    message(result, 'warning', t('Not done yet'),
      choosing && failure === Failure.EmailTooEarly ? t('A more recent email already chose the wallet.')
        : choosing && failure === Failure.EmailTooLate ? t('The date of this email is in the future. Check the clock of the computer that sent it.')
          : reasonOf(failure) ?? (reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
            : t('Stellar Testnet did not answer. Nothing was spent: try again.')))
  }
}

/** Writes down how a milestone ended, without asking the network again. */
function close({ id, record: { escrow, outcomes }, details }: Page, index: number, status: Status, transaction: string) {
  outcomes[index] = { status, at: BigInt(Math.floor(Date.now() / 1000)) }
  const known = remembered().find(entry => entry.id === id)
  if (!known && !details) return
  const total = escrow.milestones.reduce((sum, { amount }) => sum + amount, 0n)
  remember({
    title: `${details?.name}, ${money(total, escrow)}`, details: details ? pack(details) : '',
    ...known, id, receipts: { ...receiptsOf(id), [index]: transaction },
  })
}

emailDrop(get<HTMLButtonElement>('#received'), get<HTMLInputElement>('#received-file'), take)
emailDrop(get<HTMLButtonElement>('#choice'), get<HTMLInputElement>('#choice-file'), take)

// The email that names a wallet: its subject, ready to copy.
const walletSubject = () => WALLET_SUBJECT + wallet.value.trim()
function updateSubject() {
  const ready = isAddress(wallet.value.trim())
  get('#wallet-subject').textContent = ready ? walletSubject() : `${WALLET_SUBJECT}____`
  get<HTMLButtonElement>('#copy-subject').disabled = !ready
  const write = get<HTMLAnchorElement>('#write')
  write.hidden = !ready
  write.href = `mailto:?subject=${encodeURIComponent(walletSubject())}`
}
wallet.addEventListener('input', () => {
  get('#wallet-error').textContent = ''
  updateSubject()
})
const useTest = get<HTMLButtonElement>('#use-test-wallet')
async function fillTest() {
  useTest.disabled = true
  get('#wallet-error').textContent = ''
  try {
    wallet.value = (await testWallet()).address
    updateSubject()
  } catch {
    get('#wallet-error').textContent = t('Could not create a test address. Check your connection and try again.')
  }
  useTest.disabled = false
}
useTest.addEventListener('click', fillTest)
copyButton(get<HTMLButtonElement>('#copy-subject'), walletSubject)
get('#change-wallet').addEventListener('click', () => {
  current!.changing = true
  result.hidden = true
  refresh(current!.id)
  wallet.focus()
})
get('#simulate-choice').addEventListener('click', async () => {
  if (!isAddress(wallet.value.trim())) await fillTest()
  if (isAddress(wallet.value.trim())) take(await simulateEmail(walletSubject(), 0n, SIMULATED.receiver))
})

/** Writes the next approval as the simulated approver. */
function simulate(page: Page) {
  const next = milestonesOf(page).find(({ state }) => state === 'open')
  return simulateEmail(next?.signed ?? '', page.record.created_at)
}
get('#simulate-arrival').addEventListener('click', async () => take(await simulate(current!)))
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
  milestonesOf(current!).filter(({ state }) => state === 'open').map(({ subject }) => subject).join('\n'))

refund.addEventListener('click', async () => {
  const page = current!
  const { id, record } = page
  refund.disabled = true
  get('#refund span').textContent = t('Refunding…')
  let refunded = 0n
  let transaction: string | undefined
  let problem: string | undefined
  try {
    const fees = await feeAccount()
    for (const { index, amount, state } of milestonesOf(page)) {
      if (state !== 'expired') continue
      transaction = await refundMilestone(id, index, fees)
      close(page, index, Status.Refunded, transaction)
      refunded += amount
    }
  } catch (reason) {
    problem = reasonOf(failureOf(reason)) ?? t('Stellar Testnet did not answer. Try again.')
  }
  refund.disabled = false
  if (!refresh(id)) return
  if (transaction) showReceipt(transaction)
  if (problem) message(result, 'warning', t('Not refunded yet'), problem)
  else message(result, 'success', t('Money refunded'), t('{amount} went back to {payer}.', { amount: money(refunded, record.escrow), payer: shortKey(record.escrow.payer) }))
})
