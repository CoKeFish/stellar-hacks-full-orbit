import { showCompose } from './compose'
import { pack } from './details'
import { escrowLink, formatDate, get, rememberSent, shortKey, showAddress } from './dom'
import { showSubject } from './example'
import { localize, t } from './i18n'
import { isSimulated } from './mail'
import { isEmail } from './people'
import { findEscrow, milestonesOf, money } from './record'

// The approver's page: one button per milestone, which opens the email that
// releases it already written. There is nothing to sign up for or to install.
const address = get<HTMLInputElement>('#approval-address')
const problem = get('#approval-error')
address.addEventListener('input', () => { problem.textContent = '' })

/** What is left to do once the email is open. Only the mailbox knows if it was sent. */
function showDone(demo: boolean) {
  const done = get('#approval-done')
  done.hidden = false
  done.querySelector('h2')!.textContent = demo ? t('Approved') : t('Did you send it?')
  done.querySelector('p')!.textContent = demo ? t('The demo sends no real email. Now get the money as the receiver.')
    : t('That is all. The receiver uses your email to get the money.')
  done.querySelector('a')!.hidden = !demo
}

/** Returns the heading of the page, or undefined if the link is not whole. */
export async function openApproval(id: string, packed?: string): Promise<[title: string, intro: string, demo: boolean] | undefined> {
  const found = await findEscrow(id, packed)
  if (!found?.details) return undefined
  const { record: { escrow, wallet }, details: { name, approver, receiver } } = found
  const milestones = milestonesOf(found)
  const open = milestones.filter(({ state }) => state === 'open')
  const single = milestones.length === 1
  const demo = approver.keys.some(isSimulated)

  get('#approval-amount').textContent = money((open.length ? open : milestones).reduce((all, { amount }) => all + amount, 0n), escrow)
  get('#approval-of').textContent = open.length ? t('To approve') : t('Nothing left to approve')
  if (receiver) showAddress(get('#approval-to'), receiver.email)
  else get('#approval-to').textContent = shortKey(wallet!)
  get('#approval-due').parentElement!.hidden = !single
  get('#approval-due').textContent = formatDate(milestones[0].email_by)
  showAddress(get('#approval-from'), approver.email)
  get('#approval-help').hidden = !open.length
  get('#approval-mailbox').hidden = !!receiver || demo
  get('#approval-done').hidden = true
  get<HTMLAnchorElement>('#approval-done a').href = escrowLink(id, pack(found.details))

  const list = get('#approvals')
  list.hidden = single && !open.length
  list.classList.toggle('single', single)
  list.replaceChildren(...milestones.map(({ index, subject, state, amount, email_by }) => {
    const row = get<HTMLTemplateElement>('#approval-row').content.cloneNode(true) as DocumentFragment
    localize(row)
    const place = row.querySelector<HTMLElement>('.place')!
    place.textContent = String(index + 1)
    place.dataset.state = state
    showSubject(row.querySelector('strong')!, subject)
    row.querySelector('.status')!.textContent = {
      open: () => t('Approve by {date}', { date: formatDate(email_by) }),
      late: () => t('The day to approve it has passed'),
      expired: () => t('The day to approve it has passed'),
      paid: () => t('Paid'),
      refunded: () => t('Refunded'),
    }[state]()
    const link = row.querySelector('a')!
    link.hidden = state !== 'open'
    link.className = index === open[0]?.index ? 'primary' : 'secondary'
    link.textContent = t('Approve {amount}', { amount: money(amount, escrow) })
    const write = () => showCompose(link, { to: receiver?.email ?? address.value.trim(), subject, body: t('I approve “{name}”.', { name }) }, approver.email)
    write()
    link.addEventListener('click', event => {
      if (demo) event.preventDefault()
      else if (!receiver && !isEmail(address.value.trim())) {
        event.preventDefault()
        problem.textContent = t('Write an email address.')
        return address.focus()
      }
      write()
      rememberSent(id, 'approver')
      showDone(demo)
      if (!single) return
      get('#approval-help').hidden = true
      list.hidden = demo
      link.className = 'secondary'
      link.textContent = t('Open it again')
    })
    return row
  }))
  return [open.length ? t('Do you approve this payment?') : name,
    open.length ? t('You approve “{name}”. One email of yours releases the money.', { name }) : t('There is nothing left to approve.'), demo]
}
