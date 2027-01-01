import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { Account, Address, Contract, nativeToScVal, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { pack } from '../src/details'
import { detailsOf, idOf, packGroup } from '../src/group'
import { TOKENS } from '../src/money'
import { NETWORK } from '../src/stellar'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The add-on for Gmail runs here as it is, with a pretend Gmail around it.

test.skip(({ viewport }) => viewport!.width < 500, 'It does not depend on the screen.')

const code = readFileSync(new URL('../../gmail/Code.js', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../../gmail/appsscript.json', import.meta.url), 'utf8'))
const ID = '7'.repeat(64)
const [ANA, DANA] = ['ana@studio.example', 'dana@studio.example']
const packed = pack({
  name: 'Bakery website',
  code: 5n,
  subjects: ['Approved: K7-1', 'Approved: K7-2'],
  approver: { email: DANA, keys: ['k'] },
  receiver: { email: ANA, keys: ['k'] },
})
const approveLink = `https://postpaid-stellar.vercel.app/#/approve/${ID}/${packed}`

/** What the contract answers about an escrow of 100 USDC in two parts. */
function record({ statuses = [0, 0], wallet = false, due = Date.now() / 1000 + 86400 } = {}) {
  const symbol = (name: string) => nativeToScVal(name, { type: 'symbol' })
  const map = (fields: { [name: string]: xdr.ScVal }) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map(name => new xdr.ScMapEntry({ key: symbol(name), val: fields[name] })),
    )
  const list = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items)
  const long = (value: number) => nativeToScVal(BigInt(Math.floor(value)), { type: 'u64' })
  const signer = nativeToScVal(9n, { type: 'u256' })
  const address = Address.fromString(TOKENS.USDC).toScVal()
  return map({
    created_at: long(1),
    named_at: long(0),
    wallet: wallet ? address : xdr.ScVal.scvVoid(),
    outcomes: list(statuses.map(status => map({ status: nativeToScVal(status, { type: 'u32' }), at: long(0) }))),
    escrow: map({
      payer: Address.fromString('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF').toScVal(),
      token: address,
      receiver: list([symbol('Email'), list([signer])]),
      approver: list([signer]),
      milestones: list(
        [400_000_000n, 600_000_000n].map(amount =>
          map({ amount: nativeToScVal(amount, { type: 'i128' }), subject: signer, email_by: long(due), refund_from: long(due + 604800) }),
        ),
      ),
    }),
  }).toXDR('base64')
}

type Widget = { kind: string; set: { [name: string]: any }; items: any[] }
type Mail = { from: string; to?: string; body: string }
type Person = { progress: object; letters: number[]; handed: object[] }
type Answer = {
  code: number
  record: string
  /** What the mailbox did about the only payment, or about each one of a list. */
  progress?: object
  letters?: number[]
  handed?: object[]
  approver?: number[]
  people?: Person[]
  deliveries?: object[]
  reminded?: number
}
function gmail({
  me = DANA,
  mail,
  answer = { code: 200, record: record() },
  language = 'en',
}: { me?: string; mail?: Mail; answer?: Answer; language?: string } = {}) {
  const make = (kind: string): Widget => {
    const target: Widget = { kind, set: {}, items: [] }
    const proxy: Widget = new Proxy(target, {
      get: (_, name: string) =>
        name in target
          ? target[name as keyof Widget]
          : name === 'build'
            ? () => target
            : (...values: any[]) => {
                if (name.startsWith('add')) target.items.push(...values)
                else target.set[name.slice(3)] = values.length > 1 ? values : values[0]
                return proxy
              },
    })
    return proxy
  }
  const kept = new Map<string, string>()
  const asked: { url: string; payload: string }[] = []
  const drafts: any[] = []
  let token = ''
  const bytes = (text: string, kind: BufferEncoding) => [...new Int8Array(Buffer.from(text, kind))]
  const world: any = createContext({
    CardService: new Proxy(
      {},
      { get: (_, name: string) => (name.startsWith('new') ? () => make(name.slice(3)) : new Proxy({}, { get: (_, value) => value })) },
    ),
    Session: { getActiveUserLocale: () => language, getEffectiveUser: () => ({ getEmail: () => me }) },
    GmailApp: {
      // As the real one, it reads and writes nothing without the token of the open email.
      setCurrentMessageAccessToken(given: string) {
        token = given
      },
      getMessageById: () => {
        if (!mail || !token) throw new Error('Missing access token')
        return {
          getFrom: () => mail.from,
          getTo: () => mail.to ?? me,
          getBody: () => mail.body,
          getPlainBody: () => mail.body,
          createDraftReply: (_: string, options: object) => (drafts.push(options), options),
          createDraftReplyAll: (_: string, options: object) => (drafts.push({ all: true, ...options }), options),
        }
      },
      createDraft: (to: string, subject: string, body: string, options: object) => {
        if (!token) throw new Error('Missing access token')
        const draft = { to, subject, body, ...options }
        drafts.push(draft)
        return draft
      },
    },
    UrlFetchApp: {
      fetchAll: (requests: any[]) =>
        requests.map(request => {
          asked.push(request)
          const stellar = request.url.includes('stellar.org')
          const {
            code,
            record,
            progress = {},
            letters = [],
            handed = [],
            approver = [],
            people = [{ progress, letters, handed }],
            deliveries = [],
            reminded = 202,
          } = answer
          const said = stellar
            ? { result: { results: [{ xdr: record }] } }
            : request.url.endsWith('/deliveries')
              ? { people: people.map(() => deliveries) }
              : { people, approver, sending: false, news: false }
          return {
            getResponseCode: () => (stellar ? 200 : request.url.endsWith('/reminders') ? reminded : code),
            getContentText: () => JSON.stringify(said),
          }
        }),
    },
    Utilities: {
      base64Decode: (text: string) => bytes(text, 'base64'),
      base64DecodeWebSafe: (text: string) => bytes(text, 'base64url'),
      base64Encode: (list: number[]) => Buffer.from(Int8Array.from(list)).toString('base64'),
      newBlob: (list: number[]) => ({ getDataAsString: () => Buffer.from(Int8Array.from(list)).toString('utf8') }),
    },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (name: string) => kept.get(name) ?? null,
        setProperty: (name: string, value: string) => kept.set(name, value),
        deleteProperty: (name: string) => kept.delete(name),
      }),
    },
  })
  runInContext(code, world)
  return { world, asked, drafts, kept }
}
const event = { gmail: { accessToken: 'token', messageId: 'message' } }
/** Everything that a card says, and its buttons. */
const inside = (part: any): Widget[] => (part?.kind ? [part, ...[...Object.values(part.set), ...part.items].flat().flatMap(inside)] : [])
const words = (card: Widget) =>
  inside(card)
    .flatMap(({ set }) => [set.Title, set.Subtitle, set.Header, set.TopLabel, set.Text, set.BottomLabel])
    .filter(value => typeof value === 'string')
    .join('\n')
