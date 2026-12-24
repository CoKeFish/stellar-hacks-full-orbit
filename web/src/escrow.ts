import deployment from '../../deployments/testnet.json'
import { contract, explorer, samples } from './claims'
import { showCompose } from './compose'
import { offer } from './demo'
import { pack, signerOf, type Details, type Person } from './details'
import { approvalLink, copyButton, emailDrop, escrowLink, formatDate, get, message, myWallet, remember, remembered, rememberSent, shortKey, showAddress, walk, type Invited } from './dom'
import { showSubject } from './example'
import { showFileHelp } from './files'
import { localize, t, translate } from './i18n'
import { canSimulate, decodeWords, domainOf, isSimulated, keyHash, nullifierOf, publishedKeys, readEmail, signsForItself, SIMULATED, simulateEmail, WALLET_SUBJECT, walletIn, type SignedEmail } from './mail'
import { isEmail } from './people'
import { proveEmail, setWorking, step, working } from './proving'
import { collectable, findEscrow, milestonesOf, money, type Found, type State } from './record'
import { checkEmail, Failure, failureOf, feeAccount, getEscrow, isAccount, isAddress, receiverWallet, refundMilestone, sendEmail, Status, XLM, type Action, type Record } from './stellar'
import { getWallet } from './wallet'

// The pages of the payer and of the receiver of an escrow. Each one is a list
// of steps where only the current one is open.
const result = get('#escrow-result')
const steps = get('#steps')
const wallet = get<HTMLInputElement>('#wallet')
const mailbox = get<HTMLInputElement>('#mailbox')
const refund = get<HTMLButtonElement>('#refund')
const receipt = get<HTMLAnchorElement>('#receipt')
let current: Found & {
  /** The people whose emails this browser can simulate. */
  plays: { approver: boolean, receiver: boolean }
  /** It is the page of the payer, not the one of the receiver. */
  paying: boolean
  /** The people of the escrow are simulated. */
  demo: boolean
  /** The payer also approves. */
  self: boolean
  /** The payer opens again a step that was done. */
  again?: Invited
  /** The wallet that the receiver chose here, before their email confirms it. */
  chosen?: string
  /** The receiver opened that email, or says that they have it. */
  wrote?: boolean
  /** The receiver wants another wallet than the one they confirmed. */
  changing?: boolean
} | undefined
type Page = NonNullable<typeof current>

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
      open: () => t('Approve by {date}', { date: formatDate(email_by) }),
      late: () => t('Use the email before {date}', { date: formatDate(refund_from) }),
      expired: () => t('Nobody used the email by {date}', { date: formatDate(refund_from) }),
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

const urlOf = (link: string) => new URL(link, location.href).href

/** The steps of the payer: one link for each person, in an email that is already written. */
function showShare({ id, record, details, demo, self, again }: Page, amount: string, anyPaid: boolean) {
  const { name, approver, receiver } = details!
  const packed = pack(details!)
  const sent = remembered().find(entry => entry.id === id)?.sent ?? []
  const several = record.escrow.milestones.length > 1
  walk(get('#share'), [true,
    again !== 'receiver' && (sent.includes('receiver') || anyPaid || !!receiver && !!record.wallet),
    again !== 'approver' && sent.includes('approver') && !(self && several),
    false])

  const invite = (who: Invited, link: string, email: string | undefined, draft: { subject: string, body: string }) => {
    const button = get<HTMLAnchorElement>(`#send-${who}`)
    if (demo || who === 'approver' && self) {
      button.href = link
      button.removeAttribute('target')
      button.textContent = who === 'receiver' ? t('See it as the receiver') : demo ? t('See it as the approver') : t('Approve')
    } else {
      showCompose(button, { ...draft, to: email })
      button.textContent = email ? t('Send it to {email}', { email }) : t('Write the email')
    }
  }
  invite('receiver', escrowLink(id, packed), receiver?.email, {
    subject: t('{amount} in escrow for you', { amount }),
    body: t('The payment of “{name}” is already in escrow. Open this link to see it and get paid:', { name }) + `\n\n${urlOf(escrowLink(id, packed))}`,
  })
  invite('approver', approvalLink(id, packed), approver.email, approvalDraft(id, details!))
  get('#to-approver h2').textContent = self ? t('Approve when the job is done') : t('Send the approver their link')
  get('#to-approver .now p').textContent = self ? t('One email of yours releases the money.') : t('With it, approving is one email that is already written.')
  get('#copy-approver').hidden = self
}
const approvalDraft = (id: string, details: Details) => ({
  subject: t('Can you approve “{name}”?', { name: details.name }),
  body: t('When it is done, approve the payment of “{name}” here. It is only one email:', { name: details.name }) + `\n\n${urlOf(approvalLink(id, pack(details)))}`,
})

