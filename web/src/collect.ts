import { showCompose } from './compose'
import { ask, currentPage, result, update } from './current'
import { showDeliver } from './deliver'
import { offer } from './demo'
import { pack } from './details'
import { approvalLink, copyButton, get, message, shortKey, showAddress, walk } from './dom'
import { showFileHelp } from './files'
import { t, translate } from './i18n'
import { SIMULATED, simulateEmail, WALLET_SUBJECT } from './mail'
import { approvalDraft, MAILBOX } from './mailbox'
import { currencyOf, obstacle, receiverWallet } from './money'
import { urlOf, type Page } from './page'
import { milestonesOf } from './record'
import { isAddress } from './stellar'
import { take } from './take'
import { getWallet } from './wallet'

// What the receiver does in the page of an escrow: choose a wallet, confirm it
// with an email, deliver the job and wait for the approval.
const wallet = get<HTMLInputElement>('#wallet')

/** The steps of the receiver. Whoever was named by a Stellar address only has the last one. */
export function showCollect(page: Page) {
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
  showCompose(
    get<HTMLAnchorElement>('#ask-approval'),
    { ...approvalDraft(details!, urlOf(approvalLink(id, pack(details!)))), to: approver.email },
    receiver?.email,
  )
  if (receiver) showAddress(get('#write-from'), receiver.email)
  get('#wallet-subject').textContent = walletSubject()
  showCompose(
    get<HTMLAnchorElement>('#write'),
    {
      to: MAILBOX,
      subject: walletSubject(),
      body: t('With this email I choose the wallet where I get my money. It does not send money to anyone.'),
    },
    receiver?.email,
  )

  if (showDeliver({ ...page, simulated: plays.receiver }, page.handed.length, () => ask(page))) {
    message(result, 'success', t('Delivered'), t('{person} can already see it, and has to approve it.', { person: approver.email }))
  }

  const next = milestonesOf(page).find(({ state }) => state === 'open')
  const [ana, dana] = [SIMULATED.receiver, SIMULATED.approver].map(person => person.split(' ')[0])
  if (receiver && !confirmed)
    offer(plays.receiver ? { label: t('Simulate the email of {name}', { name: ana }), write: writeChoice, use: take } : undefined)
  else
    offer(
      plays.approver && next
        ? {
            label: t('Simulate the approval of {name}', { name: dana }),
            use: take,
            write: () => simulateEmail(next.signed ?? '', record.created_at),
          }
        : undefined,
    )
}

// The receiver, first step: a wallet.
export function showByWallet(open: boolean) {
  get('#by-wallet').hidden = !open
  get('#wallet-ways').hidden = get('#wallet-hint').hidden = open
  get('#wallet-error').textContent = ''
}
get('#write-address').addEventListener('click', () => {
  showByWallet(true)
  wallet.focus()
})
async function useWallet() {
  const [page, address] = [currentPage()!, wallet.value.trim()]
  const problem = isAddress(address)
    ? await obstacle(address, page.record.escrow.token).catch((reason: Error) => reason.message)
    : 'Write a Stellar address. It starts with G or C.'
  if (currentPage() !== page || wallet.value.trim() !== address) return
  if (!problem) return update({ chosen: address })
  get('#wallet-error').textContent = translate(problem)
  wallet.focus()
}
get('#use-wallet').addEventListener('click', useWallet)
wallet.addEventListener('keydown', event => {
  if (event.key === 'Enter') useWallet()
})
wallet.addEventListener('input', () => {
  get('#wallet-error').textContent = ''
})
for (const way of ['create', 'find'] as const) {
  get(`#${way}-my-wallet`).addEventListener('click', async ({ currentTarget }) => {
    const page = currentPage()
    const address = await getWallet(currentTarget as HTMLButtonElement, get('#my-wallet-status'), way)
    if (address && currentPage() === page) update({ chosen: address })
  })
}
get('#other-wallet').addEventListener('click', () => {
  showByWallet(false)
  update({ chosen: undefined, wrote: false, changing: !!currentPage()!.record.wallet })
})

// Second step: the email that names it.
const walletSubject = () => WALLET_SUBJECT + (currentPage()?.chosen ?? '____')
get('#write').addEventListener('click', async event => {
  if (!currentPage()!.plays.receiver) return void setTimeout(() => update({ wrote: true })) // after the browser follows the link
  // Nobody can send the email of a simulated person.
  event.preventDefault()
  const email = await writeChoice().catch(() => undefined) // it already said why
  if (email) take(email)
})
copyButton(get<HTMLButtonElement>('#copy-subject'), walletSubject)

/** The email of the simulated receiver. They have their own wallet, unless another was chosen. */
async function writeChoice() {
  const page = currentPage()!
  try {
    page.chosen ??= (await receiverWallet(currencyOf(page.record.escrow.token) ?? 'XLM', page.details!.receiver!.email)).address
  } catch (reason) {
    message(result, 'warning', t('Not done yet'), t('Stellar Testnet did not answer. Try again.'))
    throw reason
  }
  return simulateEmail(WALLET_SUBJECT + page.chosen, 0n, page.details!.receiver!.email)
}
