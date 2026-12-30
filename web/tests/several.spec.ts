import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk/base'
import { newCode, signerOf, subjectHash } from '../src/details'
import { detailsOf, idOf, packGroup, split, unpackGroup, type Group } from '../src/group'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// Payments to several people without the network: what Stellar and the mailbox
// say is written here. live.spec.ts does the whole trip on testnet.

const STORE = `postpaid:escrows:${deployment.contract}`
const DAY = 86_400
const NOW = Math.floor(Date.now() / 1000)

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}
const fitsIn = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
}

const PEOPLE: [name: string, job: string][] = [
  ['Ana Ruiz', 'Logo design'], ['Bruno Díaz', 'Menu translation'], ['Carla Mena', 'Photos of the shop'], ['Diego Paz', 'Window lettering'], ['Eva Gil', ''], ['Félix Sosa', 'Social media'],
]
const group = (approver = 'dana@gmail.com'): Group => ({
  name: 'Bakery opening', secret: newCode(), reference: 'Approved: BK77', approver: { email: approver, keys: ['20260707._domainkey.gmail.com'] }, milestones: 1,
  people: PEOPLE.map(([name, job], index) => ({ id: String(index + 1).repeat(64), name, job, email: `${name.split(' ')[0].toLowerCase().replace('é', 'e')}@gmail.com` })),
  keys: { 'gmail.com': ['20260707._domainkey.gmail.com'] },
})
type Life = { due?: number, refund?: number, wallet?: string, outcome?: [status: 0 | 1 | 2, at: number] }
/** A clear end for each one: paid, to approve, soon without a wallet, expired, refunded, late. */
const WALLET = Keypair.random().publicKey()
const LIVES: Life[] = [
  { wallet: WALLET, outcome: [1, NOW - DAY] }, { wallet: WALLET }, { due: 2 }, { due: -9, refund: -2 }, { outcome: [2, NOW - DAY], due: -20, refund: -13 }, { wallet: WALLET, due: -1 },
]

/** What the contract stores for the escrow of each person. */
function entriesFor(all: Group, lives: Life[]) {
  const symbol = (name: string) => xdr.ScVal.scvSymbol(name)
  const list = (values: xdr.ScVal[]) => xdr.ScVal.scvVec(values)
  const struct = (fields: { [name: string]: xdr.ScVal }) => xdr.ScVal.scvMap(Object.keys(fields).sort().map(name => new xdr.ScMapEntry({ key: symbol(name), val: fields[name] })))
  const number = (value: bigint | number, type: 'u32' | 'u64' | 'i128' | 'u256') => nativeToScVal(value, { type })
  const address = (text: string) => new Address(text).toScVal()
  return new Map(all.people.map(({ id }, index) => {
    const { due = 12, refund = due + 7, wallet, outcome = [0, 0] } = lives[index]
    const { approver, receiver, subjects, code } = detailsOf(all, index)
    const signers = (email: string) => list([number(signerOf(email, 7n, code), 'u256')])
    const val = struct({
      created_at: number(NOW - 30 * DAY, 'u64'), named_at: number(wallet ? NOW - 5 * DAY : 0, 'u64'), wallet: wallet ? address(wallet) : xdr.ScVal.scvVoid(),
      outcomes: list(subjects.map(() => struct({ at: number(outcome[1], 'u64'), status: number(outcome[0], 'u32') }))),
      escrow: struct({
        payer: address(WALLET), token: address('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'), approver: signers(approver.email), receiver: list([symbol('Email'), signers(receiver!.email)]),
        milestones: list(subjects.map(subject => struct({ amount: number(BigInt(index + 1) * 100_000_000n, 'i128'), subject: number(subjectHash(subject, code), 'u256'), email_by: number(NOW + due * DAY, 'u64'), refund_from: number(NOW + refund * DAY, 'u64') }))),
      }),
    })
    const place = { contract: new Address(deployment.contract).toScAddress(), durability: xdr.ContractDataDurability.persistent, key: list([symbol('Escrow'), xdr.ScVal.scvBytes(Buffer.from(id, 'hex'))]) }
    const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData(place)).toXDR('base64')
    return [key, { key, xdr: xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ...place, ext: xdr.ExtensionPoint.v0(), val })).toXDR('base64'), lastModifiedLedgerSeq: 1 }]
  }))
}