const buttons = (card: Widget) =>
  inside(card)
    .filter(({ kind }) => kind === 'TextButton')
    .map(({ set }) => ({
      text: set.Text as string,
      url: set.OpenLink?.set.Url as string | undefined,
      run: (set.OnClickAction ?? set.ComposeAction?.[0])?.set as
        { FunctionName: string; Parameters: { [name: string]: string } } | undefined,
    }))

test('the add-on asks the contract of this deployment, and only goes where its manifest says', () => {
  const { asked, world } = gmail({ mail: { from: 'Postpaid <postpaid@codanda.com>', body: approveLink } })
  world.onMessage(event)
  const question = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), {
    fee: '100',
    networkPassphrase: NETWORK.networkPassphrase,
  })
    .addOperation(new Contract(deployment.contract).call('get', xdr.ScVal.scvBytes(Buffer.from(ID, 'hex'))))
    .setTimeout(0)
    .build()
    .toXDR()
  expect(JSON.parse(asked[1].payload).params.transaction).toBe(question)
  expect(asked[0]).toMatchObject({ url: 'https://postpaid.suchima.com/groups', payload: `${ID}/${packed}` })
  for (const { url } of asked) expect(manifest.urlFetchWhitelist.some((prefix: string) => url.startsWith(prefix))).toBe(true)
  for (const [currency, token] of Object.entries(TOKENS))
    expect(code).toContain(`'${Buffer.from(Address.fromString(token).toBuffer()).toString('hex')}': '${currency}'`)
  // Gmail finds the functions by their names.
  const {
    common,
    gmail: { contextualTriggers, composeTrigger },
  } = manifest.addOns
  const named = [
    common.homepageTrigger.runFunction,
    contextualTriggers[0].onTriggerFunction,
    composeTrigger.selectActions[0].runFunction,
    ...[...code.matchAll(/action\('(\w+)'/g)].map(match => match[1]),
  ]
  expect(named.length).toBeGreaterThan(6)
  for (const name of named) expect(typeof world[name], name).toBe('function')
})