/** The steps of the receiver. Whoever was named by a Stellar address only has the last one. */
function showCollect(page: Page) {
  const { id, record, details, plays, chosen, wrote, changing } = page
  const { approver, receiver } = details!
  const confirmed = !!record.wallet && !changing
  walk(get('#collect'), receiver ? [confirmed || !!chosen, confirmed || !!wrote, confirmed, false] : [undefined, undefined, undefined, false])
  get('#chosen').textContent = shortKey((confirmed ? record.wallet : chosen) ?? '')
  get('#confirm .then').hidden = confirmed

  const link = urlOf(escrowLink(id, pack(details!)))
  for (const [step, email] of [['#bring', mailbox.value], ['#claim', receiver?.email]] as const) {
    showFileHelp(get(`${step} .file-help`), email)
    showCompose(get<HTMLAnchorElement>(`${step} .on-phone a`), { to: receiver?.email, subject: details!.name, body: link }, receiver?.email)
  }
  showAddress(get('#claim-from'), approver.email)
  showCompose(get<HTMLAnchorElement>('#ask-approval'), { ...approvalDraft(id, details!), to: approver.email }, receiver?.email)
  if (receiver) showAddress(get('#write-from'), receiver.email)
  get('#wallet-subject').textContent = walletSubject()
  showCompose(get<HTMLAnchorElement>('#write'), { to: mailbox.value.trim(), subject: walletSubject() }, receiver?.email)

  const next = milestonesOf(page).find(({ state }) => state === 'open')
  const [ana, dana] = [SIMULATED.receiver, SIMULATED.approver].map(person => person.split(' ')[0])
  if (receiver && !confirmed) offer(plays.receiver ? { label: t('Simulate the email of {name}', { name: ana }), write: writeChoice, use: take } : undefined)
  else offer(plays.approver && next ? {
    label: t('Simulate the approval of {name}', { name: dana }), use: take,
    write: () => simulateEmail(next.signed ?? '', record.created_at),
  } : undefined)
}

/** Shows an escrow and returns the title and introduction for the page. */
function show(page: Page): [title: string, intro: string] {
  const { id, record, details, paying } = page
  const { escrow } = record
  const milestones = milestonesOf(page)
  const sum = (...states: State[]) => milestones.filter(({ state }) => states.includes(state)).reduce((all, { amount }) => all + amount, 0n)
  const [paid, waiting, expired, refunded] = [sum('paid'), sum('open', 'late'), sum('expired'), sum('refunded')]
  const parts = [
    paid && t('{amount} paid', { amount: money(paid, escrow) }),
    waiting + expired && t('{amount} in escrow', { amount: money(waiting + expired, escrow) }),
    refunded && t('{amount} refunded', { amount: money(refunded, escrow) }),
  ].filter(part => typeof part === 'string')
  const busy = working() === id && !paying
  const byEmail = escrow.receiver.tag === 'Email'

  get('#worth').textContent = money(paid + waiting + expired + refunded, escrow)
  get('#worth-of').textContent = parts.length > 1 ? parts.join(', ')
    : paid ? t('Paid') : refunded ? t('Refunded') : t('In escrow')
  get('#escrow-token').hidden = escrow.token === XLM
  get<HTMLAnchorElement>('#escrow-token a').href = `${explorer}/contract/${escrow.token}`
  get('#escrow-payer').parentElement!.hidden = paying
  get('#escrow-payer').textContent = shortKey(escrow.payer)
  showPerson(get('#escrow-approver'), details?.approver)
  if (byEmail) showPerson(get('#escrow-receiver'), details?.receiver)
  else showWallet(get('#escrow-receiver'), record.wallet)
  get('#escrow-wallet').parentElement!.hidden = !byEmail
  showWallet(get('#escrow-wallet'), record.wallet)
  const single = milestones.length === 1
  get('#escrow-due').parentElement!.hidden = !single || milestones[0].state !== 'open'
  get('#escrow-due').textContent = formatDate(milestones[0].email_by)
  showLedger(page)
  get('#parts').hidden = busy || single && !!details
  get('#proof').hidden = !busy

  const active = !!details && waiting > 0n && !busy
  get('#share').hidden = !active || !paying
  get('#collect').hidden = !active || paying
  offer()
  if (active && paying) showShare(page, money(paid + waiting + expired + refunded, escrow), paid > 0n)
  else if (active) showCollect(page)
  refund.hidden = !expired || busy
  get('#refund span').textContent = t('Refund {amount} to the payer', { amount: money(expired, escrow) })
  showReceipt(waiting || expired ? undefined : Object.values(receiptsOf(id)).at(-1) ?? '')

  return [details?.name || t('Escrow'),
    !details && waiting ? t('This is what everyone can see on Stellar. To get the money, ask the payer for the whole link.')
      : waiting && paying ? t('You pay. The money waits until the approver sends an email.')
        : waiting ? t('You receive this money. Follow the steps to get it.')
          : expired ? t('The time to use the email has passed. What is left can be refunded to the payer.')
            : refunded ? t('This escrow has ended.') : t('Everything was paid.')]
}

