import { type Client } from '@stellar/stellar-sdk/contract'
import { newCode, pack, signerOf } from './details'
import { t } from './i18n'
import { keysOf, SIMULATED } from './mail'
import { receiverWallet, testWallet, TOKENS } from './money'
import { connect, feeAccount, send, simulated, type Call, type Fallible, type Wallet } from './stellar'
import { APPROVER, codeOf, FACTORY, setApprover, subjectsOf, type EscrowContract, type Terms } from './trustless'

// An escrow for the demo, created for real with the public factory of Trustless
// Work on testnet. Only its people are simulated.

type Factory = Client & {
  tw_new_multi_release_escrow: Call<
    {
      signer: string
      wasm_hash: Uint8Array
      salt: Uint8Array
      init_fn: string
      init_args: unknown[]
      constructor_args: unknown[]
    },
    Fallible<[escrow: string, result: unknown]>
  >
}
const AMOUNT = 50n * 10_000_000n

/** @param admin the only one who can say who approves */
export async function createWork(payer: Wallet, admin: string, receiver: string, resolver: string) {
  const names = [t('Design'), t('Website online')]
  const terms: Terms = {
    engagement_id: 'postpaid-demo',
    title: t('Bakery website'),
    description: 'Approved by email with Postpaid',
    platform_fee: 0,
    receiver_memo: 0,
    trustline: { address: TOKENS.USDC },
    milestones: names.map(description => ({
      description,
      status: 'pending',
      evidence: '',
      amount: AMOUNT,
      released: false,
      receiver,
      approvals: { target: 1, approval_count: 0, approved_by: [] },
      dispute: { is_disputed: false, reason: '', resolved: false },
    })),
    roles: {
      admin,
      platform: admin,
      approvers: [APPROVER],
      release_signers: [APPROVER],
      service_providers: [receiver],
      dispute_resolvers: [resolver],
      observers: [],
    },
  }
  const factory = await connect<Factory>(FACTORY, payer)
  const wasm_hash = await codeOf(FACTORY)
  let id = ''
  await send(
    factory.tw_new_multi_release_escrow({
      signer: payer.address,
      wasm_hash: wasm_hash!,
      salt: crypto.getRandomValues(new Uint8Array(32)),
      init_fn: 'initialize_escrow',
      init_args: factory.spec.funcArgsToScVals('initialize_escrow', { escrow_properties: terms }),
      constructor_args: factory.spec.funcArgsToScVals('__constructor', { admin: payer.address, approved_wasm_hash: wasm_hash }),
    }),
    payer,
    result => {
      ;[id] = result.unwrap()
    },
  )
  return id
}

/** @returns the address of the escrow, and the private part of the link of its approver */
export async function createExample(tell: (step: string) => void) {
  tell(t('Getting test money…'))
  const [payer, receiver, resolver] = await Promise.all([
    testWallet('USDC', 2n * AMOUNT),
    receiverWallet('USDC', 'ana@studio.example'),
    feeAccount(),
  ])
  tell(t('Creating the escrow in Trustless Work…'))
  const id = await createWork(payer, payer.address, receiver.address, resolver.address)

  tell(t('Saying who approves…'))
  const email = SIMULATED.approver.match(/<(.+)>/)![1]
  const keys = await keysOf(email)
  const code = newCode()
  await setApprover(
    id,
    keys.map(({ hash }) => signerOf(email, hash, code)),
    payer,
  )

  tell(t('Depositing…'))
  const escrow = await connect<EscrowContract>(id, payer)
  const expected_escrow = (await simulated(escrow.get_escrow())).result.unwrap()
  await send(escrow.fund_escrow({ signer: payer.address, expected_escrow, amount: 2n * AMOUNT }), payer)
  return {
    id,
    packed: pack({
      name: t('Bakery website'),
      code,
      subjects: subjectsOf(id, 2),
      approver: { email, keys: keys.map(({ name }) => name) },
      key: keys[0].hash,
    }),
  }
}
