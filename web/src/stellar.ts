import { Address, Keypair, Networks, StrKey } from '@stellar/stellar-sdk/base'
import { Client, type AssembledTransaction, type ClientOptions } from '@stellar/stellar-sdk/contract'
import { Server } from '@stellar/stellar-sdk/rpc'
import deployment from '../../deployments/testnet.json'

const RPC = 'https://soroban-testnet.stellar.org'
const NETWORK = { rpcUrl: RPC, networkPassphrase: Networks.TESTNET, contractId: deployment.contract }
/** The contract that wraps XLM on testnet. */
export const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'

export type Milestone = {
  amount: bigint
  subject: Uint8Array
  email_by: bigint
  claim_by: bigint
}
export type Payment = {
  payer: string
  holder: string
  token: string
  name: string
  sender: Uint8Array
  key_name: string
  sender_key_hash: bigint
  milestones: Milestone[]
}
/** As the contract has it. A payment has at least one milestone. */
export const MAX_MILESTONES = 20
export const enum Status { Open, Paid, Refunded }
export type Outcome = { status: Status, at: bigint }
export type Record = { payment: Payment, created_at: bigint, outcomes: Outcome[] }
type Proof = { a: Uint8Array, b: Uint8Array, c: Uint8Array }

type Call<Args, Result> = (args: Args) => Promise<AssembledTransaction<{ unwrap(): Result }>>
type Contract = Client & {
  create: Call<{ payment: Payment }, Uint8Array>
  claim: Call<{ id: Uint8Array, milestone: number, nullifier: bigint, date: Uint8Array, proof: Proof }, void>
  refund: Call<{ id: Uint8Array, milestone: number }, void>
  get: Call<{ id: Uint8Array }, Record>
}

/** Numbers of the contract's Error enum that the app reacts to. */
export const enum Failure { NotFound = 1, Closed = 3, Expired = 4, NotExpired = 5, EmailAlreadyUsed = 11, InvalidProof = 12, EmailTooEarly = 14, EmailTooLate = 15 }
export const failureOf = (reason: unknown) => {
  const code = String(reason).match(/Error\(Contract, #(\d+)\)/)?.[1]
  return code ? Number(code) as Failure : undefined
}

export type Wallet = Pick<ClientOptions, 'signTransaction'> & { name: string, address: string }

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], byte => parseInt(byte, 16))
const toHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
export const isAddress = (text: string) => StrKey.isValidEd25519PublicKey(text) || StrKey.isValidContract(text)

let reader: Promise<Contract> | undefined
const connect = (wallet?: Wallet) => Client.from<Contract>({ ...NETWORK, publicKey: wallet?.address, signTransaction: wallet?.signTransaction }) as Promise<Contract>
const contract = () => (reader ??= connect().catch(reason => { reader = undefined; throw reason }))

/** Runs a call without sending it, and fails if the contract would reject it. */
async function simulated<T>(call: Promise<AssembledTransaction<{ unwrap(): T }>>) {
  const transaction = await call
  if (transaction.simulation && 'error' in transaction.simulation) throw new Error(transaction.simulation.error)
  return { transaction, result: transaction.result.unwrap() }
}

async function send<T>(call: Promise<AssembledTransaction<{ unwrap(): T }>>) {
  const { transaction } = await simulated(call)
  const sent = await transaction.signAndSend()
  return { result: sent.result.unwrap(), transaction: sent.sendTransactionResponse!.hash }
}

export async function getPayment(id: string): Promise<Record | undefined> {
  try {
    return (await simulated((await contract()).get({ id: fromHex(id) }))).result
  } catch (reason) {
    if (failureOf(reason) === Failure.NotFound) return undefined
    throw reason
  }
}

export async function createPayment(payment: Omit<Payment, 'payer' | 'token'>, wallet: Wallet) {
  const client = await connect(wallet)
  const { result, transaction } = await send(client.create({ payment: { ...payment, payer: wallet.address, token: XLM } }))
  return { id: toHex(result), transaction }
}

export type EncodedProof = { a: string, b: string, c: string }
/** What a claim says about the email in the open. */
export type Shown = { nullifier: bigint, date: string }
const claimArgs = (id: string, milestone: number, { nullifier, date }: Shown, proof: EncodedProof) =>
  ({ id: fromHex(id), milestone, nullifier, date: new TextEncoder().encode(date), proof: { a: fromHex(proof.a), b: fromHex(proof.b), c: fromHex(proof.c) } })

/**
 * Asks the contract if this email could still release the milestone, before
 * spending time on a proof. The contract looks at the proof last, so a valid
 * proof of something else gets every other answer.
 */
export async function checkEmail(id: string, milestone: number, shown: Shown, anyProof: EncodedProof) {
  try {
    await simulated((await contract()).claim(claimArgs(id, milestone, shown, anyProof)))
  } catch (reason) {
    if (failureOf(reason) !== Failure.InvalidProof) throw reason
  }
}

export async function claimMilestone(id: string, milestone: number, shown: Shown, proof: EncodedProof, wallet: Wallet) {
  return (await send((await connect(wallet)).claim(claimArgs(id, milestone, shown, proof)))).transaction
}

export async function refundMilestone(id: string, milestone: number, wallet: Wallet) {
  return (await send((await connect(wallet)).refund({ id: fromHex(id), milestone }))).transaction
}

/** Binds a proof to an address, as claimant_signal does in the contract. */
export async function claimantSignal(address: string) {
  const xdr = Uint8Array.from(new Address(address).toScVal().toXDR())
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', xdr))
  return BigInt('0x' + toHex(hash.subarray(0, 31)))
}

/** A testnet account kept in this browser. It never holds real money. */
async function browserAccount(name: string, store: string): Promise<Wallet> {
  let secret = localStorage.getItem(store)
  if (!secret) {
    const created = Keypair.random()
    await new Server(RPC).fundAddress(created.publicKey())
    secret = created.secret()
    localStorage.setItem(store, secret)
  }
  const keypair = Keypair.fromSecret(secret)
  return { name, address: keypair.publicKey(), signTransaction: keypair }
}
export const testWallet = () => browserAccount('Test wallet', 'postpaid:test-wallet')
export const hasTestWallet = () => localStorage.getItem('postpaid:test-wallet') !== null
/** Pays the network fee of claims and refunds, so nobody needs a wallet for them. */
export const feeAccount = () => browserAccount('Fees', 'postpaid:fee-account')

export async function varial(): Promise<Wallet> {
  const { isConnected, requestAccess, signTransaction } = (await import('@stellar/varial-sdk')).default
  if (!(await isConnected()).isConnected) throw new Error('Varial is not installed in this browser. Install it, or use the test wallet.')
  const { address, error } = await requestAccess()
  if (error || !address) throw new Error('Varial did not share an address. Unlock it and try again.')
  return {
    name: 'Varial', address,
    signTransaction: async xdr => {
      const signed = await signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address })
      if (signed.error) throw new Error('Varial did not sign. Check that it is set to Testnet and try again.')
      return signed
    },
  }
}
