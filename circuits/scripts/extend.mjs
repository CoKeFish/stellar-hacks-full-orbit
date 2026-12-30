// node scripts/extend.mjs [days]
// Stellar archives what nobody pays to keep: a new contract or escrow lasts
// about a week. This keeps the contracts and the escrows of
// deployments/testnet.json for longer. Anyone can pay for it, so a new account
// of testnet does. Run inside the toolbox.
import { readFileSync } from 'node:fs';
import { Address, BASE_FEE, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, hash, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';

const LEDGERS_PER_DAY = 17_280;
const days = Number(process.argv[2] ?? 90);
if (!(days > 0 && days < 180)) throw new Error('usage: extend.mjs [days, fewer than 180]');
const { contract, together, escrows, trustless_work: { approver, escrow } } = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url)));
const server = new rpc.Server('https://soroban-testnet.stellar.org');

/** The key under which a contract stores something that lasts. */
const stored = (id, kind, value) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(id).toScAddress(), key: xdr.ScVal.scvVec([nativeToScVal(kind, { type: 'symbol' }), value]), durability: xdr.ContractDataDurability.persistent,
}));
const code = async (id) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: hash(await server.getContractWasmByContractId(id)) }));
const entries = {
  'postpaid': new Contract(contract).getFootprint(), 'postpaid, its code': await code(contract),
  'approver': new Contract(approver).getFootprint(), 'approver, its code': await code(approver),
  'together': new Contract(together).getFootprint(), 'together, its code': await code(together),
  'escrow in Trustless Work': stored(approver, 'Approver', new Address(escrow).toScVal()),
  ...Object.fromEntries(Object.entries(escrows).map(([name, { id }]) => [`escrow ${name}`, stored(contract, 'Escrow', xdr.ScVal.scvBytes(Buffer.from(id, 'hex')))])),
};
async function report() {
  for (const [name, key] of Object.entries(entries)) {
    const { entries: [entry], latestLedger } = await server.getLedgerEntries(key);
    console.log(`${name}: ${entry ? `${((entry.liveUntilLedgerSeq - latestLedger) / LEDGERS_PER_DAY).toFixed(1)} days left` : 'not found'}`);
  }
}

await report();
const payer = Keypair.random();
const account = await server.requestAirdrop(payer.publicKey());
const transaction = await server.prepareTransaction(new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.extendFootprintTtl({ extendTo: Math.floor(days * LEDGERS_PER_DAY) }))
  .setSorobanData(new SorobanDataBuilder().setReadOnly(Object.values(entries)).build()).setTimeout(60).build());
transaction.sign(payer);
const { hash: id, status } = await server.sendTransaction(transaction);
if (status !== 'PENDING') throw new Error(`Stellar did not take the transaction: ${status}`);
const result = await server.pollTransaction(id, { attempts: 30 });
if (result.status !== 'SUCCESS') throw new Error(`${id}: ${result.status}`);
console.log(`\nExtended in ${id}\n`);
await report();
