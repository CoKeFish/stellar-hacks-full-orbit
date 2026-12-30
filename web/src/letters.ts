import type { Text } from './es'
import type { Values } from './words'

// The emails that carry the link of each person. The payer sends one for
// everybody, or the mailbox of Postpaid one for each.

/** Writes in the language of whoever deposits: `t` in the app. */
export type Tell = <T extends Text>(text: T, ...values: Values<T>) => string
type About = { name: string, amount: string }

export const letterToReceiver = (tell: Tell, { name, amount }: About) => ({
  subject: tell('{amount} in escrow for you', { amount }),
  text: tell('The payment of “{name}” is already in escrow. Open this link to see it and get paid:', { name }),
})
export const letterToApprover = (tell: Tell, { name }: About) => ({
  subject: tell('Can you approve “{name}”?', { name }),
  text: tell('When it is done, approve the payment of “{name}” here. It is only one email:', { name }),
})
/** Whoever approves several payments gets only one. */
export const letterToGroupApprover = (tell: Tell, { name, count }: { name: string, count: number }) => ({
  subject: tell('Can you approve “{name}”?', { name }),
  text: tell('There are {count} payments in escrow. Approve each one when its job is done, with one email for each person:', { count: String(count) }),
})
/** What a reminder says. It goes in the thread of the first email. */
export const reminderToReceiver = (tell: Tell, { name, amount }: About) =>
  tell('{amount} for “{name}” still wait for you. Choose the wallet where you want them:', { amount, name })
export const reminderToApprover = (tell: Tell, { name }: Pick<About, 'name'>) =>
  tell('“{name}” still waits for your approval. If the job is done, approve it here:', { name })

/** One email for whoever is in the escrow. Only the emails of each person count, so nobody can use the link of another. */
export function letterToAll(tell: Tell, { name, amount }: About, links: { receiver?: string, approver?: string }) {
  const parts = [
    links.receiver && `${tell('To get the money:')}\n${links.receiver}`,
    links.approver && `${tell('To approve it, when it is done:')}\n${links.approver}`,
  ].filter(Boolean)
  return { subject: tell('{amount} in escrow: “{name}”', { amount, name }), body: [tell('The payment of “{name}” is already in escrow.', { name }), ...parts].join('\n\n') }
}
