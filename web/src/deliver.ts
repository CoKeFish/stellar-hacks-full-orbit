import { showCompose } from './compose'
import { fingerprintOf, hashFile, isLink, MOST, readContent, shortOf, subjectWith, type Content, type File } from './delivery'
import { pack } from './details'
import { get } from './dom'
import { t, translate } from './i18n'
import { simulateEmail } from './mail'
import { handIn, keepDraft, MAILBOX } from './mailbox'
import { milestonesOf, type Found } from './record'

// How the receiver says that a job is done: what they did, where it is and, if
// they want, its files. The page keeps it in the mailbox, and an email that is
// already written signs it.

const form = get<HTMLFormElement>('#deliver')
const [start, note, link, which, write] = [get('#start-delivery'), get<HTMLTextAreaElement>('#delivery-note'), get<HTMLInputElement>('#delivery-link'), get<HTMLSelectElement>('#delivery-milestone'), get<HTMLAnchorElement>('#write-delivery')]
const [picker, problem, waiting] = [get<HTMLInputElement>('#delivery-files'), get('#delivery-error'), get('#delivery-wait')]
note.maxLength = MOST.note
link.maxLength = MOST.link

type Page = Found & {
  /** Nobody else could send the emails of this person. */
  simulated: boolean
}
let page: Page | undefined
let files: File[] = []
/** What the email would sign now. */
let ready: { content: Content, token: string } | undefined
/** What an email that was opened signs, until it arrives. */
let sent: string | undefined

const problemOf = (address: string) => address && !isLink(address) ? t('The link has to start with https://') : t('Write what you delivered, or add a link or a file.')
async function prepare() {
  const { id, details } = page!
  const address = link.value.trim()
  const content = readContent({ milestone: Number(which.value), note: note.value.trim(), link: address, files })
  ready = undefined
  problem.textContent = ''
  const token = content && shortOf(await fingerprintOf(id, details!.code, content))
  if (page?.id !== id) return
  ready = content && token ? { content, token } : undefined
  const { receiver, name } = details!
  showCompose(write, {
    to: MAILBOX, subject: subjectWith(t('Delivered'), name, token ?? '0'.repeat(32)),
    body: [t('I delivered “{name}”.', { name }), note.value.trim(), address, files.map(({ name }) => name).join(', ')].filter(Boolean).join('\n\n'),
  }, receiver?.email)
}
for (const field of [note, link, which]) field.addEventListener('input', prepare)

function showFiles() {
  get('#delivery-names').replaceChildren(...files.map((file, index) => {
    const item = document.createElement('li')
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'text-link', textContent: t('Remove') })
    remove.addEventListener('click', () => {
      files.splice(index, 1)
      showFiles()
      prepare()
    })
    item.append(`${file.name} `, remove)
    return item
  }))
  get('#add-file').hidden = files.length >= MOST.files
}
get('#add-file').addEventListener('click', () => picker.click())
picker.addEventListener('change', async () => {
  const chosen = [...picker.files ?? []].slice(0, MOST.files - files.length)
  // Only its fingerprint is used: the file does not leave this computer.
  const added = await Promise.all(chosen.map(async file => ({ name: file.name.slice(-MOST.name), size: file.size, hash: await hashFile(file) })))
  picker.value = ''
  files = [...files, ...added.filter(({ hash }) => !files.some(file => file.hash === hash))]
  showFiles()
  prepare()
})

function open(shown: boolean) {
  form.hidden = !shown
  start.hidden = shown
}
start.addEventListener('click', () => {
  open(true)
  if (page!.simulated && !note.value) [note.value, link.value] = [t('The website is online, with the menu and the map.'), 'https://studio.example/bakery']
  prepare()
  note.focus()
})

/** After the email of a simulated person, the page tells what happened. */
let tell: (reason?: unknown) => void = () => {}
write.addEventListener('click', async event => {
  const [{ id, details, simulated }, now] = [page!, ready]
  if (!now || simulated) event.preventDefault()
  if (!now) return void (problem.textContent = problemOf(link.value.trim()))
  try {
    if (!(await keepDraft(id, pack(details!), now.content))) throw new Error('Postpaid does not answer now. Do not send the email yet: try again in a few minutes.')
    sent = now.token
    waiting.hidden = false
    if (!simulated) return
    await handIn(id, pack(details!), await simulateEmail(subjectWith(t('Delivered'), details!.name, now.token), 0n, details!.receiver!.email))
    tell()
  } catch (reason) {
    waiting.hidden = true
    sent = undefined
    problem.textContent = reason instanceof Error ? translate(reason.message) : t('Stellar Testnet did not answer. Try again.')
  }
})

/**
 * Shows it to the receiver of an escrow while there is something to deliver.
 * @param tokens what already arrived
 * @returns true if the email that was opened here just arrived
 */
export function showDeliver(current: Page, tokens: string[], onDone: () => void) {
  const another = page?.id !== current.id
  page = current
  tell = onDone
  const milestones = milestonesOf(current).filter(({ state }) => state === 'open')
  get('#delivery').hidden = !current.details?.receiver || !MAILBOX || !milestones.length
  if (another) {
    files = []
    sent = undefined
    note.value = link.value = ''
    waiting.hidden = true
    showFiles()
    open(false)
  }
  const chosen = which.value
  which.replaceChildren(...milestones.map(({ index, subject }) => new Option(t('Milestone {number}: {subject}', { number: String(index + 1), subject }), String(index))))
  if (milestones.some(({ index }) => String(index) === chosen)) which.value = chosen
  which.parentElement!.hidden = milestones.length < 2
  start.textContent = tokens.length ? t('Deliver something else') : t('I finished')
  start.className = tokens.length ? 'text-link' : 'primary'
  if (!sent || !tokens.includes(sent)) return false
  sent = undefined
  files = []
  note.value = link.value = ''
  waiting.hidden = true
  showFiles()
  open(false)
  return true
}
