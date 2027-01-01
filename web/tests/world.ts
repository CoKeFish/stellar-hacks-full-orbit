import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk/base'
import type { Delivery } from '../src/delivery'
import { newCode, signerOf, subjectHash } from '../src/details'
import { detailsOf, idOf, packGroup, type Group } from '../src/group'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// A list of payments without the network: what Stellar and the mailbox say.

export const STORE = `postpaid:escrows:${deployment.contract}`
export const DAY = 86_400
export const NOW = Math.floor(Date.now() / 1000)

/** The year of the next January 31. The app only takes dates within one year. */
export function nextJanuary() {
  const [now, year] = [new Date(), new Date().getFullYear()]
  return year + Number(now >= new Date(year, 0, 31))
}

export async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}
export const fitsIn = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
}

export const PEOPLE: [name: string, job: string][] = [
  ['Ana Ruiz', 'Logo design'],
  ['Bruno Díaz', 'Menu translation'],
  ['Carla Mena', 'Photos of the shop'],
  ['Diego Paz', 'Window lettering'],
  ['Eva Gil', ''],
  ['Félix Sosa', 'Social media'],
]
export const group = (approver = 'dana@gmail.com'): Group => ({
  name: 'Bakery opening',
  secret: newCode(),
  reference: 'Approved: BK77',
  approver: { email: approver, keys: ['20260707._domainkey.gmail.com'] },
  milestones: 1,
  people: PEOPLE.map(([name, job], index) => ({
    id: String(index + 1).repeat(64),
    name,
    job,
    email: `${name.split(' ')[0].toLowerCase().replace('é', 'e')}@gmail.com`,
  })),
  keys: { 'gmail.com': ['20260707._domainkey.gmail.com'] },
})
export type Life = { due?: number; refund?: number; wallet?: string; outcome?: [status: 0 | 1 | 2, at: number] }
/** A clear end for each one: paid, to approve, soon without a wallet, expired, refunded, late. */
const WALLET = Keypair.random().publicKey()
export const LIVES: Life[] = [
  { wallet: WALLET, outcome: [1, NOW - DAY] },
  { wallet: WALLET },
  { due: 2 },
  { due: -9, refund: -2 },
  { outcome: [2, NOW - DAY], due: -20, refund: -13 },
  { wallet: WALLET, due: -1 },
]

/** What the contract stores for the escrow of each person. */
function entriesFor(all: Group, lives: Life[], key: bigint) {
  const symbol = (name: string) => xdr.ScVal.scvSymbol(name)
  const list = (values: xdr.ScVal[]) => xdr.ScVal.scvVec(values)
  const struct = (fields: { [name: string]: xdr.ScVal }) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map(name => new xdr.ScMapEntry({ key: symbol(name), val: fields[name] })),
    )
  const number = (value: bigint | number, type: 'u32' | 'u64' | 'i128' | 'u256') => nativeToScVal(value, { type })
  const address = (text: string) => new Address(text).toScVal()
  return new Map(
    all.people.map(({ id }, index) => {
      const { due = 12, refund = due + 7, wallet, outcome = [0, 0] } = lives[index]
      const { approver, receiver, subjects, code } = detailsOf(all, index)
      const signers = (email: string) => list([number(signerOf(email, key, code), 'u256')])
      const val = struct({
        created_at: number(NOW - 30 * DAY, 'u64'),
        named_at: number(wallet ? NOW - 5 * DAY : 0, 'u64'),
        wallet: wallet ? address(wallet) : xdr.ScVal.scvVoid(),
        outcomes: list(subjects.map(() => struct({ at: number(outcome[1], 'u64'), status: number(outcome[0], 'u32') }))),
        escrow: struct({
          payer: address(WALLET),
          token: address('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'),
          approver: signers(approver.email),
          receiver: list([symbol('Email'), signers(receiver!.email)]),
          milestones: list(
            subjects.map(subject =>
              struct({
                amount: number(BigInt(index + 1) * 100_000_000n, 'i128'),
                subject: number(subjectHash(subject, code), 'u256'),
                email_by: number(NOW + due * DAY, 'u64'),
                refund_from: number(NOW + refund * DAY, 'u64'),
              }),
            ),
          ),
        }),
      })
      const place = {
        contract: new Address(deployment.contract).toScAddress(),
        durability: xdr.ContractDataDurability.persistent,
        key: list([symbol('Escrow'), xdr.ScVal.scvBytes(Buffer.from(id, 'hex'))]),
      }
      const name = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData(place)).toXDR('base64')
      return [
        name,
        {
          key: name,
          xdr: xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ...place, ext: xdr.ExtensionPoint.v0(), val })).toXDR('base64'),
          lastModifiedLedgerSeq: 1,
        },
      ]
    }),
  )
}

