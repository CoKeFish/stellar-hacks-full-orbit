import { Asset, Keypair, Operation, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk/base'
import type { Client } from '@stellar/stellar-sdk/contract'
import { Server } from '@stellar/stellar-sdk/rpc'
import deployment from '../../deployments/testnet.json' with { type: 'json' }
import { browserAccount, connect, feeAccount, NETWORK, send, simulated, type Call, type Wallet } from './stellar'
import { NoAnswer, say, shortKey } from './words'

// The money that the app knows by its name. The contract takes any token, and
// each one is a contract too: these two wrap an asset of Stellar.

const ASSETS = { USDC: new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'), XLM: Asset.native() }
export type Currency = keyof typeof ASSETS
export const CURRENCIES = Object.keys(ASSETS) as Currency[]
const idOf = (currency: Currency) => ASSETS[currency].contractId(NETWORK.networkPassphrase)
export const TOKENS = { USDC: idOf('USDC'), XLM: idOf('XLM') }
/** The name of a token, or undefined for one that anyone could have made. */
export const currencyOf = (token: string) => CURRENCIES.find(currency => TOKENS[currency] === token)

/** Contracts that take money and have no way to give it back: the ones of Postpaid, and each currency itself. */
const DEAD_ENDS = [
  deployment.contract,
  deployment.together,
  deployment.trustless_work.approver,
  deployment.trustless_work.factory,
  ...Object.values(TOKENS),
]
/** Why nobody can ever get paid there, or undefined. */
export const deadEnd = (address: string) =>
  DEAD_ENDS.includes(address)
    ? say('{wallet} is not a wallet: nobody could take the money out of it. Write another address.', { wallet: shortKey(address) })
    : undefined

type Token = Client & {
  balance: Call<{ id: string }, bigint>
  transfer: Call<{ from: string; to: string; amount: bigint }, void>
}
export const balanceOf = async (address: string, token: string) =>
  (await simulated((await connect<Token>(token)).balance({ id: address }))).result
export const sendMoney = async (wallet: Wallet, to: string, amount: bigint, token: string) =>
  (await send((await connect<Token>(token, wallet)).transfer({ from: wallet.address, to, amount }), wallet)).hash

/**
 * Why an address cannot get this money yet, or undefined if it can. An account
 * has to exist first and to accept each token except XLM. A contract can, if someone can use it.
 */
export async function obstacle(address: string, token: string) {
  if (StrKey.isValidContract(address)) return deadEnd(address)
  const accountId = Keypair.fromPublicKey(address).xdrAccountId()
  const keys: xdr.LedgerKey[] = [xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }))]
  const currency = currencyOf(token)
  if (currency && currency !== 'XLM')
    keys.push(xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: ASSETS[currency].toTrustLineXdrObject() })))
  // getAccount also says "not found" when the network does not answer.
  const { length } = (
    await new Server(NETWORK.rpcUrl).getLedgerEntries(...keys).catch(() => {
      throw new NoAnswer(say('Stellar Testnet did not answer. Try again.'))
    })
  ).entries
  const wallet = shortKey(address)
  if (!length) return say('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet })
  if (length < keys.length)
    return say('{wallet} does not accept {currency} yet. Its owner has to add {currency} to it before it can get paid.', {
      wallet,
      currency: currency!,
    })
}

/** Sends operations that are not calls to a contract. */
async function operate({ address, signTransaction }: Wallet, operations: xdr.Operation[]) {
  const server = new Server(NETWORK.rpcUrl)
  const builder = new TransactionBuilder(await server.getAccount(address), { fee: '100000', networkPassphrase: NETWORK.networkPassphrase })
  for (const operation of operations) builder.addOperation(operation)
  let transaction = builder.setTimeout(120).build()
  if (signTransaction instanceof Keypair) transaction.sign(signTransaction)
  else
    transaction = TransactionBuilder.fromXDR(
      (await signTransaction(transaction.toXDR())).signedTxXdr,
      NETWORK.networkPassphrase,
    ) as typeof transaction
  const { hash } = await server.sendTransaction(transaction)
  const { status } = await server.pollTransaction(hash, { attempts: 30 })
  if (status !== 'SUCCESS') throw new Error(`The transaction ended as ${status}`)
}

const UNIT = 10_000_000n
/** What a wallet gets to try the app. */
const TEST_MONEY = 1_000n * UNIT
/** Test USDC is not given away, but other people sell it for test XLM. It was half an XLM when this was written. */
const MAX_PRICE = 4n
/** Gets an account ready for a currency, with at least some of it. */
export async function stock(wallet: Wallet, currency: Currency, units: bigint) {
  if (currency === 'XLM') return
  const asset = ASSETS[currency]
  const accepts = !(await obstacle(wallet.address, TOKENS[currency]))
  const missing = units - (accepts ? await balanceOf(wallet.address, TOKENS[currency]) : 0n)
  const operations = accepts ? [] : [Operation.changeTrust({ asset })]
  try {
    if (missing > 0n) {
      const decimal = (amount: bigint) => `${amount / UNIT}.${String(amount % UNIT).padStart(7, '0')}`
      operations.push(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: decimal(missing * MAX_PRICE),
          destination: wallet.address,
          destAsset: asset,
          destAmount: decimal(missing),
        }),
      )
    }
    if (operations.length) await operate(wallet, operations)
  } catch (reason) {
    if (reason instanceof Error && reason.message.startsWith('Varial')) throw reason
    // The market of testnet is small, and trying again does not make it bigger.
    throw new Error(
      units > TEST_MONEY
        ? say('There was no test {currency} for an amount so large. Write 1000 or less.', { currency })
        : say('There was no test {currency} to get now. Try again, or use another currency.', { currency }),
      { cause: reason },
    )
  }
}

/**
 * Gives test money to a wallet, from the account that pays the fees.
 * @param units what it is going to pay, if that can be more
 */
export async function addTestMoney(address: string, currency: Currency, units = 0n) {
  const fees = await feeAccount()
  const amount = units > TEST_MONEY ? units : TEST_MONEY
  await stock(fees, currency, amount)
  return sendMoney(fees, address, amount, TOKENS[currency])
}

/** The payer of the demo. */
export async function testWallet(currency: Currency, units: bigint) {
  const wallet = await browserAccount('postpaid:test-wallet')
  await stock(wallet, currency, units)
  return wallet
}
/** A receiver of the demo. Each one has their own wallet. */
export async function receiverWallet(currency: Currency, email: string) {
  const wallet = await browserAccount(`postpaid:receiver-wallet:${email}`)
  await stock(wallet, currency, 0n)
  return wallet
}
