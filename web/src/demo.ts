import { get } from './dom'

// The bar of the demo. The pages of the service do not know that it exists:
// they only say which email one of the simulated people could send now.
const button = get<HTMLButtonElement>('#simulate')
const download = get<HTMLAnchorElement>('#simulated-download')
type Offer = { label: string, write: () => Promise<Uint8Array>, use: (email: Uint8Array) => void }
let current: Offer | undefined

/** Offers the next simulated email, or none. */
export function offer(next?: Offer) {
  current = next
  button.hidden = download.hidden = !next
  button.textContent = next?.label ?? ''
}
button.addEventListener('click', async () => {
  const { write, use } = current!
  button.disabled = true
  try {
    use(await write())
  } finally {
    button.disabled = false
  }
})
download.addEventListener('click', async event => {
  if (download.href.startsWith('blob:')) return
  event.preventDefault()
  download.href = URL.createObjectURL(new Blob([(await current!.write()) as BlobPart], { type: 'message/rfc822' }))
  download.download = 'simulated.eml'
  download.click()
  download.href = '#'
})
