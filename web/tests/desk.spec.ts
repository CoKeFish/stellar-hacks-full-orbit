import { expect, test } from '@playwright/test'
import { Keypair, StrKey } from '@stellar/stellar-sdk/base'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SMTPServer } from 'smtp-server'
import { signEmail } from '../../circuits/lib/email.ts'
import { newsToken, subjectWith } from '../src/delivery'
import { newCode, pack, signerOf, subjectHash, type Details } from '../src/details'
import { decodeWords, keyHash, readEmail, WALLET_SUBJECT } from '../src/mail'
import { TOKENS } from '../src/money'
import { Failure, Status, type Action, type Record } from '../src/stellar'

// The work of the mailbox, with emails that are really signed and letters that
// really leave, to a mail service of this test. Only Stellar, the DNS and the
// program that makes the proofs are simulated: live.spec.ts has the real ones.

const DAY = 86_400
const now = () => Math.floor(Date.now() / 1000)
const KEY_NAME = '20260707._domainkey.gmail.com'
/** Of someone else, who can sign any email with it. */
const OTHER_NAME = 'mail._domainkey.other.org'
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const newKey = () =>
  crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])

/** What a mail service signs, and what the DNS says of it. */
const service = await newKey()
const published = `"p=${Buffer.from(await crypto.subtle.exportKey('spki', service.publicKey)).toString('base64')}"`
let online = true
const { fetch } = globalThis
// The next file can run in this same process, and it may need the real one.
test.afterAll(() => {
  globalThis.fetch = fetch
})
globalThis.fetch = async url => {
  if (!online || !/dns/.test(String(url))) throw new Error('Nothing else is asked')
  return Response.json({
    Answer: [KEY_NAME, OTHER_NAME].some(name => String(url).endsWith(encodeURIComponent(name))) ? [{ type: 16, data: published }] : [],
  })
}

type Letter = { to: string; raw: string; text: string }
const letters: Letter[] = []
const relay = new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onData(stream, { envelope }, done) {
    const chunks: Buffer[] = []
    stream
      .on('data', chunk => chunks.push(chunk))
      .on('end', () => {
        const raw = Buffer.concat(chunks).toString()
        letters.push({
          to: envelope.rcptTo.map(({ address }) => address).join(),
          raw,
          text: raw.replace(/=\r?\n/g, '').replace(/=3D/g, '='),
        })
        done()
      })
  },
})
await new Promise<void>(open => relay.listen(0, '127.0.0.1', open))
test.afterAll(() => new Promise<void>(closed => relay.close(closed)))
const lettersTo = (person: string) => letters.filter(({ to }) => to === person)
const header = ({ raw }: Letter, name: string) =>
  raw
    .replace(/\r?\n[ \t]+/g, ' ')
    .match(new RegExp(`^${name}: (.*)$`, 'im'))?.[1]
    .trim()

// The mailbox reads its settings when it starts.
const DATA = mkdtempSync(join(tmpdir(), 'mailbox-'))
Object.assign(process.env, {
  DATA_DIR: DATA,
  MAIL_RELAY: `smtp://127.0.0.1:${(relay.server.address() as AddressInfo).port}`,
  MAIL_FROM: 'Postpaid <postpaid@mail.example>',
})
const { outside } = await import('../mailbox/outside')
const { receive, receiveFor } = await import('../mailbox/desk')
const { deliveriesOf, originalFor, progressOf, register, remind } = await import('../mailbox/books')
const { canAsk, sendLinks, tellNews } = await import('../mailbox/letters')
const { entries } = await import('../mailbox/store')
const { readNotebook, writeNotebook } = await import('../mailbox/notebooks')
const { ADDRESS, TryLater } = await import('../mailbox/emails')

