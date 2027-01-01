import { encodeProof } from '../../circuits/lib/proof.ts'
import { get } from './dom'
import { circuitInput, type SignedEmail } from './mail'
import { prove } from './prover'
import { claimantSignal, type EncodedProof, type Shown } from './stellar'

// What every proof shares: one at a time, and a list that shows how far it is.

/** The escrow whose proof is being made. */
let current: string | undefined
export const working = () => current
export function setWorking(id?: string) {
  current = id
  get<HTMLButtonElement>('#language').disabled = !!id
}
// Closing the page in the middle loses the proof, not the money.
addEventListener('beforeunload', event => {
  if (current) event.preventDefault()
})

export function step(list: HTMLElement, index: number) {
  if (index === 0) list.querySelector('progress')!.removeAttribute('value')
  for (const [i, item] of [...list.children].entries()) {
    item.setAttribute('data-state', i < index ? 'done' : i === index ? 'current' : '')
    if (i === index) item.setAttribute('aria-current', 'step')
    else item.removeAttribute('aria-current')
  }
}

/** Proves an email of an escrow for one wallet: the second and third steps of the list. */
export async function proveEmail(
  email: SignedEmail,
  wallet: string,
  code: bigint,
  list: HTMLElement,
): Promise<{ shown: Shown; proof: EncodedProof }> {
  step(list, 1)
  const progress = list.querySelector('progress')!
  const { proof, publicSignals } = await prove(circuitInput(email, await claimantSignal(wallet), code), state => {
    if (state.step === 'prove') return step(list, 2)
    progress.value = state.done / state.total
    progress.textContent = `${Math.round((100 * state.done) / state.total)}%`
  })
  step(list, 3)
  return { shown: { nullifier: BigInt(publicSignals[0]), signer: BigInt(publicSignals[1]), date: email.date }, proof: encodeProof(proof) }
}