const signersOf = ({ escrow: { approver, receiver } }: Record) =>
  ({ approver, receiver: receiver.tag === 'Email' ? receiver.values[0] : [] })
/** The published keys with which a person can sign for this escrow. */
const keysIn = async ({ email, keys }: Person, signers: bigint[], code: bigint) =>
  (await publishedKeys(keys)).filter(({ hash }) => signers.includes(signerOf(email, hash, code)))

/** Returns the heading of the page, or undefined if there is no such escrow. */
export async function openEscrow(id: string, packed?: string, paying = false): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  const found = await findEscrow(id, packed)
  if (!found) return undefined
  const { record, details } = found
  const signers = signersOf(record)
  const canPlay = async (person: Person | undefined, signers: bigint[]) =>
    !!person && canSimulate(person.keys) && (await keysIn(person, signers, details!.code)).length > 0
  const entry = remembered().find(entry => entry.id === id)
  const demo = !!details?.approver.keys.some(isSimulated)
  current = {
    ...found, paying, demo, self: !!entry?.self,
    // In the browser of the payer, the wallet is the payer's.
    chosen: entry?.mine ? undefined : myWallet(),
    plays: { approver: await canPlay(details?.approver, signers.approver), receiver: await canPlay(details?.receiver, signers.receiver) },
  }
  result.hidden = true
  showByWallet(false)
  const heading = show(current)
  get('#escrow-signer').textContent = ''
  if (details && milestonesOf(current).some(({ state }) => collectable(state))) showSigner(current, details)
  return [...heading, demo]
}

