import { contract, explorer, samples } from './claims'
import { approvalLink, depositLink, escrowLink, get, remembered, showWalletLink, workLink } from './dom'
import { openExample, showSubject } from './example'
import { locale, localize, switchLanguage, t } from './i18n'
import { renameButtons } from './scenes'

for (const link of document.querySelectorAll<HTMLAnchorElement>('.contract-link')) {
  link.href = `${explorer}/contract/${contract}`
}

/** What a page is about, and if its people are simulated. */
type Heading = [title: string, intro: string, demo?: boolean]

function openHome() {
  const list = remembered()
  get('#recent').hidden = !list.length
  get('#recent ul').replaceChildren(...list.map(({ id, title, details, mine, demo, work }) => {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = work ? workLink(id) : (mine ? depositLink : escrowLink)(id, details)
    link.textContent = title
    if (demo) {
      const mark = document.createElement('span')
      mark.textContent = 'Demo'
      link.append(' ', mark)
    }
    item.append(link)
    return item
  }))
}

/** In the demo, whoever made the deposit can also see the pages of the other people. */
function showRoles(view: string, id?: string) {
  const entry = remembered().find(entry => entry.id === id && entry.mine && entry.demo)
  const links = { deposit: depositLink, approve: approvalLink, escrow: escrowLink }
  get('#roles').hidden = !entry || !(view in links)
  if (view !== 'escrow') get('#simulate').hidden = get('#simulated-download').hidden = true
  if (entry) for (const [role, link] of Object.entries(links)) {
    const tab = get<HTMLAnchorElement>(`#roles [data-role=${role}]`)
    tab.href = link(entry.id, entry.details)
    tab.hidden = role === 'approve' && !!entry.self
    if (role === 'deposit') tab.textContent = entry.self ? t('Payer and approver') : t('The payer')
    if (role === view || role === 'deposit' && view === 'approve' && entry.self) tab.ariaCurrent = 'page'
    else tab.removeAttribute('aria-current')
  }
}

// Each view loads its code when it is first opened.
async function open(view: string, argument = '', details = ''): Promise<[section: string, heading: Heading]> {
  if (view === 'new' || view === 'demo') {
    const demo = view === 'demo'
    const asked = !demo && argument === 'for' && details
    ;(await import('./deposit')).openDeposit(argument === 'milestones', demo, argument === 'me', asked || undefined)
    return ['deposit-form', [t('Deposit in escrow'),
      asked ? t('You pay. This link already filled in some answers: check them before you continue.') : demo ? t('You pay. The example is already filled in: follow the steps.') : t('You pay. The money waits until the approver sends an email.'), demo]]
  }
  if (view === 'receive') {
    await import('./receive')
    return ['receive', [t('Open your link'), t('The payer sent it to you.')]]
  }
  if (view === 'escrow' || view === 'deposit') {
    const heading = await (await import('./escrow')).openEscrow(argument, details, view === 'deposit')
    return heading ? ['escrow', heading]
      : ['', [t('Escrow not found'), t('Check that the link is complete, or ask the payer to copy it again.')]]
  }
  if (view === 'approve') {
    const heading = await (await import('./approve')).openApproval(argument, details)
    return heading ? ['approval', heading]
      : ['', [t('Escrow not found'), t('Check that the link is complete, or ask the payer to copy it again.')]]
  }
  if (view === 'trustless') return ['trustless', await (await import('./work')).openWork(argument)]
  if (view === 'gmail') {
    await import('./gmail')
    return ['gmail', [t('Postpaid inside Gmail'), t('A panel next to your emails, for whoever pays, receives or approves.')]]
  }
  if (view === 'wallet') return ['my-wallet', await (await import('./wallet')).openWallet()]
  if (view === 'example' && openExample(argument)) {
    return ['detail', [t('Paid example'), t('A made-up email that already released money on testnet.'), true]]
  }
  openHome()
  // Another device may have saved more.
  import('./account').then(async ({ signedIn, sync }) => { if (signedIn() && await sync()) openHome() })
  return ['home', ['', '']]
}

const title = get('#title')
let visit = 0
async function route(event?: Event) {
  const turn = ++visit
  const [view, argument, details] = location.hash.replace(/^#\/?/, '').split('/')
  const show = (section: string, [name, intro, demo = false]: Heading) => {
    const home = section === 'home'
    document.body.dataset.view = section
    get('#demo').hidden = !demo
    get('#home').hidden = !home
    get('#app').hidden = home
    get('#postcard').hidden = !section
    get('#nothing').hidden = !!section
    for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) sheet.hidden = sheet.id !== section
    title.textContent = name
    get('#intro').textContent = intro
    document.title = home ? t('Postpaid · Approve payments by email') : `${name} · Postpaid`
  }
  get('#loading').hidden = false
  try {
    const [section, heading] = await open(view, argument, details)
    if (turn !== visit) return
    show(section, heading)
    showRoles(section ? view : '', argument)
  } catch {
    if (turn !== visit) return
    show('', [t('No answer from Stellar'), t('Check your connection and reload the page.')])
    showRoles('')
  }
  if (turn !== visit) return
  get('#loading').hidden = true
  if (event) {
    get(':is(#home, #app):not([hidden]) h1').focus({ preventScroll: true })
    scrollTo(0, 0)
  }
}

function showLanguage() {
  renameButtons()
  showWalletLink()
  document.documentElement.lang = locale()
  const button = get<HTMLButtonElement>('#language')
  button.lang = locale() === 'es' ? 'en' : 'es'
  button.querySelector('span')!.textContent = locale() === 'es' ? 'English' : 'Español'
}
localize(document)
showLanguage()
get('#language').addEventListener('click', () => {
  switchLanguage()
  showLanguage()
  for (const error of document.querySelectorAll('.error')) error.textContent = ''
  route()
})
addEventListener('hashchange', route)
// The other people may have done their part while this page was in the background.
document.addEventListener('visibilitychange', async () => {
  if (!document.hidden && document.body.dataset.view === 'escrow') (await import('./escrow')).renew()
})
route()

for (const sample of Object.values(samples)) {
  const button = document.createElement('button')
  const sender = document.createElement('strong')
  sender.textContent = sample.sender
  const subject = document.createElement('span')
  showSubject(subject, sample.subject)
  button.className = 'option'
  button.append(sender, subject)
  button.addEventListener('click', () => {
    get<HTMLDialogElement>('#picker').close()
    location.hash = `#/example/${sample.kind}`
  })
  get('#sample-list').append(button)
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-dialog]')) {
  button.addEventListener('click', () => get<HTMLDialogElement>('#' + button.dataset.dialog).showModal())
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close')!.addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', event => {
    // Keyboard clicks have synthetic coordinates (0, 0).
    if (event.target !== dialog || event.detail === 0) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  })
}