/** The escrows of a small Stellar, and what the mailbox sent there. */
const chain = new Map<string, Record>()
const sent: { id: string; action: Action }[] = []
const written: string[] = []
/** What the network says before it works again. */
const trouble: { check: Error[]; prove: Error[] } = { check: [], prove: [] }
const point: [string, string] = ['1', '2']
Object.assign(outside, {
  openAccount: async () => {},
  readEscrow: async (id: string) => structuredClone(chain.get(id)),
  getEscrows: async (ids: string[]) => ids.map(id => structuredClone(chain.get(id))),
  prove: async () => {
    const problem = trouble.prove.shift()
    if (problem) throw problem
    return { proof: { pi_a: point, pi_b: [point, point], pi_c: point } }
  },
  checkEmail: async (id: string, action: Action) => {
    const problem = trouble.check.shift()
    if (problem) throw problem
    if ('milestone' in action && !chain.get(id)!.wallet) throw new Error(`Error(Contract, #${Failure.NoWallet})`)
  },
  sendEmail: async (id: string, action: Action) => {
    const record = chain.get(id)!
    if ('wallet' in action) record.wallet = action.wallet
    else record.outcomes[action.milestone] = { status: Status.Paid, at: BigInt(now()) }
    sent.push({ id, action })
    return 'a'.repeat(64)
  },
  writeDown: async (fingerprint: string) => {
    written.push(fingerprint)
    return 'b'.repeat(64)
  },
} satisfies Partial<{ [name in keyof typeof outside]: unknown }>)

const bytesOf = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'))
type Mail = { from: string; subject: string; body?: string; date?: number; key?: CryptoKey; keyName?: string }
async function mail({ from, subject, body = 'Hi', date = now(), key = service.privateKey, keyName = KEY_NAME }: Mail) {
  const text = await signEmail({
    from: `Someone <${from}>`,
    to: ADDRESS,
    subject,
    body,
    keyName,
    key,
    date: new Date(date * 1000).toUTCString().replace('GMT', '+0000'),
  })
  return bytesOf(text)
}
const hash = keyHash((await readEmail(await mail({ from: 'a@gmail.com', subject: 'Hi' }))).modulus)
const newWallet = () => StrKey.encodeContract(randomBytes(32))

let people = 0
/** An escrow that the mailbox knows, between people that no other test has. */
async function escrow({
  milestones = 1,
  wallet,
  to,
  payer = newWallet(),
  named = {},
}: {
  milestones?: number
  wallet?: string
  to?: string
  payer?: string
  /** Who the contract knows, if the link says someone else. */ named?: { approver?: string; receiver?: string }
} = {}) {
  people++
  const [approver, receiver] = [`dana.${people}@gmail.com`, to ?? `ana.${people}@gmail.com`]
  const [id, code, job] = [randomBytes(32).toString('hex'), newCode(), `Bakery ${people}`]
  const person = (email: string) => ({ email, keys: [KEY_NAME] })
  const details: Details = {
    name: job,
    code,
    approver: person(approver),
    receiver: person(receiver),
    subjects: Array.from({ length: milestones }, (_, index) => `Approved: BK${people}-${index + 1}`),
  }
  chain.set(id, {
    created_at: BigInt(now() - DAY),
    named_at: 0n,
    wallet,
    outcomes: details.subjects.map(() => ({ status: Status.Open, at: 0n })),
    escrow: {
      payer,
      token: TOKENS.USDC,
      approver: [signerOf(named.approver ?? approver, hash, code)],
      receiver: { tag: 'Email', values: [[signerOf(named.receiver ?? receiver, hash, code)]] },
      milestones: details.subjects.map(subject => ({
        amount: 50_0000000n,
        subject: subjectHash(subject, code),
        email_by: BigInt(now() + 5 * DAY),
        refund_from: BigInt(now() + 12 * DAY),
      })),
    },
  })
  const packed = pack(details)
  expect(await register(id, packed)).toBeDefined()
  return { id, packed, link: `${id}/${packed}`, approver, receiver, job, subjects: details.subjects, record: chain.get(id)! }
}
const actionsOf = (escrow: string) => sent.filter(({ id }) => id === escrow).map(({ action }) => action)
const stateOf = (id: string) => Object.fromEntries(Object.entries(progressOf(id) ?? {}).map(([about, { state }]) => [about, state]))

