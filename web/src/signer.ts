import type { Details } from './details'
import { get } from './dom'
import { t } from './i18n'
import { domainOf, isSimulated, signsForItself } from './mail'
import { keysIn, signersOf, whoSigned } from './match'
import type { Page } from './page'

const show = (state: string, words: string) => {
  const signer = get('#escrow-signer')
  signer.dataset.state = state
  signer.textContent = words
}

/** In an escrow that was paid, whose mail service signed the approval. */
export async function showWhoSigned({ record }: Page, details: Details, isOpen: () => boolean) {
  const domain = await whoSigned(details, record).catch(() => undefined)
  if (domain && isOpen()) show('success', t('Approved with an email that {domain} signed', { domain }))
}

/**
 * The receiver should not have to trust the payer about the people that the link names.
 * @param isOpen if the person is still on this page
 */
export async function showSigner({ record }: Page, { approver, receiver, code }: Details, isOpen: () => boolean) {
  const domain = domainOf(approver.keys[0] ?? '') ?? t('An unknown sender')
  const tell = (state: string, words: string) => {
    if (isOpen()) show(state, words)
  }
  const signers = signersOf(record)
  try {
    if (receiver && !(await keysIn(receiver, signers.receiver, code)).length) {
      if (receiver.keys.some(isSimulated))
        return tell('', t('This is an example. Its people are simulated and only live in the browser that made it: open the link there.'))
      return tell(
        'warning',
        t('The key of {domain} is not the one of the receiver in this escrow. Before you start, check that the wallet is yours.', {
          domain: receiver.email.split('@').pop()!,
        }),
      )
    }
    if (approver.keys.some(isSimulated)) return tell('', '')
    const [key] = await keysIn(approver, signers.approver, code)
    if (!key) tell('warning', t('{domain} does not publish the key in this escrow. It may be impossible to collect.', { domain }))
    else if (!signsForItself(approver.email, key.name)) tell('warning', t('Signed by {domain}, a different domain', { domain }))
    else tell('success', t('Signature key of {domain} checked', { domain }))
  } catch {
    tell('warning', t('Could not check the key of {domain}', { domain }))
  }
}
