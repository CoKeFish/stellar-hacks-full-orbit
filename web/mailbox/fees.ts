import { Keypair } from '@stellar/stellar-sdk/base'
import { Server } from '@stellar/stellar-sdk/rpc'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { extendLife, lifeOf, NETWORK, type Wallet } from '../src/stellar'
import { placesOf } from '../src/trustless'
import { line } from './line'
import { DATA, type Entry } from './store'

// What the mailbox pays for on Stellar, always with the same account.

/** A testnet account that only pays the network fees. Made here, and never leaves this disk. */
let fees: Promise<Keypair> | undefined
export const feeKeys = () => (fees ??= (async () => {
  const path = join(DATA, 'fee-account')
  if (!existsSync(path)) writeFileSync(path, Keypair.random().secret(), { mode: 0o600 })
  const keypair = Keypair.fromSecret(readFileSync(path, 'utf8'))
  const server = new Server(NETWORK.rpcUrl)
  await server.getAccount(keypair.publicKey()).catch(() => server.fundAddress(keypair.publicKey()))
  return keypair
})().catch(reason => { fees = undefined; throw reason }))
export const feeAccount = async (): Promise<Wallet> => {
  const keypair = await feeKeys()
  return { address: keypair.publicKey(), signTransaction: keypair }
}
/** The transactions of an account have an order. */
export const inTurn = line()

const LEDGERS_A_DAY = 17_280
/** Stellar puts away what nobody pays to keep. One that it already put away comes back when someone uses it. */
export const isShort = (left: number) => left > 0 && left < 15 * LEDGERS_A_DAY
/** A new escrow lasts a week there, and a refund can come later than that. This keeps the ones that are open. */
export async function keepAlive(open: Entry[]) {
  const places = open.flatMap(({ id }) => placesOf(id))
  for (let first = 0; first < places.length; first += 20) {
    const short = (await lifeOf(places.slice(first, first + 20))).filter(({ left }) => isShort(left)).map(({ key }) => key)
    if (!short.length) continue
    const transaction = await inTurn(async () => extendLife(short, 60 * LEDGERS_A_DAY, await feeKeys()))
    console.log(`${short.length} records of open escrows stay on Stellar 60 days more: ${transaction}`)
  }
}
