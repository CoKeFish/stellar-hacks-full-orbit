import { t } from './i18n'
import { isSimulated, keysOf, MAX_ADDRESS, type Key } from './mail'
import { isAccount, isAddress } from './stellar'

/** An email address and the keys that sign for it today. */
export type Mailbox = { email: string, keys: Key[] }
/** Who gets paid: a wallet, or an email address whose owner names one later. */
export type Receiver = Mailbox | {
  wallet: string
  /** Who says that a name belongs to the wallet. */
  source?: string
}

const hostOf = (email: string) => email.split('@').pop()!
const isEmail = (text: string) => /^[\x21-\x7e]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(text) && text.length <= MAX_ADDRESS

export async function findApprover(text: string): Promise<Mailbox> {
  const email = text.toLowerCase()
  if (!isEmail(email)) throw new Error(t('Write an email address.'))
  const keys = await keysOf(email)
  if (!keys.length) throw new Error(t('Could not find the key that signs the emails of {domain}. Choose an email that you have from this person.', { domain: hostOf(email) }))
  return { email, keys }
}

/** Reads an email address, a name such as ana*lobstr.co or a Stellar address. */
export async function findReceiver(text: string): Promise<Receiver> {
  if (isAddress(text)) return { wallet: text }
  if (text.includes('*')) {
    const source = text.slice(text.lastIndexOf('*') + 1).toLowerCase()
    return { wallet: await federated(text, source), source }
  }
  const email = text.toLowerCase()
  if (!isEmail(email)) throw new Error(t('Write an email address, a Stellar address or a name such as ana*lobstr.co.'))
  const keys = await keysOf(email)
  if (!keys.length) throw new Error(t('Could not find the key that signs the emails of {domain}. Ask this person for a Stellar address.', { domain: hostOf(email) }))
  return { email, keys }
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

type Note = [state: string, text: string]
/** What the payer should know before the deposit. */
export const approverNote = ({ email, keys }: Mailbox): Note => isSimulated(keys[0].name) ? ['', t('Simulated sender')]
  : ['success', t('Signature key of {domain} found', { domain: hostOf(email) })]

export async function receiverNote(receiver: Receiver, short: (key: string) => string): Promise<Note> {
  if ('email' in receiver) return ['', t('{email} chooses a wallet from your link. You can deposit now: the money waits for them.', { email: receiver.email })]
  const { wallet, source } = receiver
  // The deposit does not depend on this answer.
  if (!(await isAccount(wallet).catch(() => true))) return ['warning', t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: short(wallet) })]
  return source ? ['success', t('{domain} says that this name is {wallet}.', { domain: source, wallet: short(wallet) })] : ['', '']
}