test('the approver gets the approval email already written', () => {
  const { world, drafts } = gmail({
    mail: { from: 'Postpaid <postpaid@codanda.com>', body: `<a href="${approveLink}">See it and approve</a>` },
    answer: { code: 200, progress: {}, record: record({ statuses: [1, 0] }) },
  })
  const card = world.onMessage(event)
  expect(words(card)).toContain('100 USDC · 1 of 2 paid')
  const [approve, open, refresh] = buttons(card)
  expect(refresh.run!.FunctionName).toBe('onRefresh')
  expect(approve.text).toBe('Approve 60 USDC')
  expect(open).toMatchObject({ text: 'Open in Postpaid', url: approveLink })
  // Each press is another run of the script.
  world.GmailApp.setCurrentMessageAccessToken('')
  world.onApprove({ ...event, parameters: approve.run!.Parameters })
  expect(drafts).toEqual([{ to: 'pay@postpaid.suchima.com', subject: 'Approved: K7-2', body: 'I approve “Bakery website”.', cc: ANA }])
})

test('nobody else can approve, nor with a link that is not true, late or already in use', () => {
  const mail = { from: DANA, body: approveLink }
  const approvals = (options: Parameters<typeof gmail>[0]) => {
    const card = gmail({ mail, ...options }).world.onMessage(event)
    return { words: words(card), count: buttons(card).filter(({ text }) => text.startsWith('Approve')).length }
  }
  expect(approvals({}).count).toBe(2)
  expect(approvals({ me: 'other@mail.example' })).toMatchObject({
    count: 0,
    words: expect.stringContaining(`Only an email from ${DANA} approves it.`),
  })
  expect(approvals({ me: ANA })).toMatchObject({ count: 0, words: expect.stringContaining('Choose where you want the money.') })
  expect(approvals({ answer: { code: 422, progress: {}, record: record() } })).toMatchObject({
    count: 0,
    words: expect.stringContaining('This link is not about that escrow.'),
  })
  expect(approvals({ answer: { code: 503, progress: {}, record: record() } })).toMatchObject({
    count: 0,
    words: expect.stringContaining('could not be reached'),
  })
  expect(approvals({ answer: { code: 200, progress: {}, record: record({ due: 1000 }) } })).toMatchObject({
    count: 0,
    words: expect.stringContaining('Ready for a refund'),
  })
  expect(approvals({ answer: { code: 200, progress: { 0: { state: 'proving' } }, record: record() } })).toMatchObject({
    count: 1,
    words: expect.stringContaining('is proving it'),
  })
})

