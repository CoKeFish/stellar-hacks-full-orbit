import deployment from '../../deployments/testnet.json' with { type: 'json' }
import { contract, explorer, samples } from './claims'
import { showCompose } from './compose'
import { showDeliver } from './deliver'
import type { Handed } from './delivery'
import { offer } from './demo'
import { pack, type Details, type Person } from './details'
import { approvalLink, copyButton, emailDrop, escrowLink, formatDate, get, message, myWallet, remember, remembered, rememberTold, shortKey, showAddress, walk } from './dom'
import { showSubject } from './example'
import { showFileHelp } from './files'
import { localize, t, translate } from './i18n'
import { canSimulate, domainOf, isSimulated, nullifierOf, readEmail, signsForItself, SIMULATED, simulateEmail, WALLET_SUBJECT } from './mail'
import { letterToAll } from './letters'
import { approvalDraft, approvalEmail, bookOf, canRemind, canSendLinks, follow, handIn, MAILBOX, progressOf, progressOfBook, remind, sendLinks, whenPaid, type BookProgress, type Progress } from './mailbox'
import { keysIn, purposeOf, reasonOf, signersOf } from './match'
import { currencyOf, obstacle, receiverWallet } from './money'
import { proveEmail, setWorking, step, working } from './proving'
import { collectable, findEscrow, milestonesOf, money, type Found, type State } from './record'
import { checkEmail, failureOf, feeAccount, getEscrow, isAddress, refundMilestone, sendEmail, Status, type Action } from './stellar'
import { eventsOf, isDelivered, lastFor, newsBox, readDeliveries, showDelivery, showHistory } from './story'
import { isWork } from './trustless'
import { getWallet } from './wallet'

// The pages of the payer and of the receiver of an escrow. Each one is a list
// of steps where only the current one is open.
const result = get('#escrow-result')
const steps = get('#steps')
const wallet = get<HTMLInputElement>('#wallet')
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
  /** The milestone whose email that payer opened last. Whether it left, only their mailbox knows. */
  opened?: number
  /** The payer wants to send the links again. */
  again?: boolean
  /** The mailbox is sending the links. */
  telling?: boolean
  /** The wallet that the receiver chose here, before their email confirms it. */
  chosen?: string
  /** The receiver opened that email. Whether it left, only their mailbox knows. */
  wrote?: boolean
  /** The receiver wants another wallet than the one they confirmed. */
  changing?: boolean
  /** Why the wallet of the receiver cannot get this money yet. */
  blocked?: string
  /** What the mailbox of Postpaid says about the emails that it got. */
  progress?: Progress
  /** Everything else that it says to whoever has the link. */
  heard?: BookProgress
  /** What the receiver delivered. */
  handed: Handed[]
  /** Whether the mailbox can write to people. */
  posts?: boolean
} | undefined
type Page = NonNullable<typeof current>

/** The transactions that closed the milestones, as far as this browser and the mailbox know. */
function receiptsOf(id: string): { [milestone: number]: string } {
  const example = Object.values(deployment.escrows).find(escrow => escrow.id === id)
  const heard = Object.entries(current?.id === id ? current.progress ?? {} : {})
    .flatMap(([about, { transaction }]) => about !== 'wallet' && transaction ? [[about, transaction]] : [])
  const { deposit: _, ...kept } = remembered().find(entry => entry.id === id)?.receipts ?? {}
  return { ...example && [example.release, example.refund], ...Object.fromEntries(heard), ...kept }
}
/** What the mailbox is proving now for this escrow. */
const beingProved = ({ progress = {} }: Page) => Object.keys(progress).find(about => ['queued', 'proving'].includes(progress[about].state))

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
      disputed: () => t('In dispute'),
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

