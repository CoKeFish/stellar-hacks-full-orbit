import {
  Address,
  Keypair,
  Memo,
  Networks,
  Operation,
  scValToNative,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk/base'
import { AssembledTransaction, Client, type SignTransaction } from '@stellar/stellar-sdk/contract'
import { Server, type Api } from '@stellar/stellar-sdk/rpc'
import deployment from '../../deployments/testnet.json' with { type: 'json' }
import type { Work } from './trustless'

export const NETWORK = { rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET }

export type Milestone = {
  amount: bigint
  /** Fingerprint of the subject, as everything that identifies people: see details.ts. */
  subject: bigint
  email_by: bigint
  refund_from: bigint
}
export type Receiver = { tag: 'Wallet'; values: [string] } | { tag: 'Email'; values: [signers: bigint[]] }
export type Escrow = {
  payer: string
  receiver: Receiver
  token: string
  approver: bigint[]
  milestones: Milestone[]
}
/** As the contract has it. An escrow has at least one milestone. */
export const MAX_MILESTONES = 20
export const enum Status {
  Open,
  Paid,
  Refunded,
}
export type Outcome = { status: Status; at: bigint }
/** The wallet is missing while a receiver who goes by email has not named one. */
export type Record = {
  escrow: Escrow
  created_at: bigint
  wallet?: string
  named_at: bigint
  outcomes: Outcome[]
  /** Only for an escrow of Trustless Work. */
  work?: Work
}
export type Email = { signer: bigint; nullifier: bigint; date: Uint8Array; proof: { a: Uint8Array; b: Uint8Array; c: Uint8Array } }

export type Call<Args, Result> = (args: Args) => Promise<AssembledTransaction<Result>>
export type Fallible<T> = { unwrap(): T }
type Contract = Client & {
  deposit: Call<{ escrow: Escrow }, Fallible<Uint8Array>>
  set_wallet: Call<{ id: Uint8Array; wallet: string; email: Email }, Fallible<void>>
  release: Call<{ id: Uint8Array; milestone: number; email: Email }, Fallible<void>>
  refund: Call<{ id: Uint8Array; milestone: number }, Fallible<void>>
  get: Call<{ id: Uint8Array }, Fallible<Record>>
}

/** Numbers of the contract's Error enum that the app reacts to. */
export const enum Failure {
  NotFound = 1,
  Closed = 3,
  Expired = 4,
  NotExpired = 5,
  EmailAlreadyUsed = 11,
  InvalidProof = 12,
  EmailTooEarly = 14,
  EmailTooLate = 15,
  NoWallet = 18,
  UnknownSigner = 19,
}
export const failureOf = (reason: unknown) => {
  const code = String(reason).match(/Error\(Contract, #(\d+)\)/)?.[1]
  return code ? (Number(code) as Failure) : undefined
}

export type Wallet = {
  address: string
  signTransaction: Keypair | SignTransaction
  /** Only for a wallet that is a contract, which cannot send transactions or pay for them. */
  contract?: {
    /** The account that does it. It cannot touch the money of the wallet. */
    sender: string
    /** Signs what the transaction does in the name of the wallet. */
    authorize(transaction: AssembledTransaction<unknown>): Promise<unknown>
  }
}

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], byte => parseInt(byte, 16))
const toHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
export const isAddress = (text: string) => StrKey.isValidEd25519PublicKey(text) || StrKey.isValidContract(text)

export const connect = <Kind extends Client>(contractId: string, wallet?: Wallet) =>
  Client.from<Kind>({
    ...NETWORK,
    contractId,
    publicKey: wallet?.contract?.sender ?? wallet?.address,
    signTransaction: wallet?.signTransaction,
  }) as Promise<Kind>
const postpaid = (wallet: Wallet) => connect<Contract>(deployment.contract, wallet)
let reader: Promise<Contract> | undefined
const contract = () =>
  (reader ??= connect<Contract>(deployment.contract).catch(reason => {
    reader = undefined
    throw reason
  }))

/** Runs a call without sending it, and fails if the network would reject it. */
export async function simulated<Result>(call: Promise<AssembledTransaction<Result>>) {
  const transaction = await call
  if (transaction.simulation && 'error' in transaction.simulation) throw new Error(transaction.simulation.error)
  return transaction
}

/** Sends a call and waits until the network accepts it. */
export async function send<Result>(call: Promise<AssembledTransaction<Result>>, wallet: Wallet, before?: (result: Result) => void) {
  const transaction = await simulated(call)
  before?.(transaction.result)
  if (wallet.contract) {
    await wallet.contract.authorize(transaction)
    await simulated(transaction.simulate()) // the cost now includes checking that signature
  }
  const sent = await transaction.signAndSend()
  void sent.result // fails if the transaction did
  const { txHash, ledger } = sent.getTransactionResponse as Api.GetSuccessfulTransactionResponse
  return { hash: txHash, ledger }
}

/** Undefined if there is none, also when the id is not whole. */
export async function getEscrow(id: string): Promise<Record | undefined> {
  if (!/^[0-9a-f]{64}$/.test(id)) return undefined
  try {
    return (await simulated((await contract()).get({ id: fromHex(id) }))).result.unwrap()
  } catch (reason) {
    if (failureOf(reason) === Failure.NotFound) return undefined
    throw reason
  }
}

/** The place where a contract keeps something that lasts. */
export const placeOf = (contract: string, kind: string, value: xdr.ScVal) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      durability: xdr.ContractDataDurability.persistent,
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]),
    }),
  )
