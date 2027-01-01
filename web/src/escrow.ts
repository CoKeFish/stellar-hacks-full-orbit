import { showCollect, showByWallet } from './collect'
import { ask, currentPage, hear, hearAll, onChange, openPage, refresh, result, settle, showReceipt } from './current'
import { explorer } from './claims'
import { offer } from './demo'
import { pack, type Details, type Person } from './details'
import { formatDate, get, message, myWallet, remembered, rememberTold, shortKey } from './dom'
import { t, translate } from './i18n'
import { showLedger, showPerson, showWallet } from './ledger'
import { canSimulate, isSimulated } from './mail'
import { bookOf, canSendLinks, follow, progressOf, sendLinks, whenPaid } from './mailbox'
import { keysIn, reasonOf, signersOf } from './match'
import { currencyOf, obstacle } from './money'
import { beingProved, receiptsOf, type Page } from './page'
import { showShare } from './payer'
import { step, working } from './proving'
import { collectable, findEscrow, milestonesOf, money, type Found, type State } from './record'
import { showSigner, showWhoSigned } from './signer'
import { failureOf, feeAccount, getEscrow, refundMilestone, Status } from './stellar'
import { eventsOf, lastFor, newsBox, showDelivery, showHistory } from './story'
import { steps } from './take'
import { isWork } from './trustless'

// The pages of the payer and of the receiver of an escrow. Each one is a list
// of steps where only the current one is open.
const refund = get<HTMLButtonElement>('#refund')

/** What was delivered and waits for an answer, what already happened, and the news for the payer. */
function showStory(page: Page) {
  const { id, record, details, handed, heard, paying, demo, posts } = page
  const milestones = milestonesOf(page)
  const waiting = details ? milestones.filter(({ state }) => collectable(state)).flatMap(({ index }) => lastFor(handed, index) ?? []) : []
  get('#escrow-handed').replaceChildren(...waiting.map(delivery => showDelivery(delivery, details!)))
  const receipts = remembered().find(entry => entry.id === id)?.receipts ?? {}
  const events = eventsOf({
    record,
    handed,
    letters: heard?.people[0].letters,
    approver: heard?.approver,
    transactionOf: about => page.progress?.[about]?.transaction ?? (typeof about === 'number' ? receiptsOf(page)[about] : receipts[about]),
  })
  get('#escrow-past').hidden = !details
  showHistory(get('#escrow-past .history'), events)
  // Before it answers, the mailbox may not know this escrow, and it would refuse the email.
  news.show(
    paying && details && posts && heard && !demo && milestones.some(({ state }) => state !== 'paid' && state !== 'refunded')
      ? { book: bookOf(id, pack(details)), name: details.name, on: heard.news, from: page.self ? details.approver.email : undefined }
      : undefined,
  )
}
const news = newsBox(get('#escrow-news'))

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
  get('#worth-of').textContent = parts.length > 1 ? parts.join(', ') : paid ? t('Paid') : refunded ? t('Refunded') : t('In escrow')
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
  get('#parts').hidden = busy || (single && !!details)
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
  showReceipt(waiting || expired ? undefined : (Object.values(receiptsOf(page)).at(-1) ?? ''))

  return [
    details?.name || t('Escrow'),
    !details && waiting
      ? t('This is what everyone can see on Stellar. To get the money, ask the payer for the whole link.')
      : waiting && paying
        ? page.self
          ? t('You pay and approve. The money waits until you send an email.')
          : t('You pay. The money waits until the approver sends an email.')
        : waiting
          ? t('You receive this money. Follow the steps to get it.')
          : expired
            ? t('The time to use the email has passed. What is left can be refunded to the payer.')
            : refunded
              ? t('This escrow has ended.')
              : t('Everything was paid.'),
  ]
}

onChange(page => show(page)[1])

/** Returns the heading of the page, or undefined if there is no such escrow. */
export async function openEscrow(
  id: string,
  packed?: string,
  paying = false,
): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  if (isWork(id)) return undefined // its receiver goes to Trustless Work
  const found = await findEscrow(id, packed)
  if (!found) return undefined
  const { record, details } = found
  const signers = signersOf(record)
  const canPlay = async (person: Person | undefined, signers: bigint[]) =>
    !!person && canSimulate(person.keys) && (await keysIn(person, signers, details!.code)).length > 0
  const entry = remembered().find(entry => entry.id === id)
  const demo = !!details?.approver.keys.some(isSimulated)
  const page: Page = {
    ...found,
    paying,
    demo,
    blocked: await obstacleOf(record),
    self: !!entry?.self,
    handed: [],
    // In the browser of the payer, the wallet is the payer's.
    chosen: entry?.mine || remembered().some(other => other.group && other.mine && id.startsWith(other.id)) ? undefined : myWallet(),
    plays: { approver: await canPlay(details?.approver, signers.approver), receiver: await canPlay(details?.receiver, signers.receiver) },
  }
  openPage(page)
  result.hidden = true
  showByWallet(false)
  if (paying && details && entry?.mine && !demo && !entry.told) tellPeople(page, details)
  const heading = show(page)
  get('#escrow-signer').textContent = ''
  if (details && milestonesOf(page).some(({ state }) => collectable(state))) {
    showSigner(page, details, () => currentPage()?.id === id)
    follow(id, pack(details), heard => hearAll(page, heard))
    if (paying && !demo)
      canSendLinks().then(posts => {
        page.posts = posts
        refresh(id)
      })
  } else if (details) {
    ask(page) // it has the receipts
    showWhoSigned(page, details, () => currentPage()?.id === id)
  } else progressOf(id).then(progress => progress && hear(page, progress))
  return [...heading, demo]
}

const obstacleOf = async ({ wallet, escrow }: Found['record']) =>
  wallet ? obstacle(wallet, escrow.token).catch(() => undefined) : undefined

/** The mailbox writes to the other people. If it cannot, the payer sees an email to send. */
async function tellPeople(page: Page, details: Details) {
  page.telling = true
  if (await sendLinks(page.id, pack(details), page.self ? 'receiver' : undefined)) rememberTold(page.id, 'postpaid')
  page.telling = false
  refresh(page.id)
}

/** Reads the escrow again, for someone who comes back to its page. */
export async function renew() {
  const page = currentPage()
  if (!page || working()) return
  const record = await getEscrow(page.id).catch(() => undefined)
  const blocked = record && (await obstacleOf(record))
  if (!record || working() || currentPage() !== page) return
  Object.assign(page, { record, blocked })
  refresh(page.id)
}

refund.addEventListener('click', async () => {
  const page = currentPage()!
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
      settle(page, index, Status.Refunded, transaction)
      refunded += amount
    }
  } catch (reason) {
    problem = translate(reasonOf(failureOf(reason)) ?? 'Stellar Testnet did not answer. Try again.')
  }
  refund.disabled = false
  if (!refresh(id)) return
  if (transaction) showReceipt(transaction)
  if (problem) message(result, 'warning', t('Not refunded yet'), problem)
  else
    message(
      result,
      'success',
      t('Money refunded'),
      t('{amount} went back to {payer}.', { amount: money(refunded, record.escrow), payer: shortKey(record.escrow.payer) }),
    )
})
