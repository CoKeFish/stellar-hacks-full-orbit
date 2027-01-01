import { showCompose } from './compose'
import { deliverySubject } from './delivery'
import { pack } from './details'
import { get, showAddress } from './dom'
import { t, translate } from './i18n'
import { simulateEmail } from './mail'
import { handIn, MAILBOX } from './mailbox'
import { milestonesOf, type Found } from './record'

// How the receiver says that a job is done: with a normal email, where they say
// what they did and attach their files. The page only tells them where to send
// it. In the demo, a window takes the place of the mail app.

const [write, waiting, app] = [get<HTMLAnchorElement>('#write-delivery'), get('#delivery-wait'), get<HTMLFormElement>('#mail-app')]
const [note, picker, problem] = [get<HTMLTextAreaElement>('#mail-text'), get<HTMLInputElement>('#mail-files'), get('#mail-error')]

type Page = Found & {
  /** Nobody else could send the emails of this person. */
  simulated: boolean
}
let page: Page | undefined
let subject = ''
type File = { name: string; bytes: Uint8Array }
let files: File[] = []
/** How many deliveries there were when an email was opened. */
let before: number | undefined
const MOST = 3e6

function showFiles() {
  get('#mail-names').replaceChildren(
    ...files.map((file, index) => {
      const item = document.createElement('li')
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'text-link', textContent: t('Remove') })
      remove.addEventListener('click', () => {
        files.splice(index, 1)
        showFiles()
      })
      item.append(`${file.name} `, remove)
      return item
    }),
  )
}
get('#mail-attach').addEventListener('click', () => picker.click())
picker.addEventListener('change', async () => {
  const added = await Promise.all(
    [...(picker.files ?? [])].map(async file => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })),
  )
  picker.value = ''
  const all = [...files, ...added]
  const fits = all.reduce((size, { bytes }) => size + bytes.length, 0) <= MOST
  problem.textContent = fits ? '' : t('In the demo, the files can take 3 MB.')
  if (fits) files = all
  showFiles()
})

/** The demo starts with an email that is already written. */
function openApp(shown: boolean) {
  app.hidden = !shown
  get('#to-deliver').hidden = shown
  if (!shown) return
  get('#mail-subject').textContent = subject
  note.value = `${t('Hi! The website is online, with the menu and the map.')}\nhttps://studio.example/bakery`
  files = [{ name: 'menu.txt', bytes: new TextEncoder().encode('Sourdough 5\nCroissant 3\nCoffee 2\n') }]
  problem.textContent = ''
  showFiles()
  note.focus()
}
write.addEventListener('click', event => {
  if (page!.simulated) {
    event.preventDefault()
    openApp(true)
    return
  }
  before = arrived
  waiting.hidden = false
})
get('#mail-close').addEventListener('click', () => openApp(false))

/** After the email of a simulated person, the page tells what happened. */
let tell: (reason?: unknown) => void = () => {}
app.addEventListener('submit', async event => {
  event.preventDefault()
  const { id, details } = page!
  const send = get<HTMLButtonElement>('#mail-send')
  problem.textContent = ''
  send.disabled = true
  try {
    const email = await simulateEmail(subject, 0n, details!.receiver!.email, { text: note.value, files })
    before = arrived
    if (!(await handIn(id, pack(details!), email, true))) throw new Error('Postpaid does not answer now. Try again in a few minutes.')
    openApp(false)
    waiting.hidden = false
    tell()
  } catch (reason) {
    before = undefined
    problem.textContent = reason instanceof Error ? translate(reason.message) : t('Stellar Testnet did not answer. Try again.')
  }
  send.disabled = false
})

let arrived = 0
/**
 * Shows it to the receiver of an escrow while there is something to deliver.
 * @param count how many deliveries already arrived
 * @returns true if the email that was opened here just arrived
 */
export function showDeliver(current: Page, count: number, onDone: () => void) {
  const another = page?.id !== current.id
  page = current
  tell = onDone
  arrived = count
  const { details } = current
  const open = milestonesOf(current).filter(({ state }) => state === 'open')
  get('#delivery').hidden = !details?.receiver || !MAILBOX || !open.length
  if (another) {
    before = undefined
    waiting.hidden = true
    openApp(false)
  }
  if (!details?.receiver || !open.length) return false
  subject = deliverySubject(
    t('Delivered'),
    details.name,
    details.subjects.length > 1 ? t('milestone {number}', { number: String(open[0].index + 1) }) : '',
  )
  showCompose(write, { to: MAILBOX, subject }, details.receiver.email)
  write.className = count ? 'secondary' : 'primary'
  get('#how-to-deliver').textContent = count
    ? t('Is something missing? Send another email.')
    : t('When you finish, send a normal email: say what you did and attach your files.')
  showAddress(get('#deliver-from'), details.receiver.email)
  showAddress(get('#deliver-to'), MAILBOX ?? '')
  if (before === undefined || count <= before) return false
  before = undefined
  waiting.hidden = true
  return true
}