/** The steps of the payer: the others get their links, and whoever approves does it here if it is the payer. */
function showShare(page: Page, amount: string, anyPaid: boolean) {
  const { id, record, details, demo, self, again, telling } = page
  const { name, approver, receiver } = details!
  const told = remembered().find(entry => entry.id === id)?.told
  const next = nextApproval(page)
  const others = [receiver?.email, self ? undefined : approver.email].filter(email => email !== undefined)
  // In the demo there are no emails: the payer goes to the page of each person.
  const reached = demo ? self && (!!told || !!record.wallet) : !!told
  walk(get('#share'), [true, !others.length ? undefined : !again && (reached || anyPaid), self ? !next : undefined, false])

  const [title, words, button] = [get('#to-people h2'), get('#to-people .now p'), get<HTMLAnchorElement>('#send-links')]
  const ready = title.parentElement!.dataset.state === 'done'
  title.textContent = demo && !ready ? t('See what each person sees') : ready ? others.length > 1 ? t('They have their links') : t('They have their link')
    : others.length > 1 ? t('Send them their links') : t('Send them their link')
  get('#told').textContent = told === 'postpaid' ? t('Postpaid wrote to {people}.', { people: others.join(', ') }) : ''
  get('#copy-receiver').hidden = !receiver
  get('#copy-approver').hidden = self
  button.hidden = !!telling
  if (demo) {
    const toReceiver = !!receiver && !told && !record.wallet
    words.textContent = t('Each person has a page of their own.')
    button.href = (toReceiver ? escrowLink : approvalLink)(id, pack(details!))
    button.textContent = toReceiver ? t('See it as the receiver') : t('See it as the approver')
  } else {
    const packed = pack(details!)
    words.textContent = telling ? t('Postpaid is sending them…') : t('It is only one email, and it is already written.')
    const links = { receiver: receiver && urlOf(escrowLink(id, packed)), approver: self ? undefined : urlOf(approvalLink(id, packed)) }
    showCompose(button, { ...letterToAll(t, { name, amount }, links), to: others.join(',') }, self ? approver.email : undefined)
    button.textContent = t('Write the email')
  }
  if (self && next) showOwnApproval(page, next)
  showTurn(page, next)

  const arriving = Object.entries(page.progress ?? {}).filter(([about]) => about !== 'wallet').map(([, job]) => job)
  const moving = arriving.find(({ state }) => state === 'proving') ?? arriving.find(({ state }) => state === 'queued')
  const held = arriving.some(({ state }) => state === 'held')
  const now = working() === id || moving ? whenPaid(moving)
    : held ? t('The money leaves as soon as the wallet of the receiver is ready.')
      : next && page.opened === next.index ? t('Waiting for your email. It can take a minute.') : ''
  for (const line of document.querySelectorAll<HTMLElement>('#share .waiting')) {
    line.hidden = !now
    line.textContent = now
    line.toggleAttribute('data-still', held)
  }
}

/** What the payer waits for, and a reminder in the thread that this person already has. */
function showTurn({ record: { wallet }, details, heard, handed, posts, self, demo }: Page, next: ReturnType<typeof nextApproval>) {
  const { approver, receiver } = details!
  const choosing = !wallet && !!receiver
  get('#whose-turn').textContent = choosing ? t('{person} has to choose a wallet.', { person: receiver.email }) : !next || self ? t('There is nothing else to do.')
    : isDelivered(handed, next.index) ? t('Delivered. {person} has to approve it.', { person: approver.email }) : t('{person} has to approve it.', { person: approver.email })
  const letters = (choosing ? heard?.people[0].letters : self ? undefined : heard?.approver) ?? []
  get('#remind').hidden = demo || !posts || !next && !choosing || !canRemind(letters)
}

/** What was delivered and waits for an answer, what already happened, and the news for the payer. */
function showStory(page: Page) {
  const { id, record, details, handed, heard, paying, demo, posts } = page
  const milestones = milestonesOf(page)
  const waiting = details ? milestones.filter(({ state }) => collectable(state)).flatMap(({ index }) => lastFor(handed, index) ?? []) : []
  get('#escrow-handed').replaceChildren(...waiting.map(delivery => showDelivery(delivery, details!)))
  const receipts = remembered().find(entry => entry.id === id)?.receipts ?? {}
  const events = eventsOf({
    record, handed, letters: heard?.people[0].letters, approver: heard?.approver,
    transactionOf: about => page.progress?.[about]?.transaction ?? (typeof about === 'number' ? receiptsOf(id)[about] : receipts[about]),
  })
  get('#escrow-past').hidden = !details
  showHistory(get('#escrow-past .history'), events)
  // Before it answers, the mailbox may not know this escrow, and it would refuse the email.
  news.show(paying && details && posts && heard && !demo && milestones.some(({ state }) => state !== 'paid' && state !== 'refunded')
    ? { book: bookOf(id, pack(details)), name: details.name, on: heard.news, from: page.self ? details.approver.email : undefined } : undefined)
}
const news = newsBox(get('#escrow-news'))

