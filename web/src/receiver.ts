import { MAX_ADDRESS } from '../../circuits/lib/email.ts'
import { t } from './i18n'
import { keysOf } from './mail'
import { isAccount, isAddress, walletOf, type Holder } from './stellar'

/** Who gets paid, from what the payer wrote. */
export type Receiver = {
  holder: Holder
  /** Where the money goes today. An email address may not have a wallet yet. */
  wallet?: string
  email?: string
  /** Who says that a name belongs to the wallet. */
  source?: string
}

/** Finds the wallet behind an email address, a name such as ana*lobstr.co or a Stellar address. */
export async function findReceiver(text: string): Promise<Receiver> {
  if (isAddress(text)) return { holder: { tag: 'Wallet', values: [text] }, wallet: text }
  if (text.includes('*')) {
    const source = text.slice(text.lastIndexOf('*') + 1).toLowerCase()
    const wallet = await federated(text, source)
    return { holder: { tag: 'Wallet', values: [wallet] }, wallet, source }
  }
  const email = text.toLowerCase()
  if (!/^[\x21-\x7e]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(email) || email.length > MAX_ADDRESS) {
    throw new Error(t('Write an email address, a Stellar address or a name such as ana*lobstr.co.'))
  }
  const keys = await keysOf(email)
  if (!keys.length) {
    throw new Error(t('Could not find the key that signs the emails of {domain}. Ask this person for a Stellar address.', { domain: email.split('@').pop()! }))
  }
  return { holder: { tag: 'Email', values: [new TextEncoder().encode(email), keys] }, wallet: await walletOf(email, keys), email }
}

/** Stellar's own names (SEP-2): the domain after the * says whose wallet it is. */
async function federated(name: string, domain: string) {
  const unknown = () => new Error(t('{domain} does not know this name.', { domain }))
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw unknown()
  const read = async (url: string) => {
    const response = await fetch(url, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) }).catch(() => undefined)
    if (!response) throw new Error(t('{domain} did not answer. Try again, or ask for a Stellar address.', { domain }))
    if (!response.ok) throw unknown()
    return response
  }
  const toml = await (await read(`https://${domain}/.well-known/stellar.toml`)).text()
  const server = toml.match(/^\s*FEDERATION_SERVER\s*=\s*["'](https:\/\/[^"']+)["']/m)?.[1]
  if (!server) throw unknown()
  const url = new URL(server)
  url.searchParams.set('type', 'name')
  url.searchParams.set('q', name)
  const { account_id, memo } = await (await read(url.href)).json() as { account_id?: string, memo?: string }
  if (!account_id || !isAddress(account_id)) throw unknown()
  // Shared accounts tell their users apart by a memo, and a contract cannot send one.
  if (memo) throw new Error(t('This name needs a memo, and the contract cannot send one. Ask for a Stellar address of their own.'))
  return account_id
}

/** What the payer should know before the deposit. */
export async function noteOf({ wallet, email, source }: Receiver, short: (key: string) => string): Promise<[state: string, text: string]> {
  if (!wallet) return ['', t('{email} has no wallet here yet. You can deposit now: they choose one with an email, and the money waits for them.', { email: email! })]
  // The deposit does not depend on this answer.
  if (!(await isAccount(wallet).catch(() => true))) return ['warning', t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: short(wallet) })]
  if (email) return ['success', t('{email} gets paid in {wallet}, the wallet that its owner chose.', { email, wallet: short(wallet) })]
  return source ? ['success', t('{domain} says that this name is {wallet}.', { domain: source, wallet: short(wallet) })] : ['', '']
}