test('an approval waits for the wallet of the receiver, and then pays once', async () => {
  const {
    id,
    approver,
    receiver,
    subjects: [subject],
  } = await escrow()
  const approval = await mail({ from: approver, subject })
  await receive(approval)
  expect(stateOf(id)).toEqual({ 0: 'held' })
  expect(actionsOf(id)).toEqual([])

  const wallet = newWallet()
  await receive(await mail({ from: receiver, subject: WALLET_SUBJECT + wallet }))
  await expect.poll(() => stateOf(id)).toEqual({ 0: 'done', wallet: 'done' })
  expect(actionsOf(id)).toEqual([{ wallet }, { milestone: 0 }])
  // Nothing is left to pay, so it forgot the addresses, the subjects and the emails.
  await expect.poll(() => entries.get(id)!.packed).toBeUndefined()
  const kept = readFileSync(join(DATA, 'escrows', `${id}.json`), 'utf8')
  expect(kept).not.toMatch(/gmail|BK\d/)
  await expect(receive(approval)).rejects.toThrow('No escrow of Postpaid waits for this email')
  expect(actionsOf(id)).toHaveLength(2)
})

test('an approval does not wait for a wallet that arrived at the same time', async () => {
  const {
    id,
    approver,
    receiver,
    subjects: [subject],
  } = await escrow()
  const [approval, choice] = [
    await mail({ from: approver, subject }),
    await mail({ from: receiver, subject: WALLET_SUBJECT + newWallet() }),
  ]
  // Stellar answers about the approval as it was before the wallet, and late.
  const { checkEmail } = outside
  let answer!: () => void
  const late = new Promise<void>(resolve => {
    answer = resolve
  })
  outside.checkEmail = async (id, action, ...rest) => {
    if (!('milestone' in action)) return checkEmail(id, action, ...rest)
    outside.checkEmail = checkEmail
    await late
    throw new Error(`Error(Contract, #${Failure.NoWallet})`)
  }
  const received = receive(approval)
  await expect.poll(() => outside.checkEmail === checkEmail).toBe(true)
  await receive(choice)
  await expect.poll(() => stateOf(id)).toEqual({ wallet: 'done' })
  answer()
  await received
  await expect.poll(() => stateOf(id)).toEqual({ 0: 'done', wallet: 'done' })
})

test('each email approves only its milestone, and only if its person signed it', async () => {
  const { id, approver, subjects, record } = await escrow({ milestones: 2, wallet: newWallet() })
  const [first, second] = subjects
  await expect(receiveFor(id, await mail({ from: 'eve@gmail.com', subject: first }))).rejects.toThrow('This email is from eve@gmail.com')
  await expect(receiveFor(id, await mail({ from: approver, subject: 'Approved' }))).rejects.toThrow('Its subject is “Approved”')
  const other = Buffer.from(await mail({ from: approver, subject: `${first}0` })).toString('latin1')
  await expect(receive(bytesOf(other.replace(`${first}0`, first)))).rejects.toThrow('was changed after it was sent')
  await expect(receive(await mail({ from: approver, subject: first, key: (await newKey()).privateKey }))).rejects.toThrow(
    'was changed after it was sent',
  )
  expect([actionsOf(id), stateOf(id)]).toEqual([[], {}])

  await receive(await mail({ from: approver, subject: second }))
  await expect.poll(() => stateOf(id)).toEqual({ 1: 'done' })
  expect(actionsOf(id)).toEqual([{ milestone: 1 }])
  expect(record.outcomes.map(({ status }) => status)).toEqual([Status.Open, Status.Paid])
  expect(entries.get(id)!.packed).toBeDefined() // the first one still waits
})

test('what the contract refuses is not tried again, and what the network lost is', async () => {
  const {
    id,
    approver,
    subjects: [subject],
  } = await escrow({ wallet: newWallet() })
  const approval = await mail({ from: approver, subject })
  // Before it takes the email. Whoever sent it gets the reason, and so does the page.
  trouble.check.push(new Error('fetch failed'))
  await expect(receive(approval)).rejects.toThrow(TryLater)
  expect(stateOf(id)).toEqual({})
  trouble.check.push(new Error(`Error(Contract, #${Failure.EmailTooEarly})`))
  await expect(receive(approval)).rejects.toThrow('This email was sent before the deposit')
  expect(progressOf(id)).toEqual({ 0: { state: 'failed', problem: 'This email was sent before the deposit. It needs a newer one.' } })

  // After it took it, without the ten seconds that it waits before each attempt.
  const wait = globalThis.setTimeout
  globalThis.setTimeout = ((work: () => void, time: number) => wait(work, time >= 10_000 ? 1 : time)) as typeof wait
  trouble.prove.push(new Error('No memory'), new Error('No memory'))
  await receive(approval)
  await expect.poll(() => stateOf(id)).toEqual({ 0: 'done' })
  globalThis.setTimeout = wait
  expect(actionsOf(id)).toEqual([{ milestone: 0 }])
})

