import { get, parseAmount, shortKey } from './dom'
import { t } from './i18n'
import { readList, totalOf } from './list'
import { keyHash, type SignedEmail } from './mail'
import { rows } from './milestones'
import { TOKENS, type Currency } from './money'
import { approverNote, findApprover, findReceiver, receiverNote, type Mailbox } from './people'
import { personField } from './person'
import { money } from './record'

// What the payer is answering in the form: who receives, who approves and how
// much. The other parts of the form read it here.

export const name = get<HTMLInputElement>('#name')
export const currency = get<HTMLSelectElement>('#currency')
export const deposit = get<HTMLButtonElement>('#deposit')
export const result = get('#deposit-result')
export const stages = [...document.querySelectorAll<HTMLElement>('#stages > li')]
export const LAST = stages.length - 1

export const form = {
  /** The question that is open, and the furthest one that the payer got to. */
  stage: 0,
  reached: 0,
  /** The form of the demo comes filled in and pays with a test wallet. */
  demo: undefined as boolean | undefined,
  /** In the example of the demo, the payer also approves. */
  alone: false,
  /** It pays a list of people. */
  many: false,
  /** An email from the approver, for the services whose keys cannot be found from an address. */
  sample: undefined as SignedEmail | undefined,
}

let changed = () => {}
/** @param listener runs when an answer changes, or what is known about it */
export const onAnswers = (listener: () => void) => {
  changed = listener
}
export const answered = () => changed()

export const approver = personField('#approver', {
  searching: () => t('Looking for the key of their mail service…'),
  find: findApprover,
  describe: async found => approverNote(found),
  changed: answered,
})
export const receiver = personField('#receiver', {
  searching: () => t('Checking who that is…'),
  find: findReceiver,
  describe: found => receiverNote(found, token(), shortKey),
  changed: answered,
})
export const people = personField('#people', {
  searching: () => t('Checking the list…'),
  find: text => readList(text, currency.value as Currency),
  changed: answered,
  describe: async found => [
    'success',
    t('People: {count}. In all: {amount}.', { count: String(found.length), amount: priced(totalOf(found)) }),
  ],
})
/** Who gets the money: a person or a list. */
export const payees = () => (form.many ? people : receiver)
/** Someone else approves, or the payer does. */
export const chosen = (who: 'me' | 'other') => get<HTMLInputElement>(`#who [value=${who}]`)

/** Who approves, from the address or from the sample. */
export const approves = (): Mailbox | undefined =>
  form.sample
    ? { email: form.sample.sender.toLowerCase(), keys: [{ name: form.sample.keyName, hash: keyHash(form.sample.modulus) }] }
    : approver.found()

/** Someone who would approve their own payment. It is allowed, but the payer has to know. */
export function approvesTheirs() {
  const [email, to] = [approves()?.email.toLowerCase(), receiver.found()]
  const paid = form.many ? (people.found() ?? []) : to && 'email' in to ? [to] : []
  return paid.find(person => person.email.toLowerCase() === email)?.email
}

export const token = () => TOKENS[currency.value as Currency]
/** An amount of the chosen currency, with its name. */
export const priced = (amount: bigint) => money(amount, { token: token() })
export const total = () =>
  form.many ? totalOf(people.found() ?? []) : rows().reduce((sum, { amount }) => sum + parseAmount(amount.value), 0n)

/** While the button works on something, it says what. */
export function busy(text?: string) {
  deposit.disabled = text !== undefined
  if (text) get('#deposit span').textContent = text
  else changed()
}
