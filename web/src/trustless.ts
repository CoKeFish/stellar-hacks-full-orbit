import { Address, Contract, StrKey } from '@stellar/stellar-sdk/base'
import type { Client } from '@stellar/stellar-sdk/contract'
import { Server } from '@stellar/stellar-sdk/rpc'
import { approvalSubject } from '../../circuits/lib/email.ts'
import deployment from '../../deployments/testnet.json' with { type: 'json' }
import { balanceOf } from './money'
import {
  connect,
  emailArg,
  failureOf,
  getEscrow,
  NETWORK,
  placeOf,
  placeOfEscrow,
  send,
  simulated,
  Status,
  type Call,
  type Email,
  type EncodedProof,
  type Fallible,
  type Record,
  type Shown,
  type Wallet,
} from './stellar'

// The escrows of Trustless Work, which hold their own money and have their own
// rules. Postpaid only approves in them: see contracts/approver. The rest of
// the app reads one as if it were its own, with what is different in `work`.

export const { approver: APPROVER, factory: FACTORY } = deployment.trustless_work

export type Milestone = {
  description: string
  status: string
  evidence: string
  amount: bigint
  released: boolean
  receiver: string
  approvals: { target: number; approval_count: number; approved_by: string[] }
  dispute: { is_disputed: boolean; reason: string; resolved: boolean }
}
export type Terms = {
  engagement_id: string
  title: string
  description: string
  platform_fee: number
  receiver_memo: number
  milestones: Milestone[]
  trustline: { address: string }
  roles: {
    approvers: string[]
    service_providers: string[]
    platform: string
    release_signers: string[]
    dispute_resolvers: string[]
    admin: string
    observers: string[]
  }
}
export type EscrowContract = Client & {
  get_escrow: Call<void, Fallible<Terms>>
  fund_escrow: Call<{ signer: string; expected_escrow: Terms; amount: bigint }, Fallible<void>>
}
type ApproverContract = Client & {
  set_approver: Call<{ escrow: string; approver: bigint[] }, Fallible<void>>
  approve: Call<{ escrow: string; milestone: number; email: Email }, Fallible<void>>
  get_approver: Call<{ escrow: string }, Fallible<bigint[]>>
}

export type Work = {
  id: string
  title: string
  /** Postpaid is the one who approves and releases. */
  named: boolean
  /** The money that it has now. */
  balance: bigint
  /** What its platform keeps, in hundredths of 1%. */
  fee: number
  milestones: Pick<Milestone, 'description' | 'receiver' | 'dispute'>[]
}
/** What Trustless Work keeps of each payment, in hundredths of 1%. */
export const WORK_FEE = 30

/** Its escrows go by the address of their contract, and the ones of Postpaid by a hash. */
export const isWork = (id: string) => StrKey.isValidContract(id)
/** Where Stellar keeps an escrow. One of Trustless Work is a contract, and ours keeps who approves in it. */
export const placesOf = (id: string) =>
  isWork(id) ? [new Contract(id).getFootprint(), placeOf(APPROVER, 'Approver', new Address(id).toScVal())] : [placeOfEscrow(id)]

/** The hash of the code of a contract, or undefined if there is no such contract. */
export async function codeOf(id: string) {
  const {
    entries: [entry],
  } = await new Server(NETWORK.rpcUrl).getLedgerEntries(new Contract(id).getFootprint())
  if (entry?.val.type !== 'contractData' || entry.val.contractData.val.type !== 'scvContractInstance') return undefined
  const { executable } = entry.val.contractData.val.instance
  return executable.type === 'contractExecutableWasm' ? executable.wasmHash.value : undefined
}

const approver = (wallet?: Wallet) => connect<ApproverContract>(APPROVER, wallet)
/** Nobody approves until its admin says who: then the list is empty. */
async function signersIn(id: string) {
  try {
    return (await simulated((await approver()).get_approver({ escrow: id }))).result.unwrap()
  } catch (reason) {
    if ((failureOf(reason) as number) === 1) return []
    throw reason
  }
}

/** It has no last day. */
const NEVER = 2n ** 53n
/** Undefined if it is not an escrow that Postpaid can approve in: a copy could lie about everything. */
export async function getWork(id: string): Promise<Record | undefined> {
  const [code, known] = await Promise.all([codeOf(id), codeOf(FACTORY)]) // it gives its own code to its escrows
  if (!code || String(code) !== String(known)) return undefined
  const [
    {
      title,
      roles,
      platform_fee,
      milestones,
      trustline: { address: token },
    },
    signers,
  ] = await Promise.all([
    connect<EscrowContract>(id)
      .then(escrow => simulated(escrow.get_escrow()))
      .then(({ result }) => result.unwrap()),
    signersIn(id),
  ])
  const receiver = milestones[0].receiver
  return {
    escrow: {
      payer: roles.admin,
      receiver: { tag: 'Wallet', values: [receiver] },
      token,
      approver: signers,
      milestones: milestones.map(({ amount }) => ({ amount, subject: 0n, email_by: NEVER, refund_from: NEVER })),
    },
    created_at: 0n,
    wallet: receiver,
    named_at: 0n,
    outcomes: milestones.map(({ released }) => ({ status: released ? Status.Paid : Status.Open, at: 0n })),
    work: {
      id,
      title,
      milestones,
      fee: platform_fee,
      balance: await balanceOf(id, token),
      named: [roles.approvers, roles.release_signers].every(people => people.includes(APPROVER)),
    },
  }
}
export const readEscrow = (id: string) => (isWork(id) ? getWork(id) : getEscrow(id))

/** The subjects of the emails that approve each milestone. Everyone can know them. */
export const subjectsOf = (id: string, milestones: number) => Array.from({ length: milestones }, (_, index) => approvalSubject(id, index))

export const setApprover = async (id: string, signers: bigint[], wallet: Wallet) =>
  (await send((await approver(wallet)).set_approver({ escrow: id, approver: signers }), wallet)).hash
export const approveWork = async (id: string, milestone: number, shown: Shown, proof: EncodedProof, wallet: Wallet) =>
  (await send((await approver(wallet)).approve({ escrow: id, milestone, email: emailArg(shown, proof) }), wallet)).hash