test('a wallet that Stellar could not look at is not refused', async () => {
  const { id, receiver } = await escrow()
  // An account, and not a contract: only the network knows if it can get paid.
  const choice = await mail({ from: receiver, subject: WALLET_SUBJECT + Keypair.random().publicKey() })
  await expect(receive(choice)).rejects.toThrow(TryLater)
  expect(stateOf(id)).toEqual({})
})

test('without the DNS nobody is refused: their mail service sends the email again', async () => {
  const {
    approver,
    subjects: [subject],
  } = await escrow({ wallet: newWallet() })
  const approval = await mail({ from: approver, subject })
  online = false
  await expect(receive(approval)).rejects.toThrow(TryLater)
  online = true
  await receive(approval)
})

test('a delivery is kept closed, leaves its fingerprint on Stellar and reaches whoever approves', async () => {
  const { id, packed, link, approver, receiver, job } = await escrow({ wallet: newWallet() })
  const done = { from: receiver, subject: `Re: ${job}`, body: 'The logo is ready, in two colors.' }
  const email = await mail(done)
  await receive(email)
  await receive(email) // mail services can send it twice
  await expect
    .poll(async () => (await deliveriesOf(link))!.people[0][0])
    .toMatchObject({ milestone: 0, transaction: 'b'.repeat(64), content: { note: done.body, files: [] } })
  const {
    people: [[{ fingerprint }, ...others]],
  } = (await deliveriesOf(link))!
  expect([others, written.filter(other => other === fingerprint)]).toEqual([[], [fingerprint]])
  expect(actionsOf(id)).toEqual([]) // it moves no money

  // Only the link opens it.
  const kept = readFileSync(join(DATA, 'originals', fingerprint))
  for (const open of ['logo is ready', receiver]) expect(kept.includes(open)).toBe(false)
  expect(await originalFor(`${fingerprint}\n${link}`)).toEqual(kept)
  const stranger = await escrow()
  expect(await originalFor(`${fingerprint}\n${stranger.link}`)).toBeUndefined()

  await expect.poll(() => [approver, receiver].map(person => lettersTo(person).length)).toEqual([1, 1])
  expect(lettersTo(approver)[0].text).toContain(`/#/approve/${id}/${packed}`)
  expect(header(lettersTo(receiver)[0], 'Reply-To')).toBe(ADDRESS) // to correct it, they answer

  const text = Buffer.from(await mail({ ...done, body: 'The logo is not ready.' })).toString('latin1')
  await expect(receive(bytesOf(text.replace('is not ready', 'is all ready')))).rejects.toThrow('does not cover its text')
  await expect(receive(await mail({ ...done, body: '' }))).rejects.toThrow('This email is empty')
  await expect(receive(await mail({ ...done, date: now() - 2 * DAY }))).rejects.toThrow('sent before the deposit')
  expect((await deliveriesOf(link))!.people[0]).toHaveLength(1)
})

test('each person gets their link once, and one reminder a day in the same thread', async () => {
  const { id, packed, link, approver, receiver, job } = await escrow()
  expect(await sendLinks(id, 'es')).toBe(true)
  expect(await sendLinks(id, 'es')).toBe(true) // the page asks again after a reload
  const [[toApprover], [toReceiver]] = [approver, receiver].map(lettersTo)
  expect([toApprover, toReceiver].map(letter => header(letter, 'Reply-To'))).toEqual([receiver, approver]) // they answer each other
  expect(toApprover.text).toContain(`/#/approve/${id}/${packed}`)
  expect(toReceiver.text).toContain(`/#/escrow/${id}/${packed}`)
  expect(toReceiver.text).toContain(job)
  expect(toReceiver.text).toContain('testnet de Stellar')

  expect(await remind(`approver\n${link}`)).toBe(true)
  expect(await remind(`approver\n${link}`)).toBe(false)
  await expect.poll(() => lettersTo(approver).length).toBe(2)
  expect(lettersTo(receiver)).toHaveLength(1)
  expect(header(lettersTo(approver)[1], 'In-Reply-To')).toBe(header(toApprover, 'Message-ID'))
  expect(decodeWords(header(lettersTo(approver)[1], 'Subject')!)).toBe(`Re: ${decodeWords(header(toApprover, 'Subject')!)}`)
})