/** The first milestone that still needs an approval. */
const nextApproval = (page: Page) => milestonesOf(page).find(({ index, state }) =>
  state === 'open' && (page.progress?.[index]?.state ?? 'failed') === 'failed')

/** A payer who also approves does it here, without another page. */
function showOwnApproval({ id, record: { escrow }, details, demo, opened }: Page, { index, subject, amount }: NonNullable<ReturnType<typeof nextApproval>>) {
  const several = escrow.milestones.length > 1
  const again = opened === index
  const button = get<HTMLAnchorElement>('#send-approver')
  get('#to-approver .now p').textContent = several ? t('Your email releases “{subject}”.', { subject }) : t('One email of yours releases the money.')
  showCompose(button, approvalEmail(details!, subject), details!.approver.email)
  button.className = again ? 'secondary' : 'primary'
  button.textContent = again && !demo ? t('Open it again') : t('Approve {amount}', { amount: money(amount, escrow) })
  const others = get<HTMLAnchorElement>('#other-approvals')
  others.hidden = !several
  others.href = approvalLink(id, pack(details!))
}

/** The steps of the receiver. Whoever was named by a Stellar address only has the last one. */
function showCollect(page: Page) {
  const { id, record, details, plays, chosen, wrote, changing } = page
  const { approver, receiver } = details!
  const confirmed = !!record.wallet && !changing
  walk(get('#collect'), receiver ? [confirmed || !!chosen, confirmed, false] : [undefined, undefined, false])
  get('#chosen').textContent = shortKey((confirmed ? record.wallet : chosen) ?? '')
  get('#confirm-wait').hidden = !wrote
  get('#write').textContent = wrote ? t('Open it again') : t('Write the email')
  get('#write').className = wrote ? 'secondary' : 'primary'
  for (const step of ['#confirm', '#claim']) showFileHelp(get(`${step} .file-help`), receiver?.email)
  showAddress(get('#claim-from'), approver.email)
  get('#claim-note').textContent = translate(page.blocked ?? '')
  showCompose(get<HTMLAnchorElement>('#ask-approval'), { ...approvalDraft(details!, urlOf(approvalLink(id, pack(details!)))), to: approver.email }, receiver?.email)
  if (receiver) showAddress(get('#write-from'), receiver.email)
  get('#wallet-subject').textContent = walletSubject()
  showCompose(get<HTMLAnchorElement>('#write'), { to: MAILBOX, subject: walletSubject(), body: t('With this email I choose the wallet where I get my money. It does not send money to anyone.') }, receiver?.email)

  if (showDeliver({ ...page, simulated: plays.receiver }, page.handed.length, () => ask(page))) {
    message(result, 'success', t('Delivered'), t('{person} can already see it, and has to approve it.', { person: approver.email }))
  }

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
  const proving = beingProved(page)
  const busy = (working() === id || proving !== undefined) && !paying
  const byEmail = escrow.receiver.tag === 'Email'

  get('#worth').textContent = money(paid + waiting + expired + refunded, escrow)
  get('#worth-of').textContent = parts.length > 1 ? parts.join(', ')
    : paid ? t('Paid') : refunded ? t('Refunded') : t('In escrow')
  get('#escrow-token').hidden = currencyOf(escrow.token) !== undefined
  get('#escrow-dollars').hidden = currencyOf(escrow.token) !== 'USDC'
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
  get('#all-paid').hidden = !paid || waiting + expired + refunded > 0n
  if (proving !== undefined && working() !== id) {
    get('#proof-title').textContent = proving === 'wallet' ? t('Choosing your wallet') : milestones[Number(proving)].subject
    get('#last-step').textContent = proving === 'wallet' ? t('Save your wallet on Stellar') : t('Get paid')
    const { ahead } = page.progress![proving]
    get('#proof-note').textContent = `${ahead ? `${whenPaid({ ahead })} ` : ''}${t('You can close this page: Postpaid finishes alone.')}`
    get('#files-step').hidden = true
    step(steps, 2)
  }

  const active = !!details && waiting > 0n && !busy
  get('#share').hidden = !active || !paying
  get('#collect').hidden = !active || paying
  offer()
  if (active && paying) showShare(page, money(paid + waiting + expired + refunded, escrow), paid > 0n)
  else if (active) showCollect(page)
  showStory(page)
  refund.hidden = !expired || busy
  get('#refund span').textContent = t('Refund {amount} to the payer', { amount: money(expired, escrow) })
  showReceipt(waiting || expired ? undefined : Object.values(receiptsOf(id)).at(-1) ?? '')

  return [details?.name || t('Escrow'),
    !details && waiting ? t('This is what everyone can see on Stellar. To get the money, ask the payer for the whole link.')
      : waiting && paying ? page.self ? t('You pay and approve. The money waits until you send an email.') : t('You pay. The money waits until the approver sends an email.')
        : waiting ? t('You receive this money. Follow the steps to get it.')
          : expired ? t('The time to use the email has passed. What is left can be refunded to the payer.')
            : refunded ? t('This escrow has ended.') : t('Everything was paid.')]
}

