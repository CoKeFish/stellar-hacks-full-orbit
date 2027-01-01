import { keepDraft, readDraft } from './dom'
import { approver, chosen, currency, deposit, form, name, people, receiver } from './form'
import { rewriteMilestones, writtenMilestones } from './milestones'

// What the payer wrote, kept in this tab until they pay: a reload erases nothing.

/** The link that filled in the form, to do it only once. */
let filled: string | undefined
export const isFilled = (answers: string) => answers === filled
export const setFilled = (answers?: string) => {
  filled = answers ?? filled
}

/** Which form is open. The answers of one are not for another. */
export const kindOf = () => [form.demo, form.alone, form.many].join()
const written = () => ({
  kind: kindOf(),
  filled,
  stage: form.stage,
  reached: form.reached,
  me: chosen('me').checked,
  name: name.value,
  currency: currency.value,
  receiver: receiver.input.value,
  approver: approver.input.value,
  people: people.input.value,
  milestones: writtenMilestones(),
})
export type Draft = ReturnType<typeof written>

/** An email of the approver is not kept, nor what was written after it. While it pays, nothing is. */
export function keep() {
  if (!form.sample && !deposit.disabled) keepDraft(written())
}
/** The draft of the form that is open, unless a link asks for something else. */
export function draftFor(answers?: string) {
  const draft = readDraft<Draft>()
  return draft?.kind === kindOf() && (answers === undefined || answers === draft.filled) ? draft : undefined
}
export function rewrite(draft: Draft) {
  keepDraft(draft) // until the payer writes something else
  chosen(draft.me ? 'me' : 'other').checked = true
  name.value = draft.name
  currency.value = draft.currency
  for (const [field, text] of [
    [receiver, draft.receiver],
    [approver, draft.approver],
    [people, draft.people],
  ] as const)
    field.input.value = text
  rewriteMilestones(draft.milestones)
}
