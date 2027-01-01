import { contract } from './claims'
import { locale, t } from './i18n'

export { shortKey } from './words'

export function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`Missing element ${selector}`)
  return element
}

/** Whether the page that someone looks at is one of these. What arrives late for another one must not write on it. */
export const isOpen = (...views: string[]) => views.includes(location.hash.split('/')[1])

/** Lets a long email address break after the @ instead of anywhere. */
export function showAddress(target: HTMLElement, address: string) {
  const host = address.lastIndexOf('@') + 1
  target.replaceChildren(address.slice(0, host), document.createElement('wbr'), address.slice(host))
}

export const formatDate = (seconds: number | bigint) =>
  new Date(Number(seconds) * 1000).toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' })

/** With the hour and the time zone, for the moments that decide who gets the money. */
export const formatMoment = (seconds: number | bigint) =>
  new Date(Number(seconds) * 1000)
    .toLocaleString(locale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    })
    .replace('-', '\u2011') // keeps GMT-5 in one piece

// 1.000 is one in English and a thousand in Spanish, so only the decimal sign of
// the current language is accepted.
const decimalSign = () => (locale() === 'es' ? ',' : '.')

/**
 * With three decimals, 1.234 is also how the other half of the world writes a
 * thousand. These are the two amounts that it could be, without any doubt.
 */
export function twoReadings(text: string) {
  const [, whole, decimals] =
    text
      .trim()
      .replace(decimalSign(), '_')
      .match(/^([1-9]\d{0,2})_(\d{3})$/) ?? []
  return whole ? { big: whole + decimals, small: `${whole}${decimalSign()}${decimals}0` } : undefined
}
/**
 * As spreadsheets show them: 1,234.50 and 1.234,50 are the same amount in any
 * language, because each sign only makes sense in one place. So is 1.234.567.
 */
function withoutThousands(text: string) {
  const [, whole, , decimals] =
    text.trim().match(/^([1-9]\d{0,2}(?:,\d{3})+)(\.(\d+))$/) ??
    text.trim().match(/^([1-9]\d{0,2}(?:\.\d{3})+)(,(\d+))$/) ??
    text.trim().match(/^([1-9]\d{0,2}(?:(?:,\d{3}){2,}|(?:\.\d{3}){2,}))$/) ??
    []
  return whole ? whole.replace(/[.,]/g, '') + (decimals ? decimalSign() + decimals : '') : text.trim()
}
/** XLM and its smallest unit, without floating point. Zero if it is not an amount, or if it could be two. */
export function parseAmount(text: string) {
  if (twoReadings(text)) return 0n
  const match = withoutThousands(text)
    .replace(decimalSign(), '_')
    .match(/^(\d{1,12})(?:_(\d{1,7}))?$/)
  return match ? BigInt(match[1]) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0')) : 0n
}
/** Why it is not an amount. Empty if it is. */
export function amountProblem(text: string) {
  if (parseAmount(text)) return ''
  const readings = twoReadings(text)
  if (readings) return t('It could be {big} or {small}. Write it in one of those two ways.', readings)
  const [amount, whole = ''] =
    withoutThousands(text)
      .replace(decimalSign(), '_')
      .match(/^(\d+)(?:_\d+)?$/) ?? []
  if (/^-|^[0.,]*$/.test(text.trim())) return t('Write an amount above zero, such as 12.5.')
  if (/^\d{1,3}([.,' ]\d{3})+([.,]\d+)?$/.test(withoutThousands(text)))
    return t('Write the amount without a sign for the thousands, such as 1000 or 12.5.')
  if (!amount) return t('Write only the number, such as 1000 or 12.5.')
  return whole.length > 12 ? t('Write a smaller amount.') : t('Write seven decimals or fewer.')
}
export function formatAmount(units: bigint) {
  const decimals = (units % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '')
  return (units / 10_000_000n).toLocaleString(locale()) + (decimals && decimalSign() + decimals)
}

/** From hundredths of 1%. */
export const formatPercent = (points: number) => (points / 100).toLocaleString(locale())

/** Shows what happened next to the control that caused it. */
export function message(target: HTMLElement, state: 'success' | 'warning', title: string, text: string) {
  target.dataset.state = state
  target.querySelector('strong')!.textContent = title
  target.querySelector('p')!.textContent = text
  target.querySelector('use')!.setAttribute('href', state === 'warning' ? '#alert' : '#check')
  target.hidden = false
}

export function copyButton(button: HTMLButtonElement, text: () => string) {
  const label = button.firstChild!
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text())
    button.textContent = t('Copied')
    setTimeout(() => button.replaceChildren(label), 2000)
  })
}