export type Heard = {
  people: { progress: object; letters: number[]; handed: Delivery[] }[]
  approver: number[]
  sending: boolean
  news: boolean
}
/** Answers as Stellar and the mailbox would, and writes down what the page asked the mailbox. */
export async function world(
  page: Page,
  all: Group,
  {
    lives = LIVES,
    heard,
    posts = true,
    key = 7n,
  }: { lives?: Life[]; heard?: Heard; posts?: boolean; /** The one with which everyone signs their emails. */ key?: bigint } = {},
) {
  const entries = entriesFor(all, lives, key)
  const asked: { path: string; body: string }[] = []
  /** The emails that delivered something, by their fingerprint. */
  const originals = new Map<string, Uint8Array>()
  const headers = { 'access-control-allow-origin': '*' }
  await page.route(/soroban-testnet/, route => {
    const { id, method, params } = route.request().postDataJSON()
    if (method !== 'getLedgerEntries') return route.abort()
    return route.fulfill({
      json: { jsonrpc: '2.0', id, result: { latestLedger: 1, entries: params.keys.flatMap((key: string) => entries.get(key) ?? []) } },
    })
  })
  await page.route(/\/health$/, route => route.fulfill({ headers, json: { links: posts } }))
  await page.route(/\/groups(\/\w+)?$/, route => {
    const path = new URL(route.request().url()).pathname
    asked.push({ path, body: route.request().postData() ?? '' })
    if (!heard) return route.abort()
    if (path === '/groups/originals') {
      const original = originals.get(asked.at(-1)!.body.split('\n')[0])
      return route.fulfill(original ? { headers, body: Buffer.from(original) } : { status: 422, headers, json: {} })
    }
    if (path === '/groups/reminders') heard.people[2].letters.push(Date.now())
    const known = {
      ...heard,
      people: heard.people.map(({ handed, ...person }) => ({ ...person, handed: handed.map(({ sealed: _, ...notice }) => notice) })),
    }
    return route.fulfill({
      headers,
      json: path === '/groups' ? known : path === '/groups/deliveries' ? { people: heard.people.map(({ handed }) => handed) } : {},
    })
  })
  return { asked, entries, originals }
}
export const written = (letters: number[] = [Date.now() - 3 * DAY * 1000]): Heard => ({
  people: PEOPLE.map(() => ({ progress: {}, letters: [...letters], handed: [] })),
  approver: [...letters],
  sending: false,
  news: false,
})
/** The browser where the deposit was made. */
export const own = (page: Page, all: Group, more: object = {}) =>
  page.addInitScript(
    ([store, entry]) => {
      if (!localStorage.getItem(store)) localStorage.setItem(store, entry)
    },
    [
      STORE,
      JSON.stringify([
        {
          id: idOf(all),
          title: all.name,
          details: packGroup(all),
          receipts: { deposit: 'a'.repeat(64) },
          group: true,
          mine: true,
          ...more,
        },
      ]),
    ],
  )
export const rows = (page: Page) => page.locator('#group-rows > .row')
export const names = (page: Page) => page.locator('#group-rows > .row strong')
