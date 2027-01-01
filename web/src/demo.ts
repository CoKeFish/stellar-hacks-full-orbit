import { get } from './dom'
import { t } from './i18n'

// The bar of the demo. The pages of the service do not know that it exists:
// they only say which email one of the simulated people could send now.
const button = get<HTMLButtonElement>('#simulate')
const download = get<HTMLAnchorElement>('#simulated-download')
type Offer = { label: string; write: () => Promise<Uint8Array>; use: (email: Uint8Array) => void }
let current: Offer | undefined
/** It takes some seconds: a simulated person may need a wallet first. */
let writing = false
let failed = false

/** Offers the next simulated email, or none. */
export function offer(next?: Offer) {
  if (next?.label !== current?.label) failed = false
  current = next
  show()
}
function show() {
  button.hidden = download.hidden = !current
  button.disabled = writing
  button.textContent = writing ? t('Writing the email…') : failed ? t('Stellar Testnet did not answer. Try again.') : (current?.label ?? '')
}
button.addEventListener('click', async () => {
  const { write, use } = current!
  writing = true
  show()
  const email = await write().catch(() => undefined)
  writing = false
  failed = !email
  show()
  if (email) use(email)
})
download.addEventListener('click', async event => {
  if (download.href.startsWith('blob:')) return
  event.preventDefault()
  download.href = URL.createObjectURL(new Blob([(await current!.write()) as BlobPart], { type: 'message/rfc822' }))
  download.download = 'simulated.eml'
  download.click()
  download.href = '#'
})
