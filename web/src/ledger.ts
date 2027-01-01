import { explorer } from './claims'
import type { Person } from './details'
import { formatDate, get, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t } from './i18n'
import { receiptsOf, type Page } from './page'
import { milestonesOf, money } from './record'

// What an escrow says about its milestones and its people.

export function showLedger(page: Page) {
  const receipts = receiptsOf(page)
  get('#ledger').replaceChildren(
    ...milestonesOf(page).map(({ index, subject, state, amount, at, email_by, refund_from }) => {
      const row = get<HTMLTemplateElement>('#ledger-row').content.cloneNode(true) as DocumentFragment
      localize(row)
      const place = row.querySelector<HTMLElement>('.place')!
      place.textContent = String(index + 1)
      place.dataset.state = row.querySelector<HTMLElement>('.status')!.dataset.state = state
      showSubject(row.querySelector('strong')!, subject)
      row.querySelector('.status svg')!.toggleAttribute('hidden', state !== 'paid')
      row.querySelector('.status span')!.textContent = {
        open: () => t('Approve by {date}', { date: formatDate(email_by) }),
        late: () => t('Use the email before {date}', { date: formatDate(refund_from) }),
        expired: () => t('Nobody used the email by {date}', { date: formatDate(refund_from) }),
        paid: () => t('Paid {date}', { date: formatDate(at) }),
        refunded: () => t('Refunded {date}', { date: formatDate(at) }),
        disputed: () => t('In dispute'),
      }[state]()
      const link = row.querySelector('a')!
      link.hidden = !receipts[index]
      link.href = `${explorer}/tx/${receipts[index]}`
      row.querySelector('b')!.textContent = money(amount, page.record.escrow)
      return row
    }),
  )
}

/** What only the people with the whole link can read. */
export function showPerson(target: HTMLElement, person?: Person) {
  target.classList.toggle('private', !person)
  if (person) return showAddress(target, person.email)
  const redacted = document.createElement('span')
  redacted.className = 'redacted'
  redacted.ariaHidden = 'true'
  target.replaceChildren(redacted, t('Private'))
}
export function showWallet(target: HTMLElement, address?: string) {
  target.classList.remove('private')
  target.textContent = address ? shortKey(address) : t('Not chosen yet')
  target.title = address ?? ''
}
