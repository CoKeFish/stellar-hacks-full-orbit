// node scripts/trustless-work.mjs <approver contract>
// Checks on testnet that an email releases the money of a real Trustless Work
// escrow: it creates one with their public factory, says who approves, deposits
// 100 test USDC for two milestones and approves the first one with an email.
// Everything else must be rejected. The second milestone stays open.
// The accounts are the ones of testnet-check.sh. Run inside the toolbox.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Asset, Contract, Horizon, Keypair, Networks, Operation, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { Client } from '@stellar/stellar-sdk/contract';

/** Multi-release V2, published by Trustless Work: https://github.com/Trustless-Work/trustlesswork-viewer/blob/main/docs/CCTP_INTEGRATION.md */
const FACTORY = 'CCDDHX3DIEMW7LPXYSJ5QDNCRDGH7POPWT5FTKJY65KUMT5IYJUKNG4W';
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const NETWORK = { rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET };
const HALF = 50n * 10_000_000n;
const DEPLOYMENT = new URL('../../deployments/testnet.json', import.meta.url);

const [approver] = process.argv.slice(2);
if (!approver) throw new Error('usage: trustless-work.mjs <approver contract>');
const server = new rpc.Server(NETWORK.rpcUrl);
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const [payer, receiver, resolver, stranger] = ['payer1', 'holder', 'admin', 'payer2'].map((name) =>
  Keypair.fromSecret(execFileSync('stellar', ['keys', 'secret', name], { encoding: 'utf8' }).trim()));

const connect = (contractId, keypair) => Client.from({ ...NETWORK, contractId, publicKey: keypair.publicKey(), signTransaction: keypair });
async function send(call) {
  const transaction = await call;
  if (transaction.simulation?.error) throw new Error(transaction.simulation.error);
  const sent = await transaction.signAndSend();
  return { result: sent.result, hash: sent.getTransactionResponse.txHash };
}
async function mustFail(code, label, call) {
  const reason = await send(call).then(() => 'it was accepted', String);
  if (!reason.includes(`Error(Contract, #${code})`)) throw new Error(`${label}: ${reason.slice(0, 400)}`);
  console.log(`ok   ${label} rejected (error ${code})`);
}

/** Lets an account hold USDC and buys some with test XLM. */
async function getUsdc(keypair, amount) {
  const account = await horizon.loadAccount(keypair.publicKey());
  const has = account.balances.find((line) => line.asset_issuer === USDC.issuer);
  if (has && Number(has.balance) >= amount) return;
  const builder = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET });
  if (!has) builder.addOperation(Operation.changeTrust({ asset: USDC }));
  if (amount) builder.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '1000', destination: keypair.publicKey(), destAsset: USDC, destAmount: String(amount) }));
  const transaction = builder.setTimeout(60).build();
  transaction.sign(keypair);
  await horizon.submitTransaction(transaction);
}
await Promise.all([getUsdc(payer, 100), getUsdc(receiver, 0)]);

const [instance] = (await server.getLedgerEntries(new Contract(FACTORY).getFootprint())).entries;
const code = instance.val.contractData.val.instance.executable.wasmHash.value;
const milestone = (description) => ({
  description, status: 'pending', evidence: '', approvals: { target: 1, approval_count: 0, approved_by: [] }, amount: HALF,
  dispute: { is_disputed: false, reason: '', resolved: false }, released: false, receiver: receiver.publicKey(),
});
const terms = {
  engagement_id: 'postpaid-example', title: 'Example: a website', description: 'Approved by email with Postpaid', platform_fee: 0, receiver_memo: 0,
  milestones: [milestone('Design'), milestone('Website online')], trustline: { address: USDC.contractId(Networks.TESTNET) },
  roles: { admin: payer.publicKey(), platform: payer.publicKey(), approvers: [approver], release_signers: [approver], service_providers: [receiver.publicKey()], dispute_resolvers: [resolver.publicKey()], observers: [] },
};
const factory = await connect(FACTORY, payer);
const created = await send(factory.tw_new_multi_release_escrow({
  signer: payer.publicKey(), wasm_hash: code, salt: randomBytes(32), init_fn: 'initialize_escrow',
  init_args: factory.spec.funcArgsToScVals('initialize_escrow', { escrow_properties: terms }),
  constructor_args: factory.spec.funcArgsToScVals('__constructor', { admin: payer.publicKey(), approved_wasm_hash: code }),
}));
const [id] = created.result.unwrap();
console.log(`ok   Trustless Work created the escrow ${id}, tx ${created.hash}`);

process.env.TW_ESCROW = id;
const run = (script, ...args) => execFileSync('node', [`scripts/${script}.mjs`, ...args], { cwd: new URL('..', import.meta.url), stdio: ['ignore', 'ignore', 'inherit'], env: process.env });
run('make-email', receiver.publicKey(), stranger.publicKey(), 'approval');
run('prove', receiver.publicKey(), 'approval');
const claim = JSON.parse(readFileSync(new URL('../fixtures/approval.claim.json', import.meta.url), 'utf8'));
const bytes = (hex) => Buffer.from(hex, 'hex');
const email = { signer: BigInt(claim.signer), nullifier: BigInt(claim.nullifier), date: Buffer.from(claim.date), proof: { a: bytes(claim.proof.a), b: bytes(claim.proof.b), c: bytes(claim.proof.c) } };

const [asPayer, asStranger] = await Promise.all([connect(approver, payer), connect(approver, stranger)]);
const signers = [email.signer];
await mustFail(1, 'approval before anyone says who approves', asStranger.approve({ escrow: id, milestone: 0, email }));
const needed = (await asStranger.set_approver({ escrow: id, approver: signers })).needsNonInvokerSigningBy();
if (needed.join() !== payer.publicKey()) throw new Error('someone who is not the admin can say who approves');
console.log('ok   only the admin of the escrow can say who approves');
const named = await send(asPayer.set_approver({ escrow: id, approver: signers }));
await mustFail(2, 'another approver later', asPayer.set_approver({ escrow: id, approver: [1n] }));

const escrow = await connect(id, payer);
const stored = (await escrow.get_escrow()).result.unwrap();
const funded = await send(escrow.fund_escrow({ signer: payer.publicKey(), expected_escrow: stored, amount: 2n * HALF }));
console.log(`ok   100 USDC deposited, tx ${funded.hash}`);
await mustFail(7, 'the same email for the second milestone', asStranger.approve({ escrow: id, milestone: 1, email }));
const approved = await send(asStranger.approve({ escrow: id, milestone: 0, email }));

const { records } = await horizon.operations().forTransaction(approved.hash).call();
const paid = records.flatMap((record) => record.asset_balance_changes ?? []).filter((change) => change.from === id);
if (!paid.some((change) => change.to === receiver.publicKey() && change.asset_issuer === USDC.issuer && change.amount === '49.8500000')) throw new Error(`the receiver did not get the money: ${JSON.stringify(paid)}`);
console.log(`ok   the email released 49.85 USDC, and 0.15 to Trustless Work, tx ${approved.hash}`);
const again = await send(asStranger.approve({ escrow: id, milestone: 0, email })).then(() => false, () => true);
if (!again) throw new Error('the same email worked twice');
console.log('ok   the same email again rejected');

const deployment = JSON.parse(readFileSync(DEPLOYMENT, 'utf8'));
deployment.trustless_work = { approver, factory: FACTORY, escrow: id, create: created.hash, set_approver: named.hash, deposit: funded.hash, approve: approved.hash };
writeFileSync(DEPLOYMENT, JSON.stringify(deployment, null, 2) + '\n');
process.exit(0);
