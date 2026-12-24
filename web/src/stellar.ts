import { Address, Keypair, Networks, StrKey, xdr } from '@stellar/stellar-sdk/base'
import { Client, type AssembledTransaction, type ClientOptions } from '@stellar/stellar-sdk/contract'
import { Server } from '@stellar/stellar-sdk/rpc'
import deployment from '../../deployments/testnet.json'

const RPC = 'https://soroban-testnet.stellar.org'
const NETWORK = { rpcUrl: RPC, networkPassphrase: Networks.TESTNET, contractId: deployment.contract }
/** The contract that wraps XLM on testnet. */
export const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'

export type Milestone = {
  amount: bigint
  /** Fingerprint of the subject, as everything that identifies people: see details.ts. */
  subject: bigint
  email_by: bigint
  refund_from: bigint
}
export type Receiver = { tag: 'Wallet', values: [string] } | { tag: 'Email', values: [signers: bigint[]] }
export type Escrow = {
  payer: string
  receiver: Receiver
  token: string
  approver: bigint[]
  milestones: Milestone[]
}
/** As the contract has it. An escrow has at least one milestone. */
export const MAX_MILESTONES = 20
export const enum Status { Open, Paid, Refunded }
export type Outcome = { status: Status, at: bigint }
/** The wallet is missing while a receiver who goes by email has not named one. */
export type Record = { escrow: Escrow, created_at: bigint, wallet?: string, named_at: bigint, outcomes: Outcome[] }
type Email = { signer: bigint, nullifier: bigint, date: Uint8Array, proof: { a: Uint8Array, b: Uint8Array, c: Uint8Array } }

type Call<Args, Result> = (args: Args) => Promise<AssembledTransaction<{ unwrap(): Result }>>
type Contract = Client & {
  deposit: Call<{ escrow: Escrow }, Uint8Array>
  set_wallet: Call<{ id: Uint8Array, wallet: string, email: Email }, void>
  release: Call<{ id: Uint8Array, milestone: number, email: Email }, void>
  refund: Call<{ id: Uint8Array, milestone: number }, void>
  get: Call<{ id: Uint8Array }, Record>
}

/** Numbers of the contract's Error enum that the app reacts to. */
export const enum Failure { NotFound = 1, Closed = 3, Expired = 4, NotExpired = 5, EmailAlreadyUsed = 11, InvalidProof = 12, EmailTooEarly = 14, EmailTooLate = 15, NoWallet = 18, UnknownSigner = 19 }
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

async function send<T>(call: Promise<AssembledTransaction<{ unwrap(): T }>>, before?: (result: T) => void) {
  const { transaction, result } = await simulated(call)
  before?.(result)
  const sent = await transaction.signAndSend()
  return { result: sent.result.unwrap(), transaction: sent.sendTransactionResponse!.hash }
}

export async function getEscrow(id: string): Promise<Record | undefined> {
  try {
    return (await simulated((await contract()).get({ id: fromHex(id) }))).result
  } catch (reason) {
    if (failureOf(reason) === Failure.NotFound) return undefined
    throw reason
  }
}

/** @param before gets the id when the contract accepts the escrow, before any money moves */
export async function depositEscrow(escrow: Omit<Escrow, 'payer' | 'token'>, wallet: Wallet, before: (id: string) => void) {
  const client = await connect(wallet)
  await send(client.deposit({ escrow: { ...escrow, payer: wallet.address, token: XLM } }), id => before(toHex(id)))
}

export type EncodedProof = { a: string, b: string, c: string }
/** What a proof says about an email in the open. */
export type Shown = { signer: bigint, nullifier: bigint, date: string }
const emailArg = ({ date, ...shown }: Shown, { a, b, c }: EncodedProof): Email =>
  ({ ...shown, date: new TextEncoder().encode(date), proof: { a: fromHex(a), b: fromHex(b), c: fromHex(c) } })

/** The contract looks at the proof last, so a valid proof of something else gets every other answer. */
async function rejectedOnlyByProof(call: Promise<AssembledTransaction<{ unwrap(): void }>>) {
  try {
    await simulated(call)
  } catch (reason) {
    if (failureOf(reason) !== Failure.InvalidProof) throw reason
  }
}

/** What an email does in an escrow: name the wallet of the receiver, or release a milestone. */
export type Action = { wallet: string } | { milestone: number }
const callFor = async (client: Promise<Contract>, id: string, action: Action, shown: Shown, proof: EncodedProof) => {
  const args = { id: fromHex(id), email: emailArg(shown, proof) }
  return 'wallet' in action ? (await client).set_wallet({ ...args, ...action }) : (await client).release({ ...args, ...action })
}

/** Asks the contract if it could still accept this email, before spending time on a proof. */
export const checkEmail = (id: string, action: Action, shown: Shown, anyProof: EncodedProof) =>
  rejectedOnlyByProof(callFor(contract(), id, action, shown, anyProof))

export async function sendEmail(id: string, action: Action, shown: Shown, proof: EncodedProof, wallet: Wallet) {
  return (await send(callFor(connect(wallet), id, action, shown, proof))).transaction
}

export async function refundMilestone(id: string, milestone: number, wallet: Wallet) {
  return (await send((await connect(wallet)).refund({ id: fromHex(id), milestone }))).transaction
}

/** Can it hold money? An account has to exist first, and a contract always can. */
export async function isAccount(address: string) {
  if (StrKey.isValidContract(address)) return true
  // getAccount also says "not found" when the network does not answer.
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }))
  return (await new Server(RPC).getLedgerEntries(key)).entries.length > 0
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
/** Pays the network fee of releases and refunds, so nobody needs a wallet for them. */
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