/** Reads the escrow again, for someone who comes back to its page. */
export async function renew() {
  const page = current
  if (!page || working()) return
  const record = await getEscrow(page.id).catch(() => undefined)
  if (!record || working() || current !== page) return
  page.record = record
  refresh(page.id)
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
  const signers = signersOf(record)
  try {
    if (receiver && !(await keysIn(receiver, signers.receiver, code)).length) {
      return show('warning', t('The key of {domain} is not the one of the receiver in this escrow. Before you start, check that the wallet is yours.', { domain: receiver.email.split('@').pop()! }))
    }
    if (approver.keys.some(isSimulated)) return show('', '')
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
  [Failure.Expired]: () => t('The time to use the email has passed.'),
  [Failure.NotExpired]: () => t('The receiver still has time to get it.'),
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
  if (!isAddress(named)) throw new Error(t('Its subject is “{actual}”. It has to be exactly the one of the email in step 2.', { actual: WALLET_SUBJECT + named }))
  if (!(await isAccount(named))) throw new Error(t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: shortKey(named) }))
  return {
    action: { wallet: named }, signers: signersOf(record).receiver, wallet: named,
    title: t('Choosing your wallet'), last: t('Save your wallet on Stellar'),
    done() {
      record.wallet = named
      page.changing = page.wrote = false
      page.chosen = undefined
      return [t('Wallet confirmed'), t('Keep that email: it also works for your other escrows.')]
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
    // The person may have looked at another page of this escrow meanwhile.
    if (current?.id === id) current.record = page.record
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

emailDrop(document.querySelectorAll<HTMLElement>('#collect .drop'), get<HTMLInputElement>('#received-file'), take)
for (const button of document.querySelectorAll('#collect .on-phone button')) {
  button.addEventListener('click', () => button.closest<HTMLElement>('.with-file')!.dataset.here = '')
}

/** Changes something in the page and shows its next step. */
function update(changes: Partial<Page>) {
  Object.assign(current!, changes)
  result.hidden = true
  refresh(current!.id)
}

// The payer: a link is done once its email is open.
for (const who of ['receiver', 'approver'] as const) {
  get(`#send-${who}`).addEventListener('click', () => {
    const page = current!
    if (who === 'approver' && page.self) return
    rememberSent(page.id, who)
    setTimeout(() => { if (current === page) update({ again: undefined }) }) // after the browser follows the link
  })
  get(`#to-${who} .then button`).addEventListener('click', () => update({ again: who }))
}
copyButton(get<HTMLButtonElement>('#copy-receiver'), () => urlOf(escrowLink(current!.id, pack(current!.details!))))
copyButton(get<HTMLButtonElement>('#copy-approver'), () => urlOf(approvalLink(current!.id, pack(current!.details!))))

// The receiver, first step: a wallet.
function showByWallet(open: boolean) {
  get('#by-wallet').hidden = !open
  get('#wallet-ways').hidden = get('#wallet-hint').hidden = open
  get('#wallet-error').textContent = ''
}
get('#write-address').addEventListener('click', () => {
  showByWallet(true)
  wallet.focus()
})
function useWallet() {
  const address = wallet.value.trim()
  if (isAddress(address)) return update({ chosen: address })
  get('#wallet-error').textContent = t('Write a Stellar address. It starts with G or C.')
  wallet.focus()
}
get('#use-wallet').addEventListener('click', useWallet)
wallet.addEventListener('keydown', event => { if (event.key === 'Enter') useWallet() })
wallet.addEventListener('input', () => { get('#wallet-error').textContent = '' })
for (const way of ['create', 'find'] as const) {
  get(`#${way}-my-wallet`).addEventListener('click', async ({ currentTarget }) => {
    const page = current
    const address = await getWallet(currentTarget as HTMLButtonElement, get('#my-wallet-status'), way)
    if (address && current === page) update({ chosen: address })
  })
}
get('#other-wallet').addEventListener('click', () => {
  showByWallet(false)
  update({ chosen: undefined, wrote: false, changing: !!current!.record.wallet })
})

// Second step: the email that names it, sent to a mailbox that will have it signed.
const walletSubject = () => WALLET_SUBJECT + (current?.chosen ?? '____')
mailbox.addEventListener('input', () => {
  get('#mailbox-error').textContent = ''
  refresh(current!.id)
})
get('#write').addEventListener('click', event => {
  const to = mailbox.value.trim()
  const problem = !isEmail(to) ? t('Write an email address.')
    : to.toLowerCase() === current!.details!.receiver!.email ? t('It has to be another address. The copy that you keep has no signature.') : ''
  get('#mailbox-error').textContent = problem
  if (problem) {
    event.preventDefault()
    return mailbox.focus()
  }
  setTimeout(() => update({ wrote: true }))
})
get('#have-email').addEventListener('click', () => update({ wrote: true }))
get('#write-again').addEventListener('click', () => update({ wrote: false }))
copyButton(get<HTMLButtonElement>('#copy-subject'), walletSubject)

/** The email of the simulated receiver. They have their own wallet, unless another was chosen. */
async function writeChoice() {
  const page = current!
  try {
    page.chosen ??= (await receiverWallet()).address
  } catch (reason) {
    message(result, 'warning', t('Not done yet'), t('Stellar Testnet did not answer. Try again.'))
    throw reason
  }
  return simulateEmail(WALLET_SUBJECT + page.chosen, 0n, SIMULATED.receiver)
}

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
