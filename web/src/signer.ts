import type { Details } from './details'
import { get } from './dom'
import { t } from './i18n'
import { domainOf, isSimulated, signsForItself } from './mail'
import { keysIn, signersOf } from './match'
import type { Page } from './page'

/**
 * The receiver should not have to trust the payer about the people that the link names.
 * @param isOpen if the person is still on this page
 */
export async function showSigner({ record }: Page, { approver, receiver, code }: Details, isOpen: () => boolean) {
  const signer = get('#escrow-signer')
  const domain = domainOf(approver.keys[0] ?? '') ?? t('An unknown sender')
  const show = (state: string, words: string) => {
    if (!isOpen()) return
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
