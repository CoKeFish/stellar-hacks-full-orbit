import type { SmartAccountKit, StorageAdapter, StoredCredential } from 'smart-account-kit'
import { rememberWallet } from './dom'
import { feeAccount, NETWORK, sendSigned, sendXlm, XLM, type Wallet } from './stellar'

// A wallet opened with the fingerprint, the face or the PIN of the device. It
// is a contract on Stellar that obeys a passkey: the device keeps the key and
// nobody ever sees it, so there is nothing to install or to write down.

/** Deployed by the kit's authors: docs/deployments-stellar-accounts-0.8-2026-10-25.md in its repository. */
const ACCOUNT_CODE = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1'
const PASSKEY_VERIFIER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F'
/** What a new wallet gets to try the app, from the account that pays the fees. */
const TEST_MONEY = 1_000n * 10_000_000n

const INDEX = 'https://testnet.mercurydata.app/rest/smart-account-indexer/api/lookup'
const HISTORY = 'https://horizon-testnet.stellar.org/ledgers'

/**
 * Where the wallet of a passkey is, for a browser that did not create it. The
 * public index has the wallets, but not yet the transaction that created each
 * one, which the kit needs: this finds it in its ledger. Nothing here is
 * trusted: the kit checks that transaction and the passkey before it connects.
 */
async function lookUp(credentialId: string): Promise<StoredCredential | null> {
  const id = atob(credentialId.replace(/-/g, '+').replace(/_/g, '/'))
  const hex = Array.from(id, char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  const { contracts } = await (await fetch(`${INDEX}/${hex}`)).json() as { contracts?: { contract_id: string, first_seen_ledger: number, derived_address: boolean }[] }
  const wallet = contracts?.find(contract => contract.derived_address)
  if (!wallet) return null
  const { _embedded: { records } } = await (await fetch(`${HISTORY}/${wallet.first_seen_ledger}/transactions?limit=200`)).json() as { _embedded: { records: { hash: string, envelope_xdr: string }[] } }
  const creation = records.find(({ envelope_xdr }) => atob(envelope_xdr).includes(id))
  return creation ? {
    credentialId, contractId: wallet.contract_id, createdAt: Date.now(), publicKey: undefined as never, // the kit reads it from that transaction
    birthWasmHash: ACCOUNT_CODE, creationTransactionHash: creation.hash, creationLedger: Number(wallet.first_seen_ledger),
  } : null
}

export const hasPasskeys = () => 'PublicKeyCredential' in window

let finding = false
let loading: Promise<{ kit: SmartAccountKit, storage: StorageAdapter }> | undefined
/** The code to sign with passkeys is only downloaded when someone uses one. */
const open = () => loading ??= import('smart-account-kit').then(({ SmartAccountKit, IndexedDBStorage }) => {
  const storage = new class extends IndexedDBStorage {
    /** The passkey that the person just chose, if this browser does not know it. */
    override get = async (id: string) => await super.get(id) ?? (finding ? await lookUp(id) : null)
  }()
  return { storage, kit: new SmartAccountKit({
    ...NETWORK, storage, accountWasmHash: ACCOUNT_CODE, webauthnVerifierAddress: PASSKEY_VERIFIER,
    rpName: 'Postpaid', sessionExpiryMs: 365 * 86_400_000, // it only remembers which wallet: each payment asks for the passkey
  }) }
})

/** Asks for a passkey and deploys its wallet. */
export async function createWallet(label: string) {
  const [{ kit, storage }] = await Promise.all([open(), feeAccount()])
  // A passkey whose wallet did not get to the network last time.
  const [pending] = await kit.credentials.getPending()
  const { contractId, relayerPayload, credentialId } = pending
    ? { ...await kit.credentials.deploy(pending.credentialId), credentialId: pending.credentialId }
    : await kit.createWallet('Postpaid', label, { authenticatorSelection: { residentKey: 'required' } })
  const { hash, ledger } = await sendSigned(relayerPayload!)
  // The kit checks this against the network before it trusts the wallet.
  await storage.update(credentialId, { deploymentStatus: 'deployed', deploymentTransactionHash: hash, creationTransactionHash: hash, creationLedger: ledger })
  await kit.connectWallet({ credentialId, contractId })
  rememberWallet(contractId)
  return contractId
}

/** Finds the wallet of a passkey that was created in another browser or device. */
export async function findWallet() {
  const { kit } = await open()
  finding = true
  try {
    const { contractId } = (await kit.connectWallet({ fresh: true }))!
    rememberWallet(contractId)
    return contractId
  } finally {
    finding = false
  }
}

export const addTestMoney = async (address: string) => sendXlm(await feeAccount(), address, TEST_MONEY)

/** The wallet of this browser, ready to pay. It asks for the passkey at the moment of signing. */
export async function passkeyWallet(): Promise<Wallet> {
  const [{ kit }, fees] = await Promise.all([open(), feeAccount()])
  const { contractId } = await kit.connectWallet() ?? await kit.connectWallet({ fresh: true }) ?? {}
  if (!contractId) throw new Error('Could not open the wallet.')
  return { address: contractId, signTransaction: fees.signTransaction, contract: { sender: fees.address, authorize: transaction => kit.sign(transaction) } }
}