test('the panel remembers what was opened, in the language of Gmail', () => {
  const { world } = gmail({ language: 'es', mail: { from: 'x@y.example', body: approveLink } })
  expect(words(world.onHome())).toContain('Aquí quedan los que abras desde un correo.')
  world.onMessage(event)
  const home = world.onHome()
  expect(words(home)).toContain('Bakery website')
  expect(words(home)).toContain('100 USDC · Espera el correo')
  // Gmail keeps the panel as it was until the person asks.
  expect(words(world.onRefresh({ parameters: {} }))).toContain('100 USDC · Espera el correo')
  const again = buttons(world.onMessage(event)).find(({ text }) => text === 'Actualizar')!
  expect(words(world.onRefresh({ ...event, parameters: again.run!.Parameters }))).toContain('Bakery website')
  // With no email open, Gmail does not let the panel write, so the page of the approver does it.
  const {
    set: { OnClickAction: opening },
  } = inside(home).find(({ set }) => set.OnClickAction)!
  expect(buttons(world.onDeposit({ parameters: opening.set.Parameters }))[0]).toMatchObject({ text: 'Aprobar 40 USDC', url: approveLink })
})

test('next to an email from someone, the panel shows their payments and how they are going', () => {
  const list = {
    name: 'Bakery opening',
    secret: 5n,
    reference: 'Approved: K8',
    approver: { email: DANA, keys: ['k'] },
    milestones: 2,
    keys: { 'studio.example': ['k'] },
    people: [
      ['Ana Ruiz', ANA, 'Logo design'],
      ['Bruno Díaz', 'bruno@studio.example', ''],
    ].map(([name, email, job], index) => ({ id: String(index + 7).repeat(64), name, email, job })),
  }
  const link = (view: string) => `https://postpaid-stellar.vercel.app/#/${view}/${idOf(list)}/${packGroup(list)}`
  const answer: Answer = {
    code: 200,
    people: [
      { progress: {}, letters: [], handed: [] },
      { progress: {}, letters: [], handed: [] },
    ],
    record: record(),
  }

  // Whoever pays brings the link of their follow-up once.
  const payer = gmail({ me: 'client@bakery.example', mail: { from: `Ana Ruiz <${ANA}>`, body: 'How is it going?' }, answer })
  expect(words(payer.world.onMessage(event))).not.toContain('Their payments')
  expect(words(payer.world.onAdd({ formInput: { link: 'hello' } }))).toContain('not a whole link')
  payer.asked.length = 0
  expect(words(payer.world.onAdd({ formInput: { link: link('follow-up') } }))).toContain('Bruno Díaz')
  // One question about the link, and one for each person.
  expect(payer.asked.map(({ url }) => url)).toEqual([
    'https://postpaid.suchima.com/groups',
    ...list.people.map(() => 'https://soroban-testnet.stellar.org/'),
  ])
  expect(payer.asked[0].payload).toBe(packGroup(list))
  const home = payer.world.onHome()
  expect(words(home)).toContain('Bakery opening')
  expect(words(home)).toContain('2 people')

  // Then every email from Ana shows what is hers, and not what others get.
  const next = payer.world.onMessage(event)
  expect(words(next)).toContain('Their payments')
  expect(words(next)).toContain('Logo design')
  expect(words(next)).toContain('100 USDC · Waiting for the email')
  expect(words(next)).not.toContain('Bruno')
  const {
    set: { OnClickAction: opening },
  } = inside(next).find(({ kind, set }) => kind === 'DecoratedText' && set.OnClickAction)!
  const hers = payer.world.onDeposit({ ...event, parameters: opening.set.Parameters })
  expect(words(hers)).toContain(`${ANA} has to choose a wallet.`)
  expect(words(hers)).toContain('Approved: K8-1-1')
  expect(buttons(hers).map(({ text }) => text)).toEqual(['Open in Postpaid', 'Refresh'])
  expect(buttons(hers)[0].url).toBe(link('follow-up'))

  // Whoever approves opens the only email of Postpaid, and writes one for each person.
  const { world, drafts } = gmail({
    mail: { from: 'Postpaid <postpaid@codanda.com>', body: `<a href="${link('approvals')}">See them</a>` },
    answer,
  })
  const everyone = world.onMessage(event)
  expect(words(everyone)).toContain('0 of 2 people paid')
  const second = inside(everyone).filter(({ kind, set }) => kind === 'DecoratedText' && set.OnClickAction)[1].set.OnClickAction.set
    .Parameters
  const approve = buttons(world.onDeposit({ ...event, parameters: second })).find(({ text }) => text === 'Approve 60 USDC')!
  world.onApprove({ ...event, parameters: approve.run!.Parameters })
  expect(drafts).toMatchObject([{ to: 'pay@postpaid.suchima.com', subject: detailsOf(list, 1).subjects[1], cc: 'bruno@studio.example' }])

  // A list that is not true shows nobody.
  const forged = gmail({ mail: { from: 'x@y.example', body: link('approvals') }, answer: { ...answer, code: 422 } })
  expect(words(forged.world.onMessage(event))).toContain('This link is not about that escrow.')
  expect(buttons(forged.world.onMessage(event)).map(({ text }) => text)).toEqual(['Open in Postpaid'])
})