export const placeOfEscrow = (id: string) => placeOf(deployment.contract, 'Escrow', xdr.ScVal.scvBytes(fromHex(id)))

/** The network answers for 200 entries in one question. */
const MAX_ASKED = 200
/**
 * Many at once, in the same order. Reads what the contract stores instead of
 * calling it, so all the escrows of a group are one question to the network.
 */
export async function getEscrows(ids: string[]): Promise<(Record | undefined)[]> {
  if (ids.length > MAX_ASKED) return [...(await getEscrows(ids.slice(0, MAX_ASKED))), ...(await getEscrows(ids.slice(MAX_ASKED)))]
  const { entries } = await new Server(NETWORK.rpcUrl).getLedgerEntries(...ids.map(placeOfEscrow))
  const found = new Map(
    entries.flatMap(({ val }) => {
      if (val.type !== 'contractData') return []
      const [, id] = scValToNative(val.contractData.key) as [string, Uint8Array]
      const { escrow, wallet, ...record } = scValToNative(val.contractData.val)
      const [tag, value] = escrow.receiver
      return [[toHex(id), { ...record, escrow: { ...escrow, receiver: { tag, values: [value] } }, wallet: wallet ?? undefined } as Record]]
    }),
  )
  // The network puts away what nobody used for a week. The contract still finds it.
  return Promise.all(ids.map(async id => found.get(id) ?? getEscrow(id)))
}

/** @param before gets the id when the contract accepts the escrow, before any money moves */
export async function depositEscrow(escrow: Omit<Escrow, 'payer'>, wallet: Wallet, before: (id: string) => void) {
  const client = await postpaid(wallet)
  return (await send(client.deposit({ escrow: { ...escrow, payer: wallet.address } }), wallet, id => before(toHex(id.unwrap())))).hash
}

/** Opens many escrows with one signature: all of them or none. See contracts/together. */
type Together = Client & { deposit: Call<{ payer: string; escrows: xdr.ScVal[] }, Uint8Array[]> }
/** @param before gets the ids, in the same order, before any money moves */
export async function depositTogether(escrows: Omit<Escrow, 'payer'>[], wallet: Wallet, before: (ids: string[]) => void) {
  const [{ spec }, together] = await Promise.all([contract(), connect<Together>(deployment.together, wallet)])
  const values = escrows.map(escrow => spec.funcArgsToScVals('deposit', { escrow: { ...escrow, payer: wallet.address } })[0])
  return (await send(together.deposit({ payer: wallet.address, escrows: values }), wallet, ids => before(ids.map(toHex)))).hash
}

export type EncodedProof = { a: string; b: string; c: string }
/** What a proof says about an email in the open. */
export type Shown = { signer: bigint; nullifier: bigint; date: string }
export const emailArg = ({ date, ...shown }: Shown, { a, b, c }: EncodedProof): Email => ({
  ...shown,
  date: new TextEncoder().encode(date),
  proof: { a: fromHex(a), b: fromHex(b), c: fromHex(c) },
})