/** A control that opens a file picker and accepts a dropped email. */
export function emailDrop(buttons: Iterable<HTMLElement>, input: HTMLInputElement, onEmail: (raw: Uint8Array) => void) {
  const open = async (files?: FileList | null) => {
    const file = files?.[0]
    input.value = ''
    if (file) onEmail(new Uint8Array(await file.slice(0, 5e6).arrayBuffer()))
  }
  input.addEventListener('change', async () => {
    const { files } = input
    if (files?.length) await open(files)
  })
  for (const button of buttons) {
    button.addEventListener('click', () => input.click())
    button.addEventListener('dragover', event => {
      event.preventDefault()
      button.classList.add('dragging')
    })
    button.addEventListener('dragleave', () => button.classList.remove('dragging'))
    button.addEventListener('drop', event => {
      event.preventDefault()
      button.classList.remove('dragging')
      open(event.dataTransfer?.files)
    })
  }
}

/**
 * Shows how far someone is in a list of steps. Only the current one is open.
 * @param done one answer for each step, or undefined if this person skips it
 */
export function walk(list: HTMLElement, done: (boolean | undefined)[]) {
  const now = done.indexOf(false)
  for (const [i, item] of ([...list.children] as HTMLElement[]).entries()) {
    item.hidden = done[i] === undefined
    item.dataset.state = done[i] ? 'done' : i === now ? 'current' : 'next'
    if (i === now) item.setAttribute('aria-current', 'step')
    else item.removeAttribute('aria-current')
  }
  list.classList.toggle('single', done.filter(step => step !== undefined).length === 1)
}

/**
 * What this browser remembers of an escrow: a title, its private details, the
 * transaction that closed each milestone, and what its payer did here.
 */
export type Remembered = {
  id: string
  title: string
  details: string
  /** `deposit`, or the milestone that it closed. In a group, with the number of the person: `3:wallet`, `3:0`. */
  receipts: { [about: string]: string }
  /** It pays several people: `details` has all of them. */
  group?: boolean
  /** It is an escrow of Trustless Work. */
  work?: boolean
  /** The deposit was made here. */
  mine?: boolean
  /** The payer also approves. */
  self?: boolean
  /** Its people are simulated. */
  demo?: boolean
  /** Who wrote to the other people with their links: the mailbox of Postpaid, or the payer. */
  told?: 'postpaid' | 'payer'
}
const STORE = `postpaid:escrows:${contract}`
export const remembered = (): Remembered[] => JSON.parse(localStorage.getItem(STORE) ?? '[]')
export function remember(entry: Remembered) {
  forget(entry.id)
  localStorage.setItem(STORE, JSON.stringify([entry, ...remembered()].slice(0, 50)))
}
export function rememberTold(id: string, told: Remembered['told']) {
  localStorage.setItem(STORE, JSON.stringify(remembered().map(entry => (entry.id === id ? { ...entry, told } : entry))))
}
/** Adds what another device remembers. */
export function merge(others: Remembered[]) {
  const mine = remembered()
  const known = mine.map(entry => {
    const other = others.find(({ id }) => id === entry.id)
    return other ? { ...other, ...entry, receipts: { ...other.receipts, ...entry.receipts } } : entry
  })
  localStorage.setItem(STORE, JSON.stringify([...known, ...others.filter(({ id }) => !mine.some(entry => entry.id === id))].slice(0, 50)))
}
export const forget = (id: string) => localStorage.setItem(STORE, JSON.stringify(remembered().filter(other => other.id !== id)))
export const forgetAll = () => {
  localStorage.removeItem(STORE)
  forgetDraft()
}

/** What someone was writing outlives a reload, in this tab and only until the deposit. */
const DRAFT = 'postpaid:draft'
export const keepDraft = (draft: object) => sessionStorage.setItem(DRAFT, JSON.stringify(draft))
export const readDraft = <Draft>() => JSON.parse(sessionStorage.getItem(DRAFT) ?? 'null') as Draft | null
export const forgetDraft = () => sessionStorage.removeItem(DRAFT)

/** The page of the payer. The other two are the links that the payer sends. */
export const depositLink = (id: string, details: string) => `#/deposit/${id}/${details}`
/** The page where the receiver chooses a wallet and gets the money. */
export const escrowLink = (id: string, details: string) => `#/escrow/${id}/${details}`
/** The page where the approver releases the milestones with an email. */
export const approvalLink = (id: string, details: string) => `#/approve/${id}/${details}`

/** The page of several payments for whoever makes them, and the one for whoever approves them. */
export const followUpLink = (id: string, details: string) => `#/follow-up/${id}/${details}`
export const approvalsLink = (id: string, details: string) => `#/approvals/${id}/${details}`

/** The page that says who approves an escrow of Trustless Work. */
export const workLink = (id: string) => `#/trustless/${id}`

const WALLET = 'postpaid:passkey-wallet'
/** The address of the wallet that this browser opens with a passkey, if there is one. */
export const myWallet = () => localStorage.getItem(WALLET) ?? undefined
export function rememberWallet(address: string) {
  localStorage.setItem(WALLET, address)
  showWalletLink()
}
export function forgetWallet() {
  localStorage.removeItem(WALLET)
  showWalletLink()
}
/** The same door for whoever has a wallet and for whoever does not. */
export const showWalletLink = () => {
  get('#wallet-link span').textContent = myWallet() ? t('My wallet') : t('Sign in')
}