test('the panel shows what was delivered, and reminds whoever has to act', () => {
  const yesterday = Date.now() - 2 * 86_400_000
  const at = Date.UTC(2026, 11, 30, 12) / 1000
  const content = { note: 'The <menu> is online: https://studio.example/menu.', files: [{ name: 'menu.pdf', size: 4 }] }
  const answer: Answer = {
    code: 200,
    record: record({ wallet: true }),
    letters: [yesterday],
    approver: [yesterday],
    handed: [{ milestone: 0, fingerprint: 'a'.repeat(64), at }],
    deliveries: [{ milestone: 0, at, content }],
  }
  const depositLink = approveLink.replace('approve', 'deposit')
  const payer = gmail({ me: 'client@bakery.example', mail: { from: ANA, body: depositLink }, answer })
  const card = payer.world.onMessage(event)
  expect(words(card)).toContain('100 USDC · Delivered, to approve')
  expect(words(card)).toContain('The &#60;menu&#62; is online: https://studio.example/menu.')
  expect(words(card)).toContain('menu.pdf')
  expect(words(card)).toContain(`Signed by ${ANA}`)
  expect(buttons(card).find(({ text }) => text === 'Open what they delivered')!.url).toBe('https://studio.example/menu')
  const remind = buttons(card).find(({ text }) => text === 'Remind them')!
  payer.asked.length = 0
  const after = payer.world.onRemind({ ...event, parameters: remind.run!.Parameters })
  expect(payer.asked[0]).toMatchObject({ url: 'https://postpaid.suchima.com/groups/reminders', payload: `approver\n${ID}/${packed}` })
  expect(words(after.set.Notification)).toBe('Reminder sent')

  const texts = (options: Parameters<typeof gmail>[0]) =>
    buttons(gmail({ mail: { from: DANA, body: depositLink }, ...options }).world.onMessage(event)).map(({ text }) => text)
  // Once a day, never to oneself, and never before they got their link.
  expect(texts({ me: 'client@bakery.example', answer: { ...answer, approver: [yesterday, Date.now()] } })).not.toContain('Remind them')
  expect(texts({ me: 'client@bakery.example', answer: { ...answer, approver: [] } })).not.toContain('Remind them')
  expect(texts({ me: DANA, answer })).toEqual([
    'Approve 40 USDC',
    'Approve 60 USDC',
    'Open what they delivered',
    'Open in Postpaid',
    'Refresh',
  ])
  // Whoever has no wallet yet is the one who has to act.
  const waiting = gmail({
    me: 'client@bakery.example',
    mail: { from: ANA, body: depositLink },
    answer: { ...answer, record: record(), handed: [] },
  })
  expect(buttons(waiting.world.onMessage(event)).find(({ text }) => text === 'Remind them')!.run!.Parameters.who).toBe('0')
  // The receiver says it from here.
  expect(texts({ me: ANA, answer: { ...answer, handed: [] } })).toEqual(['Deliver the job', 'Open in Postpaid', 'Refresh'])
  const receiver = gmail({ me: ANA, mail: { from: DANA, body: depositLink }, answer: { ...answer, handed: [] } })
  const deliver = buttons(receiver.world.onMessage(event)).find(({ text }) => text === 'Deliver the job')!
  receiver.world[deliver.run!.FunctionName]({ ...event, parameters: deliver.run!.Parameters })
  expect(receiver.drafts.at(-1)).toMatchObject({ to: 'pay@postpaid.suchima.com', subject: 'Delivered: Bakery website, milestone 1' })
  expect(texts({ me: ANA, answer })).toContain('Remind them')
})

