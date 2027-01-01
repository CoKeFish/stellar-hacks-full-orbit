import { emailDrop, get, showAddress } from './dom'
import { answered, approver, form } from './form'
import { t, translate } from './i18n'
import { domainOf, isSimulated, readEmail, signsForItself, type SignedEmail } from './mail'
import { showSubjects, suggest, unsuggest } from './milestones'

// A past email of whoever approves, for the mail services whose keys cannot be
// found from an address. It says who they are, and which subject to wait for.

export function showSigner() {
  const { sample } = form
  if (!sample) return
  const signer = get('#sample-signer')
  const domain = domainOf(sample.keyName) ?? ''
  const own = signsForItself(sample.sender, sample.keyName)
  signer.dataset.state = isSimulated(sample.keyName) ? '' : own ? 'success' : 'warning'
  signer.textContent = isSimulated(sample.keyName)
    ? t('Simulated sender')
    : own
      ? t('Signature of {domain} checked', { domain })
      : t('Signed by {domain}, a different domain. Only continue if you trust it to check who sends.', { domain })
}

/** Uses an email, or goes back to the address. */
export function useSample(next?: SignedEmail) {
  form.sample = next
  get('#by-address').hidden = !!next
  get('#by-sample').hidden = !next
  approver.error.textContent = ''
  unsuggest(!!next)
  if (next) {
    showSubjects(true)
    showAddress(get('#sample-sender'), next.sender)
    showSigner()
    suggest(next.subject)
  }
  answered()
}

async function open(raw: Uint8Array) {
  try {
    useSample(await readEmail(raw))
  } catch (reason) {
    approver.error.textContent = translate(reason instanceof Error ? reason.message : String(reason))
  }
}
emailDrop([get('#sample')], get<HTMLInputElement>('#sample-file'), open)
get('#other-approver').addEventListener('click', () => {
  useSample()
  approver.input.focus()
})
