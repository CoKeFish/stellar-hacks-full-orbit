import { contract, explorer, samples } from './claims'
import { escrowLink, get, myWallet, remembered } from './dom'
import { openExample, showSubject } from './example'
import { locale, localize, switchLanguage, t } from './i18n'

for (const link of document.querySelectorAll<HTMLAnchorElement>('.contract-link')) {
  link.href = `${explorer}/contract/${contract}`
}

type Heading = [title: string, intro: string]

function openHome() {
  const list = remembered()
  get('#recent').hidden = !list.length
  get('#recent ul').replaceChildren(...list.map(({ id, title, details }) => {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = escrowLink(id, details)
    link.textContent = title
    item.append(link)
    return item
  }))
}

// Each view loads its code when it is first opened.
async function open(view: string, argument = '', details = ''): Promise<[section: string, heading: Heading]> {
  if (view === 'new') {
    (await import('./deposit')).openDeposit(argument === 'milestones')
    return ['deposit-form', [t('Deposit in escrow'), t('Deposit once. Each email you describe here releases its amount.')]]
  }
  if (view === 'receive') {
    await import('./receive')
    return ['receive', [t('Get paid'), t('All you need is the link that the payer sends you.')]]
  }
  if (view === 'escrow') {
    const heading = await (await import('./escrow')).openEscrow(argument, details)
    return heading ? ['escrow', heading]
      : ['', [t('Escrow not found'), t('Check that the link is complete, or ask the payer to copy it again.')]]
  }
  if (view === 'approve') {
    const heading = await (await import('./approve')).openApproval(argument, details)
    return heading ? ['approval', heading]
      : ['', [t('Escrow not found'), t('Check that the link is complete, or ask the payer to copy it again.')]]
  }
  if (view === 'wallet') return ['my-wallet', await (await import('./wallet')).openWallet()]
  if (view === 'example' && openExample(argument)) {
    return ['detail', [t('Paid example'), t('A synthetic email that already released money on testnet.')]]
  }
  openHome()
  return ['home', ['', '']]
}

get('#wallet-link').hidden = !myWallet()

const title = get('#title')
let visit = 0
async function route(event?: Event) {
  const turn = ++visit
  const [view, argument, details] = location.hash.replace(/^#\/?/, '').split('/')
  const show = (section: string, [name, intro]: Heading) => {
    const home = section === 'home'
    document.body.dataset.view = section
    get('#home').hidden = !home
    get('#app').hidden = home
    get('#postcard').hidden = !section
    for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) sheet.hidden = sheet.id !== section
    title.textContent = name
    get('#intro').textContent = intro
    document.title = home ? t('Postpaid · Approve payments by email') : `${name} · Postpaid`
  }
  get('#loading').hidden = false
  try {
    const [section, heading] = await open(view, argument, details)
    if (turn === visit) show(section, heading)
  } catch {
    if (turn === visit) show('', [t('No answer from Stellar'), t('Check your connection and reload the page.')])
  }
  if (turn !== visit) return
  get('#loading').hidden = true
  if (event) {
    get(':is(#home, #app):not([hidden]) h1').focus({ preventScroll: true })
    scrollTo(0, 0)
  }
}

function showLanguage() {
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
