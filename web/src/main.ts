import { contract, explorer, samples } from './claims'
import { get, remembered } from './dom'
import { openExample, showSubject } from './example'

for (const link of document.querySelectorAll<HTMLAnchorElement>('.contract-link')) {
  link.href = `${explorer}/contract/${contract}`
}

type Heading = [title: string, intro: string]
const HOME: Heading = ['', 'Deposit once and choose the email that releases the money. Whoever sends it needs no wallet and no account.']
const BROKEN: Heading = ['Payment not found', 'Check that the link is complete, or ask the payer to copy it again.']
const OFFLINE: Heading = ['No answer from Stellar', 'Check your connection and reload the page.']

// Each view loads its code when it is first opened.
async function open(view: string, argument = ''): Promise<[section: string, heading: Heading]> {
  if (view === 'new') {
    (await import('./new')).openNew()
    return ['new', ['Promise a payment', 'One signature and you get a link for the person who gets paid.']]
  }
  if (view === 'receive') {
    await (await import('./receive')).openReceive()
    return ['receive', ['Get paid', 'You need two things: the link from the payer and, one day, the email.']]
  }
  if (view === 'p') {
    const heading = await (await import('./payment')).openPayment(argument)
    return heading ? ['payment', heading as Heading] : ['', BROKEN]
  }
  if (view === 'example' && openExample(argument)) {
    return ['detail', ['Paid example', 'A synthetic email that already released a payment on testnet.']]
  }
  const list = remembered()
  get('#recent').hidden = !list.length
  get('#recent ul').replaceChildren(...list.map(({ id, title }) => {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = `#/p/${id}`
    link.textContent = title
    item.append(link)
    return item
  }))
  return ['home', HOME]
}

const title = get('#title')
const home = title.innerHTML
let visit = 0
async function route(event?: Event) {
  const turn = ++visit
  const [view, argument] = location.hash.replace(/^#\/?/, '').split('/')
  const show = (section: string, [name, intro]: Heading) => {
    for (const other of document.querySelectorAll<HTMLElement>('.letter > section, .letter > form')) other.hidden = other.id !== section
    get('.letter').hidden = !section
    if (name) title.textContent = name
    else title.innerHTML = home
    get('#intro').textContent = intro
    document.title = name ? `${name} · We Regret` : 'We Regret · Approve payments by email'
  }
  get('#loading').hidden = false
  get('#back').hidden = !view
  try {
    const [section, heading] = await open(view, argument)
    if (turn === visit) show(section, heading)
  } catch {
    if (turn === visit) show('', OFFLINE)
  }
  if (turn !== visit) return
  get('#loading').hidden = true
  if (event) {
    title.focus({ preventScroll: true })
    scrollTo(0, 0)
  }
}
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
