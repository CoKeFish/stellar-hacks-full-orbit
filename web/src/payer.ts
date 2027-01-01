import { showCompose } from './compose'
import { ask, currentPage, refresh, result, update } from './current'
import { pack } from './details'
import { approvalLink, copyButton, escrowLink, get, message, remembered, rememberTold, walk } from './dom'
import { t } from './i18n'
import { letterToAll } from './letters'
import { simulateEmail } from './mail'
import { approvalEmail, bookOf, canRemind, remind, whenPaid } from './mailbox'
import { nextApproval, urlOf, type Page } from './page'
import { working } from './proving'
import { money } from './record'
import { isDelivered } from './story'
import { take } from './take'

/** The steps of the payer: the others get their links, and whoever approves does it here if it is the payer. */
export function showShare(page: Page, amount: string, anyPaid: boolean) {
  const { id, record, details, demo, self, again, telling } = page
  const { name, approver, receiver } = details!
  const told = remembered().find(entry => entry.id === id)?.told
  const next = nextApproval(page)
  const others = [receiver?.email, self ? undefined : approver.email].filter(email => email !== undefined)
  // In the demo there are no emails: the payer goes to the page of each person.
  const reached = demo ? self && (!!told || !!record.wallet) : !!told
  walk(get('#share'), [true, !others.length ? undefined : !again && (reached || anyPaid), self ? !next : undefined, false])

  const [title, words, button] = [get('#to-people h2'), get('#to-people .now p'), get<HTMLAnchorElement>('#send-links')]
  const ready = title.parentElement!.dataset.state === 'done'
  title.textContent =
    demo && !ready
      ? t('See what each person sees')
      : ready
        ? others.length > 1
          ? t('They have their links')
          : t('They have their link')
        : others.length > 1
          ? t('Send them their links')
          : t('Send them their link')
  get('#told').textContent =
    told === 'postpaid' ? t('Postpaid wrote to {people}. If they do not see it, it may be in Spam.', { people: others.join(', ') }) : ''
  get('#copy-receiver').hidden = !receiver
  get('#copy-approver').hidden = self
  button.hidden = !!telling
  if (demo) {
    const toReceiver = !!receiver && !told && !record.wallet
    words.textContent = t('Each person has a page of their own.')
    button.href = (toReceiver ? escrowLink : approvalLink)(id, pack(details!))
    button.textContent = toReceiver ? t('See it as the receiver') : t('See it as the approver')
  } else {
    const packed = pack(details!)
    words.textContent = telling ? t('Postpaid is sending them…') : t('It is only one email, and it is already written.')
    const links = { receiver: receiver && urlOf(escrowLink(id, packed)), approver: self ? undefined : urlOf(approvalLink(id, packed)) }
    showCompose(button, { ...letterToAll(t, { name, amount }, links), to: others.join(',') }, self ? approver.email : undefined)
    button.textContent = t('Write the email')
  }
  if (self && next) showOwnApproval(page, next)
  showTurn(page, next)

  const arriving = Object.entries(page.progress ?? {})
    .filter(([about]) => about !== 'wallet')
    .map(([, job]) => job)
  const moving = arriving.find(({ state }) => state === 'proving') ?? arriving.find(({ state }) => state === 'queued')
  const held = arriving.some(({ state }) => state === 'held')
  const now =
    working() === id || moving
      ? whenPaid(moving)
      : held
        ? t('The money leaves as soon as the wallet of the receiver is ready.')
        : next && page.opened === next.index
          ? t('Waiting for your email. It can take a minute.')
          : ''
  for (const line of document.querySelectorAll<HTMLElement>('#share .waiting')) {
    line.hidden = !now
    line.textContent = now
    line.toggleAttribute('data-still', held)
  }
}

/** What the payer waits for, and a reminder in the thread that this person already has. */
function showTurn({ record: { wallet }, details, heard, handed, posts, self, demo }: Page, next: ReturnType<typeof nextApproval>) {
  const { approver, receiver } = details!
  const choosing = !wallet && !!receiver
  get('#whose-turn').textContent = choosing
    ? t('{person} has to choose a wallet.', { person: receiver.email })
    : !next || self
      ? t('There is nothing else to do.')
      : isDelivered(handed, next.index)
        ? t('Delivered. {person} has to approve it.', { person: approver.email })
        : t('{person} has to approve it.', { person: approver.email })
  const letters = (choosing ? heard?.people[0].letters : self ? undefined : heard?.approver) ?? []
  get('#remind').hidden = demo || !posts || (!next && !choosing) || !canRemind(letters)
}

/** A payer who also approves does it here, without another page. */
function showOwnApproval(
  { id, record: { escrow }, details, demo, opened }: Page,
  { index, subject, amount }: NonNullable<ReturnType<typeof nextApproval>>,
) {
  const several = escrow.milestones.length > 1
  const again = opened === index
  const button = get<HTMLAnchorElement>('#send-approver')
  get('#to-approver .now p').textContent = several
    ? t('Your email releases “{subject}”.', { subject })
    : t('One email of yours releases the money.')
  showCompose(button, approvalEmail(details!, subject), details!.approver.email)
  button.className = again ? 'secondary' : 'primary'
  button.textContent = again && !demo ? t('Open it again') : t('Approve {amount}', { amount: money(amount, escrow) })
  const others = get<HTMLAnchorElement>('#other-approvals')
  others.hidden = !several
  others.href = approvalLink(id, pack(details!))
}

// This is done once the email is open. Whether it left, only their mailbox knows.
get('#send-links').addEventListener('click', () => {
  const page = currentPage()!
  setTimeout(() => {
    // after the browser follows the link
    rememberTold(page.id, 'payer')
    if (currentPage() === page) update({ again: false })
  })
})
get('#remind').addEventListener('click', async () => {
  const page = currentPage()!
  const sent = await remind(bookOf(page.id, pack(page.details!)), page.record.wallet || !page.details!.receiver ? 'approver' : 0)
  if (sent) await ask(page)
  else page.posts = false
  if (!refresh(page.id)) return
  if (sent)
    message(
      result,
      'success',
      t('Reminder sent'),
      t('It is in the same thread as the first email, and the answers do not go to Postpaid. If they do not see it, it may be in Spam.'),
    )
  else message(result, 'warning', t('Postpaid could not write to them now'), t('Try again later, or write to them from your own email.'))
})
get('#to-people .then button').addEventListener('click', () => update({ again: true }))
get('#send-approver').addEventListener('click', event => approve(currentPage()!, event))
async function approve(page: Page, event: Event) {
  const { index, signed } = nextApproval(page)!
  if (!page.demo)
    return void setTimeout(() => {
      if (currentPage() === page) update({ opened: index })
    }) // after the browser follows the link
  event.preventDefault()
  if (page.plays.approver) take(await simulateEmail(signed ?? '', page.record.created_at))
}
copyButton(get<HTMLButtonElement>('#copy-receiver'), () => urlOf(escrowLink(currentPage()!.id, pack(currentPage()!.details!))))
copyButton(get<HTMLButtonElement>('#copy-approver'), () => urlOf(approvalLink(currentPage()!.id, pack(currentPage()!.details!))))