type Heard = { people: { progress: object, letters: number[] }[], approver: number[], sending: boolean }
/** Answers as Stellar and the mailbox would, and writes down what the page asked the mailbox. */
async function world(page: Page, all: Group, { lives = LIVES, heard, posts = true }: { lives?: Life[], heard?: Heard, posts?: boolean } = {}) {
  const entries = entriesFor(all, lives)
  const asked: { path: string, body: string }[] = []
  const headers = { 'access-control-allow-origin': '*' }
  await page.route(/soroban-testnet/, route => {
    const { id, method, params } = route.request().postDataJSON()
    if (method !== 'getLedgerEntries') return route.abort()
    return route.fulfill({ json: { jsonrpc: '2.0', id, result: { latestLedger: 1, entries: params.keys.flatMap((key: string) => entries.get(key) ?? []) } } })
  })
  await page.route(/\/health$/, route => route.fulfill({ headers, json: { links: posts } }))
  await page.route(/\/groups(\/\w+)?$/, route => {
    const path = new URL(route.request().url()).pathname
    asked.push({ path, body: route.request().postData() ?? '' })
    if (!heard) return route.abort()
    if (path === '/groups/reminders') heard.people[2].letters.push(Date.now())
    return route.fulfill({ headers, json: path === '/groups' ? heard : {} })
  })
  return { asked, entries }
}
const written = (letters: number[] = [Date.now() - 3 * DAY * 1000]): Heard => ({ people: PEOPLE.map(() => ({ progress: {}, letters: [...letters] })), approver: [...letters], sending: false })
/** The browser where the deposit was made. */
const own = (page: Page, all: Group, more: object = {}) => page.addInitScript(([store, entry]) => { if (!localStorage.getItem(store)) localStorage.setItem(store, entry) }, [
  STORE, JSON.stringify([{ id: idOf(all), title: all.name, details: packGroup(all), receipts: { deposit: 'a'.repeat(64) }, group: true, mine: true, ...more }]),
])
const rows = (page: Page) => page.locator('#group-rows > .row')
const names = (page: Page) => page.locator('#group-rows > .row strong')

test('someone pays a whole list with one deposit, and hears what is wrong on each line', async ({ page }) => {
  await page.route(/soroban-testnet|\/groups|\/escrows\/|\/health$/, route => route.abort())
  await page.route(/dns\.google|cloudflare-dns/, route => route.fulfill({ json: { Status: 3 } }))
  await page.goto('/')
  await page.locator('.terms').getByRole('link', { name: 'Pay several people' }).click()
  await expect(page.locator('#title')).toHaveText('Pay several people')
  const list = page.locator('#people')
  const next = page.locator('#deposit')
  await expect(list).toBeVisible()
  await expect(page.locator('#receiver')).toBeHidden()
  await accessible(page)

  await list.fill(['Name, email, amount', 'Ana Ruiz, ana@studio.example, 60', 'Bruno, bruno@studio, 45', 'Carla, ana@studio.example, 30', 'Diego, diego@studio.example, a lot', 'Eva, eva@studio.example', 'Félix 20'].join('\n'))
  await next.click()
  await expect(page.locator('#people-error')).toHaveText([
    'Line 3: “bruno@studio” is not a whole email address.', 'Line 4: ana@studio.example is already on line 2.',
    'Line 5: “a lot” is not an amount. Write it like 1250.5, without other signs.', 'Line 6: the amount is missing, after the email address.', 'Line 7: the email address is missing.',
  ].join('\n'), { useInnerText: true })
  await accessible(page)
  await list.fill('Ana, ana@studio.example, 60')
  await next.click()
  await expect(page.locator('#people-error')).toContainText('at least two people')
  await list.fill('Ana, ana@studio.example, 60\nZoe, zoe@nowhere.invalid, 5')
  await next.click()
  await expect(page.locator('#people-error')).toContainText('Line 2: the mail service of nowhere.invalid does not publish the key')
  await list.fill(Array.from({ length: 31 }, (_, index) => `Person ${index}, person${index}@studio.example, 1`).join('\n'))
  await next.click()
  await expect(page.locator('#people-error')).toContainText('up to 30 people, and this list has 31')

  // As a spreadsheet copies it, and as people write it.
  await list.fill('Name\tEmail\tAmount\tJob\nAna Ruiz\tana@studio.example\t60\tLogo design\nBruno Díaz <bruno@studio.example>; 45.5; Menu, in two languages\n\ncarla@studio.example 30')
  await next.click()
  await expect(page.locator('#stages [aria-current=step] > h2')).toHaveText('Who approves?')
  await expect(page.locator('#stages')).toContainText('People: 3. In all: 135.5 USDC.')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await page.locator('#approver').fill('dana@studio.example')
  await next.click()
  await expect(page.locator('#stages [aria-current=step] > h2')).toHaveText('Until when?')
  await expect(page.locator('[name=amount]')).toBeHidden()
  await page.locator('[name=due]').fill('2099-01-31')
  await expect(page.locator('.agreement:visible')).toHaveText('135.5 USDC for 3 people. dana@studio.example approves each one with an email, until the end of January 31, 2099. What is not approved can be refunded to you from February 7, 2099.')
  await expect(next).toHaveText('Deposit 135.5 USDC')
  // The same milestones for everyone, and no more than what fits in one transaction.
  await page.locator('#add').click()
  await page.locator('#add').click()
  await expect(page.locator('#add')).toBeDisabled()
  await expect(page.locator('.agreement:visible')).toContainText('each one pays an equal part')
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  // The decimal sign is the one of the language.
  await page.reload()
  await page.locator('#language').click()
  await expect(page.locator('#title')).toHaveText('Pagar a varias personas')
  await list.fill('Ana, ana@studio.example, 60,5\nBruno, bruno@studio.example, 45.5')
  await next.click()
  await expect(page.locator('#people-error')).toHaveText('Línea 2: “45.5” no es un monto. Escríbelo como 1250,5, sin otros signos.')
})