test('a deadline is the same day that the payer chose, wherever they live', () => {
  const { world } = gmail()
  for (const zone of ['-11:00', '-05:00', '+00:00', '+05:30', '+11:00']) {
    expect(runInContext(`day(${Date.parse(`2027-01-12T23:59:59${zone}`) / 1000})`, world), zone).toBe('January 12')
  }
})

test('without permission to read, the panel asks for a click', () => {
  const { world, asked } = gmail()
  expect(buttons(world.onMessage(event))).toMatchObject([{ text: 'Use this email', run: { FunctionName: 'onRead' } }])
  expect(asked).toEqual([])
})

test('an email opens a deposit with its sender, who can never choose who approves', async ({ page }) => {
  const { world, asked } = gmail({ me: 'client@bakery.example', mail: { from: 'Ana Ruiz <Ana+web@studio.example>', body: 'Hello' } })
  const [deposit] = buttons(world.onMessage(event))
  expect(asked).toEqual([])
  expect(deposit.url).toBe('https://postpaid-stellar.vercel.app/#/new/for/receiver=ana%2Bweb%40studio.example')
  await page.route(/soroban-testnet\.stellar\.org|\/escrows\/|\/health$/, route => route.abort())
  await page.goto(`/${new URL(deposit.url!).hash}`)
  await expect(page.locator('#receiver')).toHaveValue('ana+web@studio.example')
  await page.goto('/#/new/for/receiver=ana%40studio.example&amount=12.5&name=Menu&approver=thief%40mail.example')
  await expect(page.locator('#receiver')).toHaveValue('ana@studio.example')
  await expect(page.locator('#amount, [name=amount]').first()).toHaveValue('12.5')
  await expect(page.locator('#name')).toHaveValue('Menu')
  await expect(page.locator('#approver')).toHaveValue('')
  await expect(page.locator('#intro')).toContainText('check them before you continue')
  // Going away and back keeps what the payer changed.
  await page.locator('#receiver').fill('other@studio.example')
  await page.goto('/#/receive')
  await page.goBack()
  await expect(page.locator('#receiver')).toHaveValue('other@studio.example')
})

test('the receiver asks for a deposit from the email they are writing', () => {
  const { world, drafts } = gmail({ me: ANA, mail: { from: 'client@bakery.example', body: 'Hi' } })
  const formInput = { job: 'Menu <b>', amount: '12,5' }
  expect(buttons(world.onCompose()[0])).toMatchObject([{ text: 'Put it in the email', run: { FunctionName: 'onInsert' } }])
  const [html] = inside(world.onInsert({ formInput }).set.UpdateDraftBodyAction)[0].items
  expect(html).toContain('12.5 USDC for “Menu &#60;b&#62;”')
  expect(html).toContain('#/new/for/receiver=ana%40studio.example&#38;name=Menu%20%3Cb%3E&#38;amount=12.5"')
  world.onAnswer({ ...event, formInput: {} })
  expect(drafts[0].htmlBody).toContain('Can you put the payment in escrow?')
  expect(drafts[0].all).toBeUndefined()
  const sent = gmail({ me: ANA, mail: { from: `Ana <${ANA}>`, to: 'client@bakery.example', body: 'Hi' } })
  sent.world.onAnswer({ ...event, formInput: {} })
  expect(sent.drafts[0].all).toBe(true)
})

test('whoever wants to try it copies the two files from the page', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#/gmail')
  await expect(page.locator('#title')).toHaveText('Postpaid inside Gmail')
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map(node => node.target)])).toEqual([])
  for (const [name, content] of [
    ['Copy Code.gs', code],
    ['Copy appsscript.json', JSON.stringify(manifest, null, 2)],
  ]) {
    await page.getByRole('button', { name }).click()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(name.endsWith('json') ? JSON.stringify(JSON.parse(copied), null, 2) : copied).toBe(content)
  }
})
