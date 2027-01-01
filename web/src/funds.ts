import { get, myWallet, shortKey } from './dom'
import { chosen, currency, deposit, form, LAST, priced, receiver, result, token, total } from './form'
import { t, translate } from './i18n'
import { canSendLinks } from './mailbox'
import { addTestMoney, balanceOf, type Currency } from './money'
import { hasPasskeys } from './passkey'

// Where the money of a deposit comes from, and what the button of the last question does.

export const walletStatus = get('#wallets-status')
/** How the button of the last question pays: the first time it also creates the wallet. */
export const way = () => (form.demo ? 'test' : myWallet() ? 'passkey' : hasPasskeys() ? 'create' : 'varial')
export function showAction() {
  if (deposit.disabled) return // it says what it is doing
  const paying = form.stage === LAST
  get('#deposit span').textContent = !paying
    ? t('Continue')
    : way() === 'varial'
      ? t('Pay with Varial')
      : total()
        ? t('Deposit {amount}', { amount: priced(total()) })
        : t('Deposit')
  get('#find-passkey').hidden = !paying || way() !== 'create'
  get('#use-varial').hidden = !paying || way() === 'test' || way() === 'varial'
}

let links: Promise<boolean> | undefined
/** The payer knows before paying that the others will get an email. */
async function tellAboutLinks() {
  const note = get('#links-note')
  note.textContent = ''
  const to = receiver.found()
  const others = form.many || (to && 'email' in to) || chosen('other').checked
  if (!form.demo && others && (await (links ??= canSendLinks())) && form.stage === LAST)
    note.textContent = t('Postpaid will send each person their link by email.')
}

/** Says where the money comes from. */
export async function describeWallet() {
  offerMoney()
  if (form.stage !== LAST) return
  tellAboutLinks()
  const address = myWallet()
  walletStatus.textContent = {
    test: () => t('The demo pays with test money.'),
    passkey: () => t('From your wallet {wallet}.', { wallet: shortKey(address!) }),
    create: () => t('You pay with your fingerprint or face. Nothing to install.'),
    varial: () => t('This browser cannot use fingerprints or faces.'),
  }[way()]()
  if (way() !== 'passkey') return
  const paying = token()
  const balance = await balanceOf(address!, paying).catch(() => undefined)
  if (balance === undefined || paying !== token() || form.stage !== LAST) return
  walletStatus.textContent = t('From your wallet {wallet}, which has {amount}.', { wallet: shortKey(address!), amount: priced(balance) })
  offerMoney(balance < total() ? () => addTestMoney(address!, currency.value as Currency, total()) : undefined)
}

/** Gets test money for the wallet that did not have enough. */
let topUp: (() => Promise<unknown>) | undefined
export function offerMoney(way?: typeof topUp) {
  topUp = way
  get('#top-up').hidden = !way
}
get('#top-up').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  result.hidden = true
  walletStatus.textContent = t('Getting test money…')
  try {
    await topUp!()
    offerMoney()
    walletStatus.textContent = t('The test money arrived.')
    if (way() === 'passkey') await describeWallet()
  } catch (reason) {
    walletStatus.textContent =
      reason instanceof Error && reason.message.startsWith('There was no test')
        ? translate(reason.message)
        : t('There was no test {currency} to get now. Try again, or use another currency.', { currency: currency.value })
  }
  button.disabled = false
})