test('an amount is divided without losing a cent, and the link of a group is whole or nothing', () => {
  for (const [amount, parts] of [[100_0000000n, 3], [1n, 2], [5_0000001n, 3], [60_0000000n, 1]] as const) {
    const shares = split(amount, parts)
    expect(shares).toHaveLength(parts)
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(amount)
  }
  expect(split(100_0000000n, 3)).toEqual([33_3300000n, 33_3300000n, 33_3400000n])

  const all = group()
  const packed = packGroup(all)
  expect(packed).toMatch(/^[\w-]+\.[\w-]+$/)
  expect(unpackGroup(packed)).toEqual(all)
  for (const damaged of [packed.slice(0, -9), packed.slice(9), packed.replace('.', ''), 'hello', '', '.']) expect(unpackGroup(damaged)).toBeUndefined()
  // From the escrow of one person, nobody recognizes the others.
  const each = all.people.map((_, index) => detailsOf(all, index))
  expect(new Set(each.map(({ code }) => code)).size).toBe(all.people.length)
  expect(new Set(each.flatMap(({ subjects }) => subjects)).size).toBe(all.people.length)
  expect(each.some(({ code }) => code === all.secret)).toBe(false)
  expect(detailsOf({ ...all, milestones: 2 }, 0).subjects).toEqual(['Approved: BK77-1-1', 'Approved: BK77-1-2'])
})

test('the payer follows everyone in one page, and what needs attention comes first', async ({ page }) => {
  const all = group()
  const heard = written()
  heard.people[0].progress = { wallet: { state: 'done', transaction: 'b'.repeat(64) }, 0: { state: 'done', transaction: 'c'.repeat(64) } }
  const { asked } = await world(page, all, { heard })
  await own(page, all)
  await page.goto('/')
  await page.locator('#recent').getByRole('link', { name: 'Bakery opening' }).click()
  await expect(page.locator('#title')).toHaveText('Bakery opening')
  await expect(page.locator('#intro')).toHaveText('You pay. What needs attention comes first.')
  await expect(page.locator('#group-worth')).toHaveText('210 XLM')
  await expect(page.locator('#group-parts')).toHaveText('10 XLM paid, 150 XLM in escrow, 50 XLM refunded')
  await expect(names(page)).toHaveText(['Carla Mena', 'Diego Paz', 'Bruno Díaz', 'Félix Sosa', 'Ana Ruiz', 'Eva Gil'])
  await expect(rows(page).locator('.status')).toHaveText([
    'Carla Mena has to choose a wallet.', 'Nobody approved it in time. The money can go back to the payer.', 'dana@gmail.com has to approve it.', 'The day to approve it has passed', /^Paid /, /^Refunded /,
  ])
  await expect(rows(page).first().locator('.due')).toHaveAttribute('data-soon', '')
  await expect(rows(page).nth(3).locator('.due')).toContainText('It can be refunded from')
  await expect(rows(page).nth(1).getByRole('button', { name: 'Refund 40 XLM' })).toBeVisible()
  expect(asked.some(({ path }) => path === '/groups/links')).toBe(false) // everyone has theirs
  await accessible(page)

  // What happened with someone, each thing with its transaction.
  const ana = rows(page).filter({ hasText: 'Ana Ruiz' })
  await ana.locator('summary').click()
  await expect(ana.locator('.history li')).toHaveText([/Deposit made/, /They chose the wallet/, /Postpaid sent them their link/, /10 XLM paid/])
  await expect(ana.locator('.history a')).toHaveCount(3)
  await expect(ana.locator('.history a').last()).toHaveAttribute('href', new RegExp(`${'c'.repeat(64)}$`))

  // The list can be shorter, and the history stays open.
  await page.getByRole('radio', { name: 'To approve 1' }).click()
  await expect(names(page)).toHaveText(['Bruno Díaz'])
  await page.getByRole('radio', { name: 'Everyone 6' }).click()
  await expect(ana.locator('.history')).toBeVisible()

  // Postpaid reminds them in the same thread, once a day.
  const carla = rows(page).filter({ hasText: 'Carla Mena' })
  await carla.getByRole('button', { name: 'Remind them' }).click()
  await expect(page.locator('#group-result')).toContainText('Reminder sent')
  expect(asked.find(({ path }) => path === '/groups/reminders')?.body).toBe(`2\n${packGroup(all)}`)
  await expect(carla.getByText('Remind them')).toHaveCount(0)
  await carla.locator('summary').click()
  await expect(carla.locator('.history')).toContainText('Postpaid reminded them')
  // A message of their own goes from their email, with the subject of that thread.
  const letter = decodeURIComponent((await carla.getByRole('link', { name: 'Write to Carla Mena' }).getAttribute('href'))!)
  expect(letter).toContain('carla@gmail.com')
  expect(letter).toContain('Re: 30 XLM')
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  await page.locator('#language').click()
  await expect(rows(page).nth(1).locator('.status')).toHaveText('Nadie lo aprobó a tiempo. El dinero puede volver a quien paga.')
  await expect(page.locator('#intro')).toHaveText('Tú pagas. Lo que necesita atención va primero.')
})