/** Returns the heading of the page, or undefined if there is no such escrow. */
export async function openEscrow(id: string, packed?: string, paying = false): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  if (isWork(id)) return undefined // its receiver goes to Trustless Work
  const found = await findEscrow(id, packed)
  if (!found) return undefined
  const { record, details } = found
  const signers = signersOf(record)
  const canPlay = async (person: Person | undefined, signers: bigint[]) =>
    !!person && canSimulate(person.keys) && (await keysIn(person, signers, details!.code)).length > 0
  const entry = remembered().find(entry => entry.id === id)
  const demo = !!details?.approver.keys.some(isSimulated)
  current = {
    ...found, paying, demo, blocked: await obstacleOf(record), self: !!entry?.self, handed: [],
    // In the browser of the payer, the wallet is the payer's.
    chosen: entry?.mine || remembered().some(other => other.group && other.mine && id.startsWith(other.id)) ? undefined : myWallet(),
    plays: { approver: await canPlay(details?.approver, signers.approver), receiver: await canPlay(details?.receiver, signers.receiver) },
  }
  result.hidden = true
  showByWallet(false)
  if (paying && details && entry?.mine && !demo && !entry.told) tellPeople(current, details)
  const heading = show(current)
  get('#escrow-signer').textContent = ''
  const page = current
  if (details && milestonesOf(page).some(({ state }) => collectable(state))) {
    showSigner(page, details)
    follow(id, pack(details), heard => hearAll(page, heard))
    if (paying && !demo) canSendLinks().then(posts => {
      page.posts = posts
      refresh(id)
    })
  } else if (details) ask(page) // it has the receipts
  else progressOf(id).then(progress => progress && hear(page, progress))
  return [...heading, demo]
}

const obstacleOf = async ({ wallet, escrow }: Found['record']) => wallet ? obstacle(wallet, escrow.token).catch(() => undefined) : undefined

/** The mailbox writes to the other people. If it cannot, the payer sees an email to send. */
async function tellPeople(page: Page, details: Details) {
  page.telling = true
  if (await sendLinks(page.id, pack(details), page.self ? 'receiver' : undefined)) rememberTold(page.id, 'postpaid')
  page.telling = false
  refresh(page.id)
}

/** Reads the escrow again, for someone who comes back to its page. */
export async function renew() {
  const page = current
  if (!page || working()) return
  const record = await getEscrow(page.id).catch(() => undefined)
  const blocked = record && await obstacleOf(record)
  if (!record || working() || current !== page) return
  Object.assign(page, { record, blocked })
  refresh(page.id)
}