test('nobody can use a link to write to someone who is not in the escrow', async () => {
  const { id, approver, receiver } = await escrow({ named: { approver: 'someone.else@gmail.com' } })
  expect(await sendLinks(id, 'en')).toBe(false)
  expect([approver, receiver].map(person => lettersTo(person).length)).toEqual([0, 1])
  // Nor to fill the mailbox of someone who is.
  const again = await Promise.all(Array.from({ length: 6 }, () => escrow({ to: 'busy@gmail.com' })))
  const left: boolean[] = []
  for (const { id } of again) left.push(await sendLinks(id, 'en receiver'))
  expect(left).toEqual([true, true, true, true, true, false])
  expect(lettersTo('busy@gmail.com')).toHaveLength(5)
})

test('one visitor cannot spend the letters of everyone', async () => {
  const { id, approver, receiver } = await escrow()
  const [busy, other] = ['203.0.113.7', '203.0.113.8']
  expect(canAsk(busy, 39)).toBe(true)
  expect(await sendLinks(id, 'en', busy)).toBe(false) // there is room for one, and they are two
  expect([approver, receiver].flatMap(lettersTo)).toEqual([])
  expect(await sendLinks(id, 'en', other)).toBe(true)
  expect([approver, receiver].map(person => lettersTo(person).length)).toEqual([1, 1])
  expect(await sendLinks(id, 'en', busy)).toBe(true) // nobody is missing now
})

test('whoever asks for the news gets each thing once, until they stop them', async () => {
  const { id, link, approver, job, subjects } = await escrow({ milestones: 2, wallet: newWallet() })
  const [payer, partner, ...others] = ['payer', 'partner', 'third', 'fourth'].map(name => `${name}.${id.slice(0, 6)}@gmail.com`)
  const ask = async (words: string, wanted: boolean, from = payer) =>
    receive(await mail({ from, subject: subjectWith(words, job, await newsToken(link, wanted)) }))
  await ask('News', true)
  await expect.poll(() => lettersTo(payer).length).toBe(1)
  await ask('News', true) // they already get them
  await ask('Avisos', true, partner)
  await expect.poll(() => lettersTo(partner).length).toBe(1)
  await receive(await mail({ from: approver, subject: subjects[0] }))
  await expect.poll(() => lettersTo(payer).length).toBe(2)
  expect(lettersTo(payer)[1].text).toContain('50 USDC')
  expect(header(lettersTo(payer)[1], 'In-Reply-To')).toBe(header(lettersTo(payer)[0], 'Message-ID'))
  expect(header(lettersTo(payer)[1], 'List-Unsubscribe')).toContain(`mailto:${ADDRESS}`)
  await tellNews(entries.get(id))
  expect(lettersTo(payer)).toHaveLength(2)

  await ask('Stop', false)
  expect(entries.get(id)!.news!.map(({ to, language }) => [to, language])).toEqual([[partner, 'es']])
  for (const other of others) await ask('News', true, other)
  await expect(ask('News', true)).rejects.toThrow('Too many people get these news')
  await expect.poll(() => others.map(other => lettersTo(other).length)).toEqual([1, 1])
})