test('without the mailbox, the payer sends the links from their own email', async ({ page }) => {
  const all = group()
  await world(page, all, { posts: false, lives: PEOPLE.map(() => ({})) })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}`)
  await expect(page.locator('#to-group-approver h2')).toHaveText('Send the approver their link')
  const toApprover = decodeURIComponent((await page.locator('#write-group-approver').getAttribute('href'))!)
  expect(toApprover).toContain('dana@gmail.com')
  expect(toApprover).toContain(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(rows(page).first().locator('.status')).toHaveText('Send Ana Ruiz their link.')
  const write = rows(page).first().getByRole('link', { name: 'Write the email' })
  expect(decodeURIComponent((await write.getAttribute('href'))!)).toContain(`/#/escrow/${all.people[0].id}/`)
  await write.evaluate(link => { link.addEventListener('click', event => event.preventDefault(), { once: true }); (link as HTMLElement).click() })
  // The next one comes up, and this one waits for the wallet.
  await expect(rows(page).filter({ hasText: 'Ana Ruiz' }).locator('.status')).toHaveText('Ana Ruiz has to choose a wallet.')
  await expect(names(page).first()).toHaveText('Bruno Díaz')
  await accessible(page)
})

test('whoever approves has one page for everyone, with one email for each person', async ({ page }) => {
  const all = group()
  await world(page, all, { heard: written() })
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toHaveText('You approve these payments. Each one needs an email of yours.')
  await expect(page.locator('#group-help')).toContainText('Send it from dana@gmail.com without changing the subject')
  // Also for someone who has no wallet yet: the approval waits for it.
  await expect(rows(page).getByRole('link', { name: /^Approve / })).toHaveText(['Approve 30 XLM', 'Approve 20 XLM'])
  await expect(page.getByRole('button', { name: /Refund|Remind/ })).toHaveCount(0)
  await expect(page.getByText('Copy the link of the receiver').filter({ visible: true })).toHaveCount(0)
  const approve = rows(page).first().getByRole('link', { name: 'Approve 30 XLM' })
  const email = decodeURIComponent((await approve.getAttribute('href'))!).replace(/\+/g, ' ')
  expect(email).toContain('Approved: BK77-3')
  expect(email).toContain('pay@')
  await approve.evaluate(link => { link.addEventListener('click', event => event.preventDefault(), { once: true }); (link as HTMLElement).click() })
  await expect(rows(page).first().locator('.status')).toHaveText('Waiting for your email. It can take a minute.')
  await expect(rows(page).first().getByRole('link', { name: 'Open it again' })).toBeVisible()
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  // A link that says something else than Stellar does not open.
  const other = packGroup({ ...all, approver: all.approver, people: all.people.map(person => ({ ...person })), reference: 'Approved: XX11' })
  await page.goto(`/#/approvals/${idOf(all)}/${other}`)
  await expect(page.locator('#title')).toHaveText('Escrow not found')
})
