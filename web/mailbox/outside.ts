import { Server } from '@stellar/stellar-sdk/rpc'
import { checkEmail, extendLife, getEscrows, lifeOf, NETWORK, sendEmail, writeDown } from '../src/stellar'
import { approveWork, readEscrow } from '../src/trustless'
import { prove } from './prover'

/** Testnet gives money to a new account. */
async function openAccount(address: string) {
  const server = new Server(NETWORK.rpcUrl)
  await server.getAccount(address).catch(() => server.fundAddress(address))
}

/**
 * What the mailbox asks of others: Stellar, and the program that makes the
 * proofs. All of it goes through here, so the tests can answer for them.
 */
export const outside = { openAccount, readEscrow, getEscrows, checkEmail, sendEmail, approveWork, writeDown, lifeOf, extendLife, prove }
