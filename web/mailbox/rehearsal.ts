import flight from '../../circuits/fixtures/flight.claim.json' with { type: 'json' }
import flightEmail from '../../circuits/fixtures/flight.eml?raw'
import { circuitInput, readEmail } from '../src/mail'
import { claimantSignal } from '../src/stellar'
import { bytes } from './emails'
import { prove } from './prover'

/** Proves an example. A mailbox that cannot do it must not take emails. */
export async function rehearse() {
  const email = await readEmail(bytes(flightEmail.replace(/\r?\n/g, '\r\n')))
  await prove(circuitInput(email, await claimantSignal(flight.claimant), BigInt(flight.code)))
}
