import flight from '../../circuits/fixtures/flight.claim.json' with { type: 'json' }
import { encodeProof } from '../../circuits/lib/proof.ts'
import { unpack } from '../src/details'
import { circuitInput, isSimulated, nullifierOf, type SignedEmail } from '../src/mail'
import { aboutOf, purposeOf, reasonOf } from '../src/match'
import { claimantSignal, Failure, failureOf, Status, type EncodedProof } from '../src/stellar'
import { isWork } from '../src/trustless'
import { say } from '../src/words'
import { bytes, read, Refused, signedHeaders, TryLater } from './emails'
import { feeAccount, inTurn } from './fees'
import { tellNews, tellReceiver, toTell } from './letters'
import { queue } from './line'
import { outside } from './outside'
import { keepChoice, keptFor, log, save, type Entry, type Progress } from './store'

// The emails that move something in an escrow: each one is checked, waits its
// turn, gets its proof and goes to the contract.

export function reject(entry: Entry, email: SignedEmail, problem: string) {
  const about = aboutOf(email, unpack(entry.packed!)!)
  log(entry, about, `refused: ${problem}`)
  // An email that came before may have done it already.
  if ((entry.progress[about]?.state ?? 'failed') !== 'failed') return
  entry.progress[about] = { state: 'failed', problem }
  save(entry)
}

const MAX_WAITING = 50
export async function accept(entry: Entry, email: SignedEmail, raw: Uint8Array) {
  const { about, claimant } = await check(entry, email)
  if (!take(entry, about, raw)) return
  // The wallet may have arrived while the contract answered.
  if (claimant || entry.progress.wallet?.state === 'done') enqueue(entry, about)
  else hold(entry, about)
}
/** Goes in line without asking the contract first: it is asked when its turn comes. */
export function follow(entry: Entry, email: SignedEmail, raw: Uint8Array) {
  const about = aboutOf(email, unpack(entry.packed!)!)
  if (take(entry, about, raw)) enqueue(entry, about)
}
/** @returns false if one like it is already in line */
function take(entry: Entry, about: string, raw: Uint8Array) {
  const now = entry.progress[about]?.state
  if (now === 'queued' || now === 'proving') return false
  if (proofs.before({ entry, about, attempt: 1 }) > MAX_WAITING)
    throw new TryLater(say('Too many emails are waiting. Try again in a few minutes.'))
  entry.emails[about] = signedHeaders(raw)
  return true
}
function hold(entry: Entry, about: string) {
  entry.progress[about] = { state: 'held' }
  save(entry)
  log(entry, about, 'held until the receiver has a wallet for it')
}

/** What an email does in its escrow, and how. Asks the contract if it would accept it, before spending time on a proof. */
async function check(entry: Entry, email: SignedEmail) {
  const details = unpack(entry.packed!)!
  const record = await outside.readEscrow(entry.id).catch(() => {
    throw new TryLater(say('Stellar Testnet did not answer. Try again.'))
  })
  if (!record) throw new Error(say('Check that the link is complete, or ask the payer to copy it again.'))
  const { action, signer, claimant } = await purposeOf(email, details, record).catch((reason: Error) => {
    throw reason.message.startsWith('Stellar Testnet did not answer') ? new TryLater(reason.message) : new Refused(reason.message)
  })
  const choosing = 'wallet' in action
  const shown = { signer, nullifier: nullifierOf(email.signature), date: email.date }
  const job = { about: choosing ? 'wallet' : String(action.milestone), claimant, code: details.code, payer: record.escrow.payer }
  if (isWork(entry.id) && !choosing) {
    return {
      ...job,
      send: async (proof: EncodedProof) =>
        inTurn(async () => outside.approveWork(entry.id, action.milestone, shown, proof, await feeAccount())),
    }
  }
  const refuse = (failure?: Failure) => {
    throw new Refused(reasonOf(failure, choosing) ?? say('The contract did not accept this email.'))
  }
  try {
    await outside.checkEmail(entry.id, action, shown, flight.proof)
  } catch (reason) {
    const failure = failureOf(reason)
    if (failure === undefined) throw new TryLater(say('Stellar Testnet did not answer. Try again.'))
    if (failure !== Failure.NoWallet) refuse(failure)
    // The contract looks at the wallet before the date.
    if ('milestone' in action && email.sentAt < Number(record.created_at)) refuse(Failure.EmailTooEarly)
    if ('milestone' in action && email.sentAt >= Number(record.escrow.milestones[action.milestone].email_by)) refuse(Failure.EmailTooLate)
  }
  return {
    ...job,
    send: async (proof: EncodedProof) => inTurn(async () => outside.sendEmail(entry.id, action, shown, proof, await feeAccount())),
  }
}

