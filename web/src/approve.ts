import { showCompose } from './compose'
import { escrowLink, formatMoment, get, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t } from './i18n'
import { pack } from './details'
import { isSimulated } from './mail'
import { findEscrow, milestonesOf, money } from './record'

// The approver's page: one button per milestone, which opens the email that
// releases it already written. There is nothing to sign up for or to install.

/** Returns the title and introduction for the page, or undefined if the link is not whole. */
export async function openApproval(id: string, packed?: string): Promise<[title: string, intro: string] | undefined> {
  const found = await findEscrow(id, packed)
  if (!found?.details) return undefined
  const { record: { escrow, wallet }, details: { name, approver, receiver } } = found
  const milestones = milestonesOf(found)
  const open = milestones.filter(({ state }) => state === 'open')

  get('#approval-payer').textContent = shortKey(escrow.payer)
  get('#approval-amount').textContent = money(open.reduce((all, { amount }) => all + amount, 0n), escrow)
  showAddress(get('#approval-from'), approver.email)
  if (receiver) showAddress(get('#approval-to'), receiver.email)
  else get('#approval-to').textContent = shortKey(wallet!)
  get('#approval-help').hidden = !open.length
  get('#approval-simulated').hidden = !open.length || !approver.keys.some(isSimulated)
  get<HTMLAnchorElement>('#approval-simulated a').href = escrowLink(id, pack(found.details))
  get('#approvals').replaceChildren(...milestones.map(({ index, subject, state, amount, email_by }) => {
    const row = get<HTMLTemplateElement>('#approval-row').content.cloneNode(true) as DocumentFragment
    localize(row)
    const place = row.querySelector<HTMLElement>('.place')!
    place.textContent = String(index + 1)
    place.dataset.state = state
    showSubject(row.querySelector('strong')!, subject)
    row.querySelector('.status')!.textContent = money(amount, escrow) + ' · ' + {
      open: () => t('Email due {moment}', { moment: formatMoment(email_by) }),
      late: () => t('The day to approve it has passed'),
      expired: () => t('The day to approve it has passed'),
      paid: () => t('Paid'),
      refunded: () => t('Refunded'),
    }[state]()
    const link = row.querySelector('a')!
    link.hidden = state !== 'open'
    showCompose(link, { to: receiver?.email, subject, body: t('I approve “{name}”.', { name }) }, approver.email)
    return row
  }))
  return [name, open.length ? t('You approve. An email of yours releases the money, without a wallet or an account.') : t('There is nothing left to approve.')]
}