test('nobody asks for the news of another person, or stops them, with an email that they signed themselves', async () => {
  const { id, link, job } = await escrow({ wallet: newWallet() })
  const [payer, victim] = ['payer', 'victim'].map(name => `${name}.${id.slice(0, 6)}@gmail.com`)
  const ask = async (words: string, wanted: boolean, from: string, keyName?: string) =>
    receive(await mail({ from, keyName, subject: subjectWith(words, job, await newsToken(link, wanted)) }))
  const readers = () => (entries.get(id)!.news ?? []).map(({ to }) => to)
  await ask('News', true, payer)
  await expect(ask('News', true, victim, OTHER_NAME)).rejects.toThrow('Another domain signed this email')
  await expect(ask('Stop', false, payer, OTHER_NAME)).rejects.toThrow('Another domain signed this email')
  expect(readers()).toEqual([payer])
  await ask('News', true, 'someone@team.other.org', OTHER_NAME) // a company signs for its teams
  expect(readers()).toEqual([payer, 'someone@team.other.org'])
  expect(lettersTo(victim)).toHaveLength(0)
})

test('nobody finds out the wallet of a person with a deposit for their address, and who already paid them does not ask again', async () => {
  const [to, payer, wallet] = ['private@gmail.com', newWallet(), newWallet()]
  const first = await escrow({ to, payer })
  await receive(await mail({ from: to, subject: WALLET_SUBJECT + wallet }))
  await expect.poll(() => stateOf(first.id)).toEqual({ wallet: 'done' })
  const [stranger, next] = [await escrow({ to }), await escrow({ to, payer })]
  await expect.poll(() => next.record.wallet).toBe(wallet)
  expect([stranger.record.wallet, stateOf(stranger.id)]).toEqual([undefined, {}])
})

test('only who started a notebook writes in it, and one visitor cannot take the room of everyone', async () => {
  const [name, hex] = [randomBytes(32).toString('hex'), () => randomBytes(32).toString('hex')]
  const pass = hex()
  const write = (name: string, version: number, pass: string, from: string) =>
    writeNotebook(name, { version, data: 'bm9pc2U=', pass }, from)
  expect(await write(name, 1, pass, '203.0.113.7')).toBe(true)
  await expect(write(name, 2, hex(), '203.0.113.7')).rejects.toThrow('Another key')
  expect(await write(name, 1, pass, '203.0.113.7')).toBe(false) // another browser wrote it before
  // Every address of the same home network counts as one.
  for (let count = 0; count < 20; count++) expect(await write(hex(), 1, pass, `2001:db8:1:2::${count}`)).toBe(true)
  await expect(write(hex(), 1, pass, '2001:db8:1:2::ffff')).rejects.toThrow('Too many new notebooks')
  expect(await write(hex(), 1, pass, '203.0.113.7')).toBe(true)
  expect(await write(name, 2, pass, '2001:db8:1:2::ffff')).toBe(true) // and nobody loses theirs
  expect(await readNotebook(name)).toEqual({ version: 2, data: 'bm9pc2U=' })
})

test('one email chooses the wallet of all the escrows of a person, also when strangers name them in theirs', async () => {
  const to = 'many@gmail.com'
  // Their links name this person, and their contracts know somebody else.
  const strangers = await Promise.all(
    Array.from({ length: 25 }, (_, index) => escrow({ to, named: { receiver: `nobody.${index}@gmail.com` } })),
  )
  const theirs = await Promise.all(Array.from({ length: 24 }, () => escrow({ to })))
  const wallet = newWallet()
  const choice = await mail({ from: to, subject: WALLET_SUBJECT + wallet })
  await receive(choice)
  const chosen = () => theirs.filter(({ record }) => record.wallet === wallet).length
  await expect.poll(chosen).toBe(24)
  expect(strangers.flatMap(({ id }) => [...actionsOf(id), ...Object.keys(stateOf(id))])).toEqual([])
  // Mail services can send it twice.
  for (const { record } of theirs) record.named_at = BigInt(now())
  await receive(choice)
  expect(theirs.map(({ id }) => [actionsOf(id).length, stateOf(id)])).toEqual(theirs.map(() => [1, { wallet: 'done' }]))
  // The first ones say no, and the others get it anyway.
  const another = newWallet()
  trouble.check.push(...Array.from({ length: 20 }, () => new Error(`Error(Contract, #${Failure.Expired})`)))
  await receive(await mail({ from: to, subject: WALLET_SUBJECT + another, date: now() + 60 }))
  await expect.poll(() => theirs.filter(({ record }) => record.wallet === another).length).toBe(4)
})
