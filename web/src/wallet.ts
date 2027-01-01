import { signedIn } from './account'
import { amountProblem, copyButton, formatAmount, get, message, myWallet, parseAmount, shortKey } from './dom'
import { t, translate } from './i18n'
import { addTestMoney, balanceOf, CURRENCIES, obstacle, sendMoney, TOKENS, type Currency } from './money'
import { createWallet, findWallet, hasPasskeys, passkeyWallet, signOut } from './passkey'
import { isAddress } from './stellar'

// The wallet that a fingerprint or a face opens: getting one, and its page.

/**
 * Runs one of the ways to get a wallet and says how it goes.
 * @param money the test money that it starts with, and what it is going to pay
 * @returns its address, or undefined if the person did not finish
 */
export async function getWallet(button: HTMLButtonElement, status: HTMLElement, way: 'create' | 'find', money?: [Currency, bigint]) {
  if (!hasPasskeys()) return void (status.textContent = t('This browser cannot use fingerprints or faces.'))
  button.disabled = true
  status.textContent = way === 'create' ? t('Creating your wallet. Follow your device and wait a few seconds…') : t('Follow your device…')
  try {
    const address = await (way === 'create' ? createWallet(t('My wallet')) : findWallet())
    if (money) await addTestMoney(address, ...money).catch(() => {}) // the wallet is ready, and its page offers it again
    status.textContent = ''
    return address
  } catch (reason) {
    // A computer has its own reader. A phone keeps passkeys only in a service that the person turned on.
    const phone = matchMedia('(pointer: coarse)').matches && !/HostError|HTTP|fetch/i.test(String(reason))
    status.textContent =
      way === 'create'
        ? phone
          ? t(
              'The wallet was not created. On a phone, turn on a passkey service, such as iCloud Keychain or Google Password Manager, and try again.',
            )
          : t('The wallet was not created. Try again, or choose another option.')
        : t('No wallet was opened. Try again, or create one.')
  } finally {
    button.disabled = false
  }
}

const status = get('#wallet-status')
const result = get('#wallet-result')
const form = get<HTMLFormElement>('#send')
const to = get<HTMLInputElement>('#send-to')
const amount = get<HTMLInputElement>('#send-amount')
const currency = get<HTMLSelectElement>('#send-currency')
const receipt = get<HTMLAnchorElement>('#send-receipt')

/** Stellar can miss an answer, so this asks again. It never fails: whoever just sent money has to read that it left. */
async function showBalance(address: string, name: Currency, tries = 3): Promise<void> {
  const balance = get(`#balance-${name}`)
  try {
    balance.textContent = `${formatAmount(await balanceOf(address, TOKENS[name]))} ${name}`
  } catch {
    if (tries > 1) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      return showBalance(address, name, tries - 1)
    }
    balance.textContent = `— ${name}`
    status.textContent = `${t('No answer from Stellar')}. ${t('Check your connection and reload the page.')}`
  }
}

export async function openWallet(): Promise<[title: string, intro: string]> {
  const address = myWallet()
  get('#my-wallet').classList.toggle('single', !address)
  get('#new-wallet').hidden = !!address
  get('#has-wallet').hidden = form.hidden = !address
  status.textContent = ''
  result.hidden = receipt.hidden = true
  if (address) {
    get('#wallet-address').textContent = shortKey(address)
    await Promise.all(CURRENCIES.map(name => showBalance(address, name)))
  }
  if (!address) return [t('Sign in'), t('It is optional. Your wallet, your escrows and your people, on all your devices.')]
  get('#account-note').textContent = signedIn()
    ? t('Your escrows are saved, encrypted. On another device, sign in with the same passkey.')
    : t('Your escrows are only in this browser.')
  get('#sign-out').hidden = !signedIn()
  return [t('My wallet'), t('Only your fingerprint or face opens it.')]
}

for (const way of ['create', 'find'] as const) {
  get(`#${way}-wallet`).addEventListener('click', async ({ currentTarget }) => {
    if (!(await getWallet(currentTarget as HTMLButtonElement, status, way))) return
    const [title, intro] = await openWallet()
    get('#title').textContent = title
    get('#intro').textContent = intro
  })
}
copyButton(get<HTMLButtonElement>('#copy-address'), () => myWallet()!)
get('#sign-out').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  if (await signOut()) location.hash = '#/'
  else status.textContent = t('Your escrows could not be saved now, so you are still signed in. Try again.')
  button.disabled = false
})

get('#add-money').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  status.textContent = t('Getting test money…')
  try {
    for (const name of CURRENCIES) await addTestMoney(myWallet()!, name)
    await openWallet()
  } catch (reason) {
    await openWallet().catch(() => {})
    status.textContent =
      reason instanceof Error && reason.message.startsWith('There was no test')
        ? translate(reason.message)
        : t('Stellar Testnet did not answer. Try again.')
  }
  button.disabled = false
})

form.addEventListener('input', () => {
  get('#send-error').textContent = ''
})
form.addEventListener('submit', async event => {
  event.preventDefault()
  const [address, units] = [to.value.trim(), parseAmount(amount.value)]
  const problem = !isAddress(address) ? t('Write a Stellar address. It starts with G or C.') : amountProblem(amount.value)
  get('#send-error').textContent = problem
  if (problem) return (isAddress(address) ? amount : to).focus()
  const button = form.querySelector('button')!
  button.disabled = true
  result.hidden = receipt.hidden = true
  const name = currency.value as Currency
  let blocked: string | undefined
  try {
    blocked = await obstacle(address, TOKENS[name])
    if (blocked) throw new Error(blocked)
    const hash = await sendMoney(await passkeyWallet(), address, units, TOKENS[name])
    form.reset()
    currency.value = name
    await openWallet()
    message(
      result,
      'success',
      t('{amount} sent', { amount: `${formatAmount(units)} ${name}` }),
      t('It is now in {wallet}.', { wallet: shortKey(address) }),
    )
    receipt.href = `https://stellar.expert/explorer/testnet/tx/${hash}`
    receipt.hidden = false
  } catch (reason) {
    message(
      result,
      'warning',
      t('Nothing was sent'),
      blocked
        ? translate(blocked)
        : /balance|#10\)/i.test(String(reason))
          ? t('The wallet does not have enough {currency}. Lower the amount and try again.', { currency: name })
          : t('The payment was canceled or Stellar did not answer. Try again.'),
    )
  }
  button.disabled = false
})