type Work = { entry: Entry; about: string; attempt: number }
/** Nobody real waits for the people of the demo. */
const isDemo = ({ entry: { packed } }: Work) => !!packed && unpack(packed)!.approver.keys.some(isSimulated)
// One proof at a time: each one takes a gigabyte of memory for some seconds.
export const proofs = queue<Work>(finish, isDemo)
export function enqueue(entry: Entry, about: string, attempt = 1) {
  entry.progress[about] = { state: 'queued' }
  save(entry)
  proofs.add({ entry, about, attempt })
}
/** How the emails of an escrow are going, and how many go before the ones that wait. */
export const progressFor = (entry: Entry): Progress =>
  Object.fromEntries(
    Object.entries(entry.progress).map(([about, job]) => {
      const ahead = job.state === 'queued' ? proofs.ahead(other => other.entry === entry && other.about === about) : undefined
      return [about, ahead ? { ...job, ahead } : job]
    }),
  )

async function finish({ entry, about, attempt }: Work) {
  const start = Date.now()
  try {
    entry.progress[about] = { state: 'proving' }
    const email = await read(bytes(entry.emails[about]))
    const { claimant, code, payer, send } = await check(entry, email)
    if (!claimant) return hold(entry, about)
    const { proof } = await outside.prove(circuitInput(email, await claimantSignal(claimant), code))
    const transaction = await send(encodeProof(proof))
    if (about === 'wallet') keepChoice(email, entry.emails[about], payer)
    entry.progress[about] = { state: 'done', transaction }
    delete entry.emails[about]
    log(entry, about, `done in ${((Date.now() - start) / 1000).toFixed(1)} s`)
    await settle(entry, about)
  } catch (reason) {
    // The numbers of Trustless Work mean something else. If it said no, the next attempt finds out why.
    const problem =
      reason instanceof Refused ? reason.message : isWork(entry.id) ? undefined : reasonOf(failureOf(reason), about === 'wallet')
    const text = reason instanceof Error ? reason.message.slice(0, 200) : String(reason)
    log(entry, about, `attempt ${attempt} failed: ${problem ?? text.replace(/\S+@\S+/g, '(address)')}`)
    if (!problem && attempt < 4) {
      entry.progress[about] = { state: 'queued' }
      setTimeout(() => enqueue(entry, about, attempt + 1), attempt * 10_000)
    } else {
      entry.progress[about] = { state: 'failed', problem: problem ?? say('Postpaid could not finish. Send the email again.') }
      delete entry.emails[about]
    }
  }
  save(entry)
}

/** What follows from an email that did its work. */
async function settle(entry: Entry, about: string) {
  if (about === 'wallet') {
    void tellReceiver(entry, 'ready')
    return releaseHeld(entry)
  }
  void tellNews(keptFor(entry))
  await forget(entry)
}

/** Deletes the private part of an escrow that has nothing left to pay. */
export async function forget(entry: Entry) {
  const record = await outside.readEscrow(entry.id).catch(() => undefined)
  if (!record) return
  const now = BigInt(Math.floor(Date.now() / 1000))
  const { milestones } = record.escrow
  if (record.outcomes.some(({ status }, index) => status === Status.Open && now < milestones[index].refund_from)) return
  // Whoever wants the news reads the last ones before this is forgotten, unless their mail service does not take them.
  if (toTell.has(entry) && record.outcomes.some(({ at }) => now - at < 2n * 86_400n)) return
  delete entry.packed
  delete entry.news
  entry.emails = {}
}

export const heldIn = ({ progress }: Entry) => Object.keys(progress).filter(about => progress[about].state === 'held')
function releaseHeld(entry: Entry) {
  for (const about of heldIn(entry)) enqueue(entry, about)
}
/** Reads the email again: did its receiver get a wallet for the money? */
export const isReady = async (entry: Entry, about: string) =>
  (await check(entry, await read(bytes(entry.emails[about])))).claimant !== undefined
