import { signerOf, subjectHash, type Details, type Person } from './details'
import { domainIn } from './group'
import { decodeWords, domainOf, isSimulated, keyHash, publishedKeys, walletIn, type SignedEmail } from './mail'
import { obstacle } from './money'
import { subjectsOf, type Work } from './trustless'
import { Failure, isAddress, Status, type Action, type Record } from './stellar'
import { say } from './words'

// What an email means for an escrow. The pages and the mailbox share it, and
// the contract checks it again: here it only saves time and explains the reason.

/** Anyone can write a link. This one is about this escrow only if its fingerprints are the same. */
export function fits({ subjects, code, approver, receiver, key }: Details, { escrow, work }: Record) {
  const { milestones, receiver: { tag } } = escrow
  if (subjects.length !== milestones.length || (tag === 'Email') !== !!receiver) return false
  if (!work) return milestones.every(({ subject }, index) => subjectHash(subjects[index], code) === subject)
  return key !== undefined && escrow.approver.includes(signerOf(approver.email, key, code))
    && subjectsOf(work.id, milestones.length).every((subject, index) => subject === subjects[index])
}

export const signersOf = ({ escrow: { approver, receiver } }: Record) =>
  ({ approver, receiver: receiver.tag === 'Email' ? receiver.values[0] : [] })
/** The published keys with which a person can sign for this escrow. */
export const keysIn = async ({ email, keys }: Person, signers: bigint[], code: bigint) =>
  (await publishedKeys(keys)).filter(({ hash }) => signers.includes(signerOf(email, hash, code)))

/**
 * The mail service that signed the approval of an escrow that was paid. The
 * person in the link is the one of the escrow only if their fingerprint is
 * there, and the contract only pays with an email that this key signed. Nothing
 * if the service does not publish that key any more, or if nobody sent an email.
 */
export async function whoSigned({ approver, code }: Details, record: Record) {
  if (approver.keys.some(isSimulated) || !record.outcomes.some(({ status }) => status === Status.Paid)) return undefined
  const [key] = await keysIn(approver, signersOf(record).approver, code)
  return key && domainOf(key.name)
}

/**
 * Did the mail service of its address sign this email? Any other domain can sign
 * one that says that it comes from anyone. In an escrow, the contract knows which
 * key signs for each person, so this is for the emails that are not about one.
 */
export function isFromItsDomain({ sender, keyName }: SignedEmail) {
  const [address, signer] = [domainIn(sender.toLowerCase()), domainOf(keyName)]
  return address === signer || address.endsWith(`.${signer}`)
}

/** The wallet that an email names, unless the escrow waits for that very subject. */
const walletNamed = ({ subject }: SignedEmail, { subjects }: Details) => subjects.includes(subject) ? undefined : walletIn(subject)

/** Is this email from someone in the escrow, about something that it waits for? */
export function concerns(email: SignedEmail, details: Details) {
  const from = email.sender.toLowerCase()
  return walletNamed(email, details) !== undefined ? details.receiver?.email === from
    : details.approver.email === from && details.subjects.includes(email.subject)
}

/** What it is about there: the wallet, or one of the milestones. */
export const aboutOf = (email: SignedEmail, details: Details) =>
  walletNamed(email, details) !== undefined ? 'wallet' : String(details.subjects.indexOf(email.subject))

/** Then nobody can release it: the resolver of the escrow divides the money. */
export const isDisputed = ({ milestones }: Work, milestone: number) => {
  const { is_disputed, resolved } = milestones[milestone].dispute
  return is_disputed || resolved
}

export type Purpose = {
  action: Action
  signer: bigint
  /**
   * The address that the proof is for: the wallet that gets paid, or the escrow
   * of Trustless Work. Missing for an approval that arrives before the receiver
   * has a wallet that can take the money.
   */
  claimant?: string
}

/** What an email does in an escrow. Fails with the reason if it does nothing. */
export async function purposeOf(email: SignedEmail, details: Details, record: Record): Promise<Purpose> {
  if (email.unprovable) throw new Error(email.unprovable)
  const { approver, receiver, subjects, code } = details
  const named = walletNamed(email, details)
  if (named !== undefined && !receiver) throw new Error(say('The payer already wrote the wallet of this escrow, and nobody can change it.'))
  const expected = named === undefined ? approver.email : receiver!.email
  if (email.sender.toLowerCase() !== expected) {
    throw new Error(say('This email is from {actual}. The escrow needs one from {expected}.', { actual: email.sender, expected }))
  }
  const signer = signerOf(email.sender, keyHash(email.modulus), code)
  const signers = signersOf(record)
  if (!(named === undefined ? signers.approver : signers.receiver).includes(signer)) {
    throw new Error(say('Its mail service signed it with a different key than the ones in this escrow. Ask the payer for a new one.'))
  }
  if (named !== undefined) {
    // The email decides, not the page: whoever has it can finish this for its owner.
    if (!isAddress(named)) throw new Error(say('Its subject has to be exactly the one that the page wrote.'))
    const problem = await obstacle(named, record.escrow.token)
    if (problem) throw new Error(problem)
    return { action: { wallet: named }, signer, claimant: named }
  }
  const milestone = subjects.indexOf(email.subject)
  if (milestone < 0) {
    const waiting = subjects.filter((_, index) => record.outcomes[index].status === Status.Open).map(subject => `“${decodeWords(subject)}”`)
    throw new Error(say('Its subject is “{actual}”. The escrow waits for {subjects}.', { actual: decodeWords(email.subject), subjects: waiting.join(', ') }))
  }
  const { work, escrow } = record
  if (work) {
    // Trustless Work has the last word, but it does not explain itself to people.
    if (record.outcomes[milestone].status !== Status.Open) throw new Error(say('This milestone was already paid or refunded.'))
    if (isDisputed(work, milestone)) throw new Error(say('This milestone is in dispute in Trustless Work.'))
    if (work.balance < escrow.milestones[milestone].amount) throw new Error(say('The escrow does not have the money of this milestone yet. Try again after the deposit.'))
  }
  const wallet = work ? work.milestones[milestone].receiver : record.wallet
  const ready = wallet && !(await obstacle(wallet, escrow.token))
  return { action: { milestone }, signer, claimant: ready ? work?.id ?? wallet : undefined }
}

/** Why the contract said no, or undefined if the reason is another one. */
export function reasonOf(failure?: Failure, choosing = false) {
  switch (failure) {
    case Failure.Closed: return say('This milestone was already paid or refunded.')
    case Failure.Expired: return say('The time to use the email has passed.')
    case Failure.NotExpired: return say('The receiver still has time to get it.')
    case Failure.EmailTooEarly: return choosing ? say('A more recent email already chose the wallet.') : say('This email was sent before the deposit. It needs a newer one.')
    case Failure.EmailTooLate: return choosing ? say('The date of this email is in the future. Check the clock of the computer that sent it.') : say('This email was sent after its last day.')
    case Failure.NoWallet: return say('The receiver has not chosen a wallet yet.')
    case Failure.EmailAlreadyUsed: return say('This email already released another milestone from the same payer. Each email works once.')
  }
}