const ask = async (page: Page) => {
  const heard = await progressOfBook(bookOf(page.id, pack(page.details!)))
  if (heard) await hearAll(page, heard)
}
async function hearAll(page: Page, heard: BookProgress) {
  const [{ progress, handed }] = heard.people
  const [delivered] = await readDeliveries(bookOf(page.id, pack(page.details!)), [{ id: page.id, details: page.details!, record: page.record, notices: handed }])
  Object.assign(page, { heard, handed: delivered })
  await hear(page, progress)
}
/** Shows what changed in the mailbox since the last time. */
async function hear(page: Page, progress: Progress) {
  const before = page.progress
  page.progress = progress
  if (current !== page || working()) return
  const changed = Object.entries(progress).filter(([about, { state }]) => before && before[about]?.state !== state)
    .sort(([a], [b]) => Number(b === 'wallet') - Number(a === 'wallet')) // the payment is the last news, if both came at once
  if (!before || changed.some(([, { state }]) => state === 'done')) page.record = await getEscrow(page.id).catch(() => undefined) ?? page.record
  if (!refresh(page.id)) return
  for (const [about, { state, transaction = '', problem }] of changed) {
    if (state === 'failed') message(result, 'warning', t('Not done yet'), translate(problem ?? ''))
    if (state === 'held' && !page.paying) message(result, 'success', t('Approved'), t('The money leaves as soon as the wallet of the receiver is ready.'))
    if (state !== 'done') continue
    if (about === 'wallet') {
      page.chosen = undefined
      page.changing = page.wrote = false
      refresh(page.id)
      const approved = Object.values(progress).find(({ state }) => state === 'held' || state === 'queued' || state === 'proving')
      if (!page.paying) message(result, 'success', t('Wallet confirmed'), approved ? whenPaid(approved) : t('Now only the approval is missing.'))
    } else {
      message(result, 'success', ...sent(page, Number(about)))
      showReceipt(transaction)
    }
  }
}
const sent = ({ record: { escrow, wallet } }: Page, index: number): [title: string, text: string] => [
  t('{amount} sent', { amount: money(escrow.milestones[index].amount, escrow) }),
  t('It is now in {wallet}. Stellar only saw the proof, not the email.', { wallet: shortKey(wallet ?? '') }),
]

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

/** Shows the escrow again if the person is still on its page. */
function refresh(id: string) {
  if (current?.id !== id) return false
  get('#intro').textContent = show(current)[1]
  return true
}

/** Takes the file of an email. The mailbox proves it, or this browser if the mailbox does not answer. */
async function take(raw: Uint8Array) {
  const page = current
  if (!page?.details) return
  const { id } = page
  if (working()) return message(result, 'warning', t('Not done yet'), t('Wait until the other proof finishes.'))
  setWorking(id)
  result.hidden = true
  get('#proof-title').textContent = t('Checking the email…')
  get('#proof-note').textContent = ''
  get('#files-step').hidden = true
  step(steps, 0)
  refresh(id)
  get('#proof').scrollIntoView({ block: 'nearest' })
  try {
    const progress = await handIn(id, pack(page.details), raw)
    if (!progress) return await proveHere(page, raw)
    setWorking()
    page.progress ??= {}
    await hear(page, progress)
  } catch (reason) {
    setWorking()
    if (!refresh(id)) return
    message(result, 'warning', t('Not done yet'), reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
      : t('Stellar Testnet did not answer. Nothing was spent: try again.'))
  }
}

/** Proves an email and sends the proof without the mailbox. */
async function proveHere(page: Page, raw: Uint8Array) {
  const { id, record, details } = page
  let action: Action | undefined
  try {
    const email = await readEmail(raw)
    // The receiver may have changed the wallet since the page opened.
    page.record = await getEscrow(id) ?? record
    const purpose = await purposeOf(email, details!, page.record)
    const { signer, claimant: wallet } = purpose
    action = purpose.action
    const choosing = 'wallet' in action
    if (!wallet) throw new Error(page.record.wallet ? await obstacle(page.record.wallet, record.escrow.token) : t('The receiver has not chosen a wallet yet.'))
    get('#proof-title').textContent = 'milestone' in action ? milestonesOf(page)[action.milestone].subject : t('Choosing your wallet')
    get('#last-step').textContent = choosing ? t('Save your wallet on Stellar') : t('Get paid')
    get('#proof-note').textContent = t('Keep this page open. The email does not leave this computer.')
    get('#files-step').hidden = false
    await checkEmail(id, action, { signer, nullifier: nullifierOf(email.signature), date: email.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})

    const { shown, proof } = await proveEmail(email, wallet, details!.code, steps)
    const transaction = await sendEmail(id, action, shown, proof, await fees)
    let words: [title: string, text: string] = [t('Wallet confirmed'), t('Now only the approval is missing.')]
    if ('milestone' in action) {
      close(page, action.milestone, Status.Paid, transaction)
      words = sent(page, action.milestone)
    } else {
      page.record.wallet = wallet
      page.changing = page.wrote = false
      page.chosen = undefined
    }
    setWorking()
    // The person may have looked at another page of this escrow meanwhile.
    if (current?.id === id) current.record = page.record
    if (!refresh(id)) return
    message(result, 'success', ...words)
    showReceipt(transaction)
    result.scrollIntoView({ block: 'nearest' })
    receipt.focus({ preventScroll: true })
  } catch (reason) {
    const known = reasonOf(failureOf(reason), !!action && 'wallet' in action)
    throw known ? new Error(known) : reason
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
    ...known, id, receipts: { ...known?.receipts, ...receiptsOf(id), [index]: transaction },
  })
}