/** The contract looks at the proof last, so a valid proof of something else gets every other answer. */
async function rejectedOnlyByProof(call: Promise<AssembledTransaction<unknown>>) {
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

export const sendEmail = async (id: string, action: Action, shown: Shown, proof: EncodedProof, wallet: Wallet) =>
  (await send(callFor(postpaid(wallet), id, action, shown, proof), wallet)).hash

export const refundMilestone = async (id: string, milestone: number, wallet: Wallet) =>
  (await send((await postpaid(wallet)).refund({ id: fromHex(id), milestone }), wallet)).hash

/** Sends a transaction that calls no contract, and waits until the network accepts it. */
async function submit(account: Keypair, write: (builder: TransactionBuilder) => TransactionBuilder, prepare = false) {
  const server = new Server(NETWORK.rpcUrl)
  const written = write(
    new TransactionBuilder(await server.getAccount(account.publicKey()), { fee: '10000', networkPassphrase: NETWORK.networkPassphrase }),
  )
    .setTimeout(60)
    .build()
  const transaction = prepare ? await server.prepareTransaction(written) : written
  transaction.sign(account)
  const { hash, status } = await server.sendTransaction(transaction)
  if (status !== 'PENDING' && status !== 'DUPLICATE') throw new Error(`Stellar did not take the transaction: ${status}`)
  const { status: ended } = await server.pollTransaction(hash)
  if (ended !== 'SUCCESS') throw new Error(`Stellar did not accept the transaction: ${ended}`)
  return hash
}
/** Leaves a fingerprint on Stellar with its date: a transaction that carries it and does nothing else. */
export const writeDown = (fingerprint: string, account: Keypair) =>
  submit(account, builder => builder.addOperation(Operation.bumpSequence({ bumpTo: '0' })).addMemo(Memo.hash(fingerprint)))

/** How many ledgers each thing has left before Stellar puts it away: one closes about every five seconds. */
export async function lifeOf(places: xdr.LedgerKey[]) {
  const { entries, latestLedger } = await new Server(NETWORK.rpcUrl).getLedgerEntries(...places)
  return entries.map(({ key, liveUntilLedgerSeq = 0 }) => ({ key, left: liveUntilLedgerSeq - latestLedger }))
}
/** Pays to keep them for that many ledgers from now. Anyone can do it, and it changes nothing in them. */
export const extendLife = (places: xdr.LedgerKey[], ledgers: number, account: Keypair) =>
  submit(
    account,
    builder =>
      builder
        .addOperation(Operation.extendFootprintTtl({ extendTo: ledgers }))
        .setSorobanData(new SorobanDataBuilder().setReadOnly(places).build()),
    true,
  )

/** Sends a call that already has its signatures. The fee account only pays for it. */
export async function sendSigned({ func, auth }: { func: string; auth: string[] }) {
  const fees = await feeAccount()
  return send(
    AssembledTransaction.buildWithOp(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.fromXdr(func, 'base64'),
        auth: auth.map(entry => xdr.SorobanAuthorizationEntry.fromXdr(entry, 'base64')),
      }),
      {
        ...NETWORK,
        contractId: deployment.contract,
        publicKey: fees.address,
        signTransaction: fees.signTransaction,
        method: 'deploy',
        parseResultXdr: () => undefined,
      },
    ),
    fees,
  )
}

/** Binds a proof to an address, as claimant_signal does in the contract. */
export async function claimantSignal(address: string) {
  const xdr = Uint8Array.from(new Address(address).toScVal().toXDR())
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', xdr))
  return BigInt('0x' + toHex(hash.subarray(0, 31)))
}

/** A testnet account kept in this browser. It never holds real money. */
export async function browserAccount(store: string): Promise<Wallet> {
  let secret = localStorage.getItem(store)
  if (!secret) {
    const created = Keypair.random()
    await new Server(NETWORK.rpcUrl).fundAddress(created.publicKey())
    secret = created.secret()
    localStorage.setItem(store, secret)
  }
  const keypair = Keypair.fromSecret(secret)
  return { address: keypair.publicKey(), signTransaction: keypair }
}
/** Pays the network fee of releases and refunds, so nobody needs a wallet for them. */
export const feeAccount = () => browserAccount('postpaid:fee-account')

export async function varial(): Promise<Wallet> {
  const { isConnected, requestAccess, signTransaction } = (await import('@stellar/varial-sdk')).default
  if (!(await isConnected()).isConnected) throw new Error('Varial is not installed in this browser. Install it, or create a wallet here.')
  const { address, error } = await requestAccess()
  if (error || !address) throw new Error('Varial did not share an address. Unlock it and try again.')
  return {
    address,
    signTransaction: async xdr => {
      const signed = await signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address })
      if (signed.error) throw new Error('Varial did not sign. Check that it is set to Testnet and try again.')
      return signed
    },
  }
}
