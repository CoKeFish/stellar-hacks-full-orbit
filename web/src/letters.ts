import type { Text } from './es'
import type { Fact } from './news'
import type { Values } from './words'

// The emails that carry the link of each person. The payer sends one for
// everybody, or the mailbox of Postpaid one for each.

/** Writes in the language of whoever deposits: `t` in the app. */
export type Tell = <T extends Text>(text: T, ...values: Values<T>) => string
type About = { name: string; amount: string }

export const letterToReceiver = (tell: Tell, { name, amount }: About) => ({
  subject: tell('{amount} in escrow for you', { amount }),
  text: tell('The payment of “{name}” is already in escrow. Open this link to see it and get paid:', { name }),
})
export const letterToApprover = (tell: Tell, { name }: About) => ({
  subject: tell('Can you approve “{name}”?', { name }),
  text: tell('When it is done, approve the payment of “{name}” here. It is only one email:', { name }),
})
/** Whoever approves several payments gets only one. */
export const letterToGroupApprover = (tell: Tell, { name, count }: { name: string; count: number }) => ({
  subject: tell('Can you approve “{name}”?', { name }),
  text: tell('There are {count} payments in escrow. Approve each one when its job is done, with one email for each person:', {
    count: String(count),
  }),
})
/** What a reminder says. It goes in the thread of the first email. */
export const reminderToReceiver = (tell: Tell, { name, amount }: About) =>
  tell('{amount} for “{name}” still wait for you. Choose the wallet where you want them:', { amount, name })
export const reminderToApprover = (tell: Tell, { name }: Pick<About, 'name'>) =>
  tell('“{name}” still waits for your approval. If the job is done, approve it here:', { name })

/** What the receiver reads when only the job is missing, and when a delivery arrived. */
export const howToDeliver = (tell: Tell, what: 'ready' | 'delivered', { name, person }: { name: string; person: string }) =>
  what === 'ready'
    ? {
        title: tell('Your wallet is ready'),
        text: tell(
          'When “{name}” is done, answer this email: say what you did and attach your files. {person} will see it to approve the payment.',
          { name, person },
        ),
      }
    : {
        title: tell('Your delivery arrived'),
        text: tell('{person} can already see what you sent for “{name}”. If something is missing, answer this email.', { name, person }),
      }

/** What whoever approves reads when the receiver delivers. What they wrote stays in the page: this email has no words of theirs. */
export const deliveredToApprover = (tell: Tell, { name, person }: { name: string; person: string }) =>
  tell('{person} says that “{name}” is done. See what they delivered and, if it is right, approve it:', { person, name })

/** The emails for whoever asked for the news: the first one says what comes next, and the others what happened. */
export const newsLetter = (tell: Tell, { name }: Pick<About, 'name'>) => ({
  subject: tell('News of “{name}”', { name }),
  first: tell('You get an email here when someone delivers, when a payment is made and when a date is close.'),
  text: tell('This is new:'),
})
export type Told = { person: string; job: string; amount: string; date: string }
export const newsLine = (tell: Tell, kind: Fact['kind'], { person, job, amount, date }: Told) =>
  ({
    delivered: () => tell('{person} delivered “{job}”. It waits for the approval.', { person, job }),
    paid: () => tell('{amount} paid to {person} for “{job}”.', { amount, person, job }),
    soon: () => tell('The last day to approve “{job}”, of {person}, is {date}.', { job, person, date }),
    refund: () => tell('Nobody approved “{job}”, of {person}, in time. You can ask for {amount} back.', { job, person, amount }),
  })[kind]()

/** One email for whoever is in the escrow. Only the emails of each person count, so nobody can use the link of another. */
export function letterToAll(tell: Tell, { name, amount }: About, links: { receiver?: string; approver?: string }) {
  const parts = [
    links.receiver && `${tell('To get the money:')}\n${links.receiver}`,
    links.approver && `${tell('To approve it, when it is done:')}\n${links.approver}`,
  ].filter(Boolean)
  return {
    subject: tell('{amount} in escrow: “{name}”', { amount, name }),
    body: [tell('The payment of “{name}” is already in escrow.', { name }), ...parts].join('\n\n'),
  }
}