emailDrop(document.querySelectorAll<HTMLElement>('#collect .drop'), get<HTMLInputElement>('#received-file'), take)

/** Changes something in the page and shows its next step. */
function update(changes: Partial<Page>) {
  Object.assign(current!, changes)
  result.hidden = true
  refresh(current!.id)
}

// The payer: this is done once the email is open. Whether it left, only their mailbox knows.
get('#send-links').addEventListener('click', () => {
  const page = current!
  setTimeout(() => { // after the browser follows the link
    rememberTold(page.id, 'payer')
    if (current === page) update({ again: false })
  })
})
get('#remind').addEventListener('click', async () => {
  const page = current!
  const sent = await remind(bookOf(page.id, pack(page.details!)), page.record.wallet || !page.details!.receiver ? 'approver' : 0)
  if (sent) await ask(page)
  else page.posts = false
  if (!refresh(page.id)) return
  if (sent) message(result, 'success', t('Reminder sent'), t('It is in the same thread as the first email, and the answers do not go to Postpaid.'))
  else message(result, 'warning', t('Postpaid could not write to them now'), t('Try again later, or write to them from your own email.'))
})
get('#to-people .then button').addEventListener('click', () => update({ again: true }))
get('#send-approver').addEventListener('click', event => approve(current!, event))
async function approve(page: Page, event: Event) {
  const { index, signed } = nextApproval(page)!
  if (!page.demo) return void setTimeout(() => { if (current === page) update({ opened: index }) }) // after the browser follows the link
  event.preventDefault()
  if (page.plays.approver) take(await simulateEmail(signed ?? '', page.record.created_at))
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
async function useWallet() {
  const [page, address] = [current!, wallet.value.trim()]
  const problem = isAddress(address) ? await obstacle(address, page.record.escrow.token).catch((reason: Error) => reason.message)
    : 'Write a Stellar address. It starts with G or C.'
  if (current !== page || wallet.value.trim() !== address) return
  if (!problem) return update({ chosen: address })
  get('#wallet-error').textContent = translate(problem)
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

// Second step: the email that names it.
const walletSubject = () => WALLET_SUBJECT + (current?.chosen ?? '____')
get('#write').addEventListener('click', async event => {
  if (!current!.plays.receiver) return void setTimeout(() => update({ wrote: true })) // after the browser follows the link
  // Nobody can send the email of a simulated person.
  event.preventDefault()
  const email = await writeChoice().catch(() => undefined) // it already said why
  if (email) take(email)
})
copyButton(get<HTMLButtonElement>('#copy-subject'), walletSubject)

/** The email of the simulated receiver. They have their own wallet, unless another was chosen. */
async function writeChoice() {
  const page = current!
  try {
    page.chosen ??= (await receiverWallet(currencyOf(page.record.escrow.token) ?? 'XLM', page.details!.receiver!.email)).address
  } catch (reason) {
    message(result, 'warning', t('Not done yet'), t('Stellar Testnet did not answer. Try again.'))
    throw reason
  }
  return simulateEmail(WALLET_SUBJECT + page.chosen, 0n, page.details!.receiver!.email)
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
    problem = translate(reasonOf(failureOf(reason)) ?? 'Stellar Testnet did not answer. Try again.')
  }
  refund.disabled = false
  if (!refresh(id)) return
  if (transaction) showReceipt(transaction)
  if (problem) message(result, 'warning', t('Not refunded yet'), problem)
  else message(result, 'success', t('Money refunded'), t('{amount} went back to {payer}.', { amount: money(refunded, record.escrow), payer: shortKey(record.escrow.payer) }))
})
