import { copyButton, formatAmount, get, message, myWallet, parseAmount, shortKey } from './dom'
import { t } from './i18n'
import { addTestMoney, createWallet, findWallet, hasPasskeys, passkeyWallet } from './passkey'
import { balanceOf, isAccount, isAddress, sendXlm } from './stellar'

// The wallet that a fingerprint or a face opens: getting one, and its page.

/**
 * Runs one of the ways to get a wallet and says how it goes.
 * @returns its address, or undefined if the person did not finish
 */
export async function getWallet(button: HTMLButtonElement, status: HTMLElement, way: 'create' | 'find', withMoney = false) {
  if (!hasPasskeys()) return void (status.textContent = t('This browser cannot use fingerprints or faces. Choose another option.'))
  button.disabled = true
  status.textContent = way === 'create' ? t('Creating your wallet. Follow your device and wait a few seconds…') : t('Follow your device…')
  try {
    const address = await (way === 'create' ? createWallet(t('My wallet')) : findWallet())
    if (withMoney) await addTestMoney(address)
    status.textContent = ''
    return address
  } catch {
    status.textContent = way === 'create' ? t('The wallet was not created. Try again, or choose another option.')
      : t('No wallet was opened. Try again, or create one.')
  } finally {
    button.disabled = false
  }
}

const balance = get('#balance')
const status = get('#wallet-status')
const result = get('#wallet-result')
const form = get<HTMLFormElement>('#send')
const to = get<HTMLInputElement>('#send-to')
const amount = get<HTMLInputElement>('#send-amount')
const receipt = get<HTMLAnchorElement>('#send-receipt')

export async function openWallet(): Promise<[title: string, intro: string]> {
  const address = myWallet()
  get('#no-wallet').hidden = get('#new-wallet').hidden = !!address
  get('#has-wallet').hidden = form.hidden = !address
  status.textContent = ''
  result.hidden = receipt.hidden = true
  if (address) {
    get('#wallet-address').textContent = shortKey(address)
    balance.textContent = `${formatAmount(await balanceOf(address))} XLM`
  }
  return [t('My wallet'), t('Only your fingerprint, your face or the PIN of your device opens it.')]
}

for (const way of ['create', 'find'] as const) {
  get(`#${way}-wallet`).addEventListener('click', async ({ currentTarget }) => {
    if (await getWallet(currentTarget as HTMLButtonElement, status, way)) await openWallet()
  })
}
copyButton(get<HTMLButtonElement>('#copy-address'), () => myWallet()!)

get('#add-money').addEventListener('click', async ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement
  button.disabled = true
  status.textContent = t('Adding test XLM…')
  try {
    await addTestMoney(myWallet()!)
    await openWallet()
  } catch {
    status.textContent = t('Stellar Testnet did not answer. Try again.')
  }
  button.disabled = false
})

form.addEventListener('submit', async event => {
  event.preventDefault()
  const [address, units] = [to.value.trim(), parseAmount(amount.value)]
  const problem = !isAddress(address) ? t('Write a Stellar address. It starts with G or C.')
    : !units ? t('Write an amount above zero, such as 12.5.') : ''
  get('#send-error').textContent = problem
  if (problem) return (isAddress(address) ? amount : to).focus()
  const button = form.querySelector('button')!
  button.disabled = true
  result.hidden = receipt.hidden = true
  try {
    if (!(await isAccount(address))) throw new Error('account')
    const hash = await sendXlm(await passkeyWallet(), address, units)
    form.reset()
    await openWallet()
    message(result, 'success', t('{amount} sent', { amount: `${formatAmount(units)} XLM` }), t('It is now in {wallet}.', { wallet: shortKey(address) }))
    receipt.href = `https://stellar.expert/explorer/testnet/tx/${hash}`
    receipt.hidden = false
  } catch (reason) {
    message(result, 'warning', t('Nothing was sent'), /account$/.test(String(reason)) ? t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: shortKey(address) })
      : /balance|#10\)/i.test(String(reason)) ? t('The wallet does not have enough XLM. Lower the amount and try again.')
        : t('The payment was canceled or Stellar did not answer. Try again.'))
  }
  button.disabled = false
})
