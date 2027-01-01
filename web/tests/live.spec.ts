import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTransport } from 'nodemailer'
import { SMTPServer } from 'smtp-server'
import { signEmail } from '../../circuits/lib/email.ts'
import { samples } from '../samples'
import { fingerprintOf, unseal } from '../src/delivery'
import { pack, unpack } from '../src/details'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet. The mailbox makes the proofs, except in the
// first test, which does without it and needs the prover files in this computer.
// VITE_MAILBOX_URL chooses another mailbox, and MAILBOX_SMTP its mail server.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.use({ actionTimeout: 20_000 })
test.describe.configure({ timeout: 240_000, mode: 'parallel' })

/** A wallet that exists on Testnet. */
const WALLET = samples.flight.claim.claimant

type Passkey = { credentialId: string; isResidentCredential: boolean; privateKey: string; signCount: number }
/**
 * A clean browser on a device with a fingerprint reader, which can start with
 * the passkeys of another. The simulated reader can also give the secret with
 * which people sign in, but then it locks after a wrong finger, and that secret
 * does not travel with a copied passkey.
 */
async function device(browser: Browser, { passkeys = [], prf = false }: { passkeys?: Passkey[]; prf?: boolean } = {}) {
  const page = await (await browser.newContext()).newPage()
  await quiet(page)
  const reader = await page.context().newCDPSession(page)
  await reader.send('WebAuthn.enable')
  const { authenticatorId } = await reader.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: prf,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  for (const credential of passkeys) await reader.send('WebAuthn.addCredential', { authenticatorId, credential })
  const read = async () => (await reader.send('WebAuthn.getCredentials', { authenticatorId })).credentials
  /** Whether the reader recognizes the next finger. */
  const recognize = (isUserVerified: boolean) => reader.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified })
  return { page, passkeys: read, recognize }
}

/** Deposits in the demo, whose people are simulated. */
async function deposit(page: Page, first: string, amounts: string[], receiver = 'ana@studio.example') {
  await page.goto('/#/demo')
  await expect(page.locator('#receiver')).toHaveValue('ana@studio.example')
  await page.locator('#receiver').fill(receiver)
  await page.locator('#deposit').click()
  await expect(page.locator('#approver')).toBeVisible()
  await page.locator('#deposit').click()
  await page.locator('#name').fill('Bakery website')
  await page.locator('#edit-subjects').click()
  await page.locator('[name=subject]').fill(first)
  await page.locator('[name=amount]').fill(amounts[0])
  for (const amount of amounts.slice(1)) {
    await page.locator('#add').click()
    await page.locator('[name=amount]').last().fill(amount)
  }
  await page.getByRole('button', { name: /^Deposit [\d.]+ USDC$/ }).click()
  await deposited(page)
}
async function deposited(page: Page, name = 'Bakery website') {
  // The title first: the rest may still show the escrow before this one.
  await expect(page.locator('#title')).toHaveText(name, { timeout: 40_000 })
  await expect(page.locator('#worth-of')).toHaveText('In escrow')
  expect(await page.evaluate(key => localStorage.getItem(key), STORE)).toContain('Bakery website')
}
const STORE = `postpaid:escrows:${deployment.contract}`
/**
 * The mailbox writes to the people of an escrow, and the tests use addresses
 * that may belong to somebody. So no test asks it, except the one that has its
 * own mail server.
 */
const quiet = (page: Page) => page.context().route(/\/links$/, route => route.abort())
/** The step of a list that is open. There is only one. */
const step = (page: Page, list: '#share' | '#collect') => page.locator(`${list} [aria-current=step] > h2`)
/** Presses a link that opens an email, without opening the mail app. */
const press = (link: Locator) =>
  link.evaluate(element => {
    element.addEventListener('click', event => event.preventDefault(), { once: true })
    ;(element as HTMLElement).click()
  })
/** In the demo, whoever deposits can also see the pages of the other people. */
async function as(page: Page, role: 'The payer' | 'The approver' | 'The receiver' | 'Payer and approver') {
  await page.locator('#roles').getByRole('link', { name: role }).click()
  await expect(page.locator('#roles [aria-current]')).toHaveText(role, { timeout: 20_000 })
}
const linkOf = async (page: Page, role: string) =>
  new URL((await page.locator('#roles').getByRole('link', { name: role }).getAttribute('href'))!, page.url()).href
async function simulated(page: Page) {
  const download = page.waitForEvent('download')
  await page.locator('#simulated-download').click()
  return (await download).path()
}

/** The transactions about an escrow that the account of this one sent, as Stellar keeps them. */
async function writtenOnStellar(hash: string, escrow: string) {
  const read = async (path: string) => (await fetch(`https://horizon-testnet.stellar.org/${path}`)).json()
  const { source_account } = await read(`transactions/${hash}`)
  const { _embedded } = await read(`accounts/${source_account}/transactions?order=desc&limit=100`)
  return (_embedded.records as { envelope_xdr: string }[])
    .map(({ envelope_xdr }) => Buffer.from(envelope_xdr, 'base64').toString('latin1'))
    .filter(text => text.includes(Buffer.from(escrow, 'hex').toString('latin1')))
}

/** As if the mailbox were down: then the browser makes the proof. */
const withoutMailbox = (page: Page) => page.context().route(/\/(escrows\/|groups)/, route => route.abort())

test('someone with only the link collects each milestone with its own email, also without the mailbox', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving in the browser needs a computer')
  await withoutMailbox(page)
  // Two escrows wait for the same words. Each needs its own approval.
  await deposit(page, 'Approved: BK5519-1', ['50'], WALLET)
  await as(page, 'The receiver')
  const older = await simulated(page)
  await deposit(page, 'Approved: BK5519-1', ['7', '11.5'], WALLET)
  await expect(page.locator('#worth')).toHaveText('18.5 USDC')
  const link = await linkOf(page, 'The receiver')
  await as(page, 'The receiver')
  const email = await simulated(page)

  // Another person: a clean browser, without a wallet.
  const receiver = await (await browser.newContext()).newPage()
  await withoutMailbox(receiver)
  await receiver.goto(link)
  await expect(receiver.locator('#ledger strong')).toHaveText(['Approved: BK5519-1', 'Approved: BK5519-2'], { timeout: 20_000 })
  await expect(receiver.locator('#share')).toBeHidden()
  await expect(receiver.locator('#roles')).toBeHidden()
  await expect(receiver.locator('#intro')).toContainText('You receive this money')
  await expect(receiver.locator('#simulate')).toBeHidden()
  await expect(step(receiver, '#collect')).toHaveText('Get the money') // the payer already wrote the wallet

  // The wrong email is refused before any download.
  await receiver
    .locator('#received-file')
    .setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(receiver.locator('#escrow-result')).toContainText('This email is from alerts@regional-air.example')
  await receiver.locator('#received-file').setInputFiles(older)
  await expect(receiver.locator('#escrow-result')).toContainText('sent before the deposit', { timeout: 20_000 })

  // The public site has no prover files. If their copy is down too, it can only say so.
  await receiver.route('**/prover/manifest.json', route => route.fulfill({ status: 404 }))
  await receiver.route('https://cokefish.github.io/**', route => route.abort())
  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#escrow-result')).toContainText('Postpaid does not answer now', { timeout: 20_000 })
  const taken: string[] = []
  await receiver.route(`https://cokefish.github.io/stellar-hacks-full-orbit/prover-${deployment.contract.slice(0, 8)}/*`, route => {
    const file = route.request().url().split('/').pop()!
    taken.push(file)
    return route.fulfill({
      path: fileURLToPath(new URL(`../public/prover/${file}`, import.meta.url)),
      headers: { 'access-control-allow-origin': '*' },
    })
  })

  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#escrow-result')).toContainText('7 USDC sent', { timeout: 120_000 })
  expect(taken).toContain('key.0.bin')
  await expect(receiver.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
  await expect(receiver.locator('#worth-of')).toHaveText('7 USDC paid, 11.5 USDC in escrow')
  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#escrow-result')).toContainText('already paid or refunded', { timeout: 20_000 })

  // A link that was changed on the way does not open.
  await receiver.goto(link.replace(/.{12}$/, 'AAAAAAAAAAAA'))
  await expect(receiver.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })

  // The payer sees it too, and the second milestone still waits.
  await page.reload()
  await expect(page.locator('#ledger .place').first()).toHaveAttribute('data-state', 'paid', { timeout: 20_000 })
  await expect(page.locator('#ledger .place').last()).toHaveAttribute('data-state', 'open')
  await expect(page.locator('#simulate')).toBeVisible()
})

/** Every text that leaves the browser for the network of Stellar or anyone else, also inside base64. */
function sentBy(page: Page) {
  const sent: string[] = []
  page.context().on('request', request => {
    if (/\/(escrows\/|groups)/.test(request.url())) return // the mailbox does read it
    const body = request.postData() ?? ''
    sent.push(
      request.url(),
      body,
      ...[...body.matchAll(/[A-Za-z0-9+/=]{40,}/g)].map(match => Buffer.from(match[0], 'base64').toString('latin1')),
    )
  })
  return sent
}

test('a payer who also approves is guided from the wallet to the approval', async ({ browser }, testInfo) => {
  const { page, passkeys, recognize } = await device(browser)
  const button = page.locator('#deposit')
  // Real addresses. Only the public keys of their domain are read, and nothing is sent.
  await page.goto(`${testInfo.project.use.baseURL}/#/new`)
  await page.locator('#receiver').fill('postpaid.receiver@gmail.com')
  await page.locator('#receiver').press('Enter')
  await page.locator('#approver').fill('postpaid.payer@gmail.com')
  await page.locator('#approver').press('Enter')
  await page.locator('#name').fill('Bakery website')
  await page.locator('[name=amount]').fill('20')
  await page.locator('#add').click()
  await page.locator('[name=amount]').last().fill('30')
  const subject = await page.locator('[name=subject]').last().inputValue()
  // One button creates the wallet and pays. This finger works once, and then it does not.
  await expect(button).toHaveText('Deposit 50 USDC')
  await button.click()
  await expect(page.locator('#wallet-link')).toHaveText('My wallet', { timeout: 60_000 })
  await recognize(false)
  // Without the right finger, nothing moves and nothing is kept.
  await expect(page.locator('#deposit-result')).toContainText('It was not confirmed', { timeout: 60_000 })
  expect(await page.evaluate(key => localStorage.getItem(key) ?? '[]', STORE)).toBe('[]')
  await expect(page.locator('#wallets-status')).toContainText('which has 1,000 USDC', { timeout: 20_000 })
  await recognize(true)
  await button.click()
  await deposited(page)

  // Nothing of the demo, and one thing to do at a time.
  await expect(page.locator('#demo')).toBeHidden()
  await expect(page.locator('#intro')).toContainText('You pay and approve.')
  await expect(page.locator('#collect')).toBeHidden()
  await expect(step(page, '#share')).toHaveText('Send them their link')
  await expect(page.locator('#escrow .primary:visible')).toHaveCount(1)
  const invitation = new URL((await page.locator('#send-links').getAttribute('href'))!)
  // A phone opens its mail app, and a computer the mail of the payer in the browser.
  expect(invitation.searchParams.get('to') ?? invitation.pathname).toBe('postpaid.receiver@gmail.com')
  if (invitation.protocol === 'https:') expect(invitation.searchParams.get('authuser')).toBe('postpaid.payer@gmail.com')
  const theirs = invitation.searchParams.get('body')!.split('\n').pop()!
  expect(theirs).toContain('/#/escrow/')
  await press(page.locator('#send-links'))
  await expect(step(page, '#share')).toHaveText('Approve when the job is done')
  // The email of the first milestone opens from here, and the rest are one link away.
  await expect(page.locator('#send-approver')).toHaveText('Approve 20 USDC')
  await expect(page.locator('#to-approver .now')).toContainText(subject.replace(/2$/, '1'))
  const own = new URL((await page.locator('#send-approver').getAttribute('href'))!)
  expect(own.searchParams.get('to') ?? own.pathname).toMatch(/^pay@/)
  expect(own.searchParams.get('cc')).toBe('postpaid.receiver@gmail.com')
  await press(page.locator('#send-approver'))
  await expect(page.locator('#send-approver')).toHaveText('Open it again')
  await expect(page.locator('#to-approver .waiting')).toContainText('Waiting for your email')
  await page.getByRole('link', { name: 'See every milestone' }).click()
  await expect(page.locator('#intro')).toContainText('You approve')
  await expect(page.locator('#approval-amount')).toHaveText('50 USDC')

  // The page of the approver also works with nothing but its link.
  const approver = await (await browser.newContext(testInfo.project.use)).newPage()
  const link = page.url()
  await approver.goto(link)
  const last = approver.getByRole('link', { name: 'Approve 30 USDC' })
  await expect(last).toBeVisible({ timeout: 20_000 })
  await expect(approver.locator('#approval-from')).toHaveText('postpaid.payer@gmail.com')
  const email = new URL((await last.getAttribute('href'))!)
  const written = (...names: string[]) => names.map(name => email.searchParams.get(name)).find(Boolean)
  expect(written('subject', 'su')).toBe(subject)
  expect(written('to') ?? email.pathname).toMatch(/^pay@/)
  expect(written('cc')).toBe('postpaid.receiver@gmail.com') // everyone keeps the record
  await press(last)
  await expect(approver.locator('#approval-done')).toContainText('Did you send it?')
  const { violations } = await new AxeBuilder({ page: approver }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations).toEqual([])
  expect(await approver.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // The receiver starts with a wallet, and only has to send one email.
  await approver.goto(theirs)
  await expect(step(approver, '#collect')).toHaveText('Choose your wallet', { timeout: 20_000 })
  await approver.locator('#write-address').click()
  await approver.locator('#wallet').fill(WALLET)
  await approver.locator('#use-wallet').click()
  await expect(step(approver, '#collect')).toHaveText('Confirm it with an email')
  await expect(approver.locator('#escrow .primary:visible')).toHaveCount(1)
  const choice = new URL((await approver.locator('#write').getAttribute('href'))!)
  expect(choice.searchParams.get('to') ?? choice.pathname).toMatch(/^pay@/)
  expect(choice.searchParams.get('subject') ?? choice.searchParams.get('su')).toBe(`Send my Postpaid money to ${WALLET}`)
  await press(approver.locator('#write'))
  await expect(approver.locator('#confirm-wait')).toBeVisible()
  await expect(approver.locator('#write')).toHaveText('Open it again')
  await approver.goto(link.replace(/.{12}$/, 'AAAAAAAAAAAA'))
  await expect(approver.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })

  // The same passkey on another device opens the same wallet, which can pay anyone.
  const other = (await device(browser, { passkeys: await passkeys() })).page
  await other.goto(`${new URL(page.url()).origin}/#/wallet`)
  await other.locator('#find-wallet').click()
  await expect(other.locator('#balance-USDC')).toHaveText('950 USDC', { timeout: 60_000 })
  // A reader that gives no secret opens the wallet too, and the page says what stays here.
  await expect(other.locator('#account-note')).toHaveText('Your escrows are only in this browser.')
  await expect(other.locator('#sign-out')).toBeHidden()
  await other.locator('#send-to').fill(deployment.contract)
  await other.locator('#send-amount').fill('5000')
  await other.getByRole('button', { name: 'Send' }).click()
  // The escrows live there, but nobody could take out what someone sends.
  await expect(other.locator('#wallet-result')).toContainText('is not a wallet', { timeout: 30_000 })
  await other.locator('#send-to').fill(samples.flight.claim.claimant)
  await other.getByRole('button', { name: 'Send' }).click()
  await expect(other.locator('#wallet-result')).toContainText('does not have enough USDC', { timeout: 30_000 })
  await other.locator('#send-amount').fill('1.5')
  await other.getByRole('button', { name: 'Send' }).click()
  await expect(other.locator('#wallet-result')).toContainText('1.5 USDC sent', { timeout: 60_000 })
  await expect(other.locator('#balance-USDC')).toHaveText('948.5 USDC')
  await expect(other.locator('#send-receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
})

test('whoever signs in finds their escrows in a clean browser, and nobody else can read them', async ({ browser }, testInfo) => {
  const { page } = await device(browser, { prf: true })
  const home = `${testInfo.project.use.baseURL}/#/`
  // An extension of this browser keeps the requests to sign and shows nothing.
  await page.addInitScript(() => {
    Object.defineProperty(navigator.credentials, 'get', { get: () => () => new Promise(() => {}), set: () => {} })
  })
  const askTheBrowser = () => page.locator('#passkey-help').getByRole('button').click({ timeout: 90_000 })
  const saved: string[] = []
  page.on('request', request => {
    if (request.url().includes('/notebooks/') && request.method() === 'POST') saved.push(request.postData()!)
  })
  await page.goto(`${home}new`)
  await page.locator('#receiver').fill('postpaid.receiver@gmail.com')
  await page.locator('#receiver').press('Enter')
  await page.locator('#approver').fill('postpaid.payer@gmail.com')
  await page.locator('#approver').press('Enter')
  await page.locator('#name').fill('Bakery website')
  await page.locator('[name=amount]').fill('12')
  await page.locator('#deposit').click()
  await askTheBrowser()
  await deposited(page)
  await expect.poll(() => saved.length, { timeout: 20_000 }).toBe(1)
  const { data } = JSON.parse(saved[0])
  expect(Buffer.from(data, 'base64').toString('latin1')).not.toMatch(/Bakery|gmail|receiver/)

  // Another browser with the same passkey, as when a phone and a computer share it.
  const clean = async () => {
    await page.goto('about:blank')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Storage.clearDataForOrigin', { origin: new URL(home).origin, storageTypes: 'all' })
    await page.goto(home)
    await expect(page.locator('#wallet-link')).toHaveText('Sign in')
    await expect(page.locator('#recent')).toBeHidden()
  }
  await clean()
  await page.locator('#wallet-link').click()
  await expect(page.locator('#intro')).toContainText('It is optional')
  await page.locator('#find-wallet').click()
  await askTheBrowser() // this clean browser does not know it yet
  await expect(page.locator('#balance-USDC')).toHaveText('988 USDC', { timeout: 60_000 })
  await expect(page.locator('#title')).toHaveText('My wallet')
  await expect(page.locator('#account-note')).toContainText('saved, encrypted')
  await page.goto(`${home}new`)
  await expect(page.locator('#receiver-known button')).toHaveText('postpaid.receiver@gmail.com')
  await page.goto(home)
  await page.locator('#recent a').click()
  await expect(page.locator('#title')).toHaveText('Bakery website', { timeout: 20_000 })
  await expect(page.locator('#intro')).toContainText('You pay and approve.')

  // Signing out leaves nothing of the person here, and everything comes back with the passkey.
  await page.goto(`${home}wallet`)
  await page.locator('#sign-out').click()
  await expect(page.locator('#wallet-link')).toHaveText('Sign in', { timeout: 20_000 })
  await expect(page.locator('#recent')).toBeHidden()
  expect(await page.evaluate(() => Object.values(localStorage).filter(value => /Bakery|gmail|"key"/.test(value)))).toEqual([])
  await page.goto(`${home}wallet`)
  await page.locator('#find-wallet').click()
  await expect(page.locator('#account-note')).toContainText('saved, encrypted', { timeout: 60_000 })
  await page.goto(home)
  await expect(page.locator('#recent a')).toHaveCount(1)
})

test('the owner of an email gets paid in a wallet made with a fingerprint, and no email reaches Stellar', async ({
  page: payer,
  browser,
}) => {
  const { page } = await device(browser)
  const sent = [sentBy(payer), sentBy(page)]
  await deposit(payer, 'Approved: BK5521-1', ['9'])
  await expect(payer.locator('#send-links')).toHaveText('See it as the receiver')
  await page.goto(await linkOf(payer, 'The receiver'))
  await expect(page.locator('#escrow-receiver')).toHaveText('ana@studio.example', { timeout: 20_000 })
  await expect(page.locator('#escrow-wallet')).toHaveText('Not chosen yet')
  await expect(step(page, '#collect')).toHaveText('Choose your wallet')

  // The simulated people live in the browser of the payer, and this is another one.
  await expect(page.locator('#escrow-signer')).toContainText('only live in the browser that made it', { timeout: 20_000 })

  // A link that names someone else as the receiver opens with a warning.
  const [, id, packed] = page.url().match(/escrow\/([0-9a-f]{64})\/(.+)/)!
  const details = unpack(packed)!
  const altered = await page.context().newPage()
  await altered.goto(
    `${new URL(page.url()).origin}/#/escrow/${id}/${pack({ ...details, receiver: { email: 'bob@gmail.com', keys: ['20260707._domainkey.gmail.com'] } })}`,
  )
  await expect(altered.locator('#escrow-signer')).toContainText('is not the one of the receiver', { timeout: 20_000 })
  await altered.close()

  // An approval cannot be collected yet, nor can the approver choose.
  await page
    .locator('#received-file')
    .setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(page.locator('#escrow-result')).toContainText('The escrow needs one from dana@studio.example')
  await expect(page.locator('#wallet-subject')).toHaveText('Send my Postpaid money to ____')
  await page.locator('#create-my-wallet').click()
  await expect(page.locator('#wallet-subject')).toHaveText(/^Send my Postpaid money to C\w{55}$/, { timeout: 60_000 })
  // Only the browser that simulates a sender can write its emails. The email decides, so anyone can hand it in.
  await as(payer, 'The receiver')
  await payer.locator('#write-address').click()
  await payer.locator('#wallet').fill((await page.locator('#wallet-subject').textContent())!.split(' ').pop()!)
  await payer.locator('#use-wallet').click()
  await payer.locator('#simulate').click()
  await expect(payer.locator('#escrow-result')).toContainText('Wallet confirmed', { timeout: 120_000 })
  await expect(payer.locator('#escrow-wallet')).toHaveText(/^C/)
  // The page of the receiver finds out alone.
  await expect(page.locator('#escrow-result')).toContainText('Wallet confirmed', { timeout: 20_000 })
  await expect(step(page, '#collect')).toHaveText('Get the money', { timeout: 20_000 })
  const reminder = new URL((await page.locator('#ask-approval').getAttribute('href'))!)
  expect([reminder.pathname, reminder.searchParams.get('body')]).toEqual(['dana@studio.example', expect.stringContaining('/#/approve/')])
  await page.locator('#received-file').setInputFiles(await simulated(payer))
  await expect(page.locator('#escrow-result')).toContainText('9 USDC sent', { timeout: 120_000 })

  await page.locator('#wallet-link').click()
  await expect(page.locator('#balance-USDC')).toHaveText('9 USDC', { timeout: 20_000 })

  // Neither the browsers nor the mailbox told Stellar anything readable.
  await page.goto(new URL(`#/escrow/${id}/${packed}`, page.url()).href)
  await expect(page.locator('#receipt')).toHaveAttribute('href', /\/tx\//, { timeout: 20_000 })
  const written = await writtenOnStellar((await page.locator('#receipt').getAttribute('href'))!.split('/').pop()!, id)
  for (const call of ['set_wallet', 'release'])
    expect(
      written.filter(text => text.includes(call)),
      call,
    ).toHaveLength(1)
  expect(sent.flat().some(text => text.includes('deposit'))).toBe(true) // the reading of the requests works
  for (const secret of [/studio\.example/i, /BK5521/, /Bakery/])
    expect([...sent.flat(), ...written].filter(text => secret.test(text))).toEqual([])

  // Someone with only the id sees the public part.
  const stranger = await (await browser.newContext()).newPage()
  await stranger.goto(`${new URL(page.url()).origin}/#/escrow/${id}`)
  await expect(stranger.locator('#worth')).toHaveText('9 USDC', { timeout: 20_000 })
  await expect(stranger.locator('#escrow-approver')).toHaveText('Private')
  await expect(stranger.locator('#ledger strong')).toHaveText('Milestone 1')
  await expect(stranger.locator('body')).not.toContainText('BK5521')
})

test('the demo goes from the deposit to the payment with simulated people', async ({ page }) => {
  await page.goto('/#/demo')
  for (const next of ['Continue', 'Continue', 'Deposit 100 USDC']) await page.getByRole('button', { name: next, exact: true }).click()
  await deposited(page)
  // The approval can come first: it waits for the wallet of the receiver.
  await as(page, 'The approver')
  await page.getByRole('link', { name: 'Approve 100 USDC' }).click()
  await expect(page.locator('#approval-done')).toContainText('as soon as the wallet of the receiver is ready', { timeout: 30_000 })
  await page.getByRole('link', { name: 'See it as the receiver' }).click()
  await page.getByRole('button', { name: 'Simulate the email of Ana' }).click()
  await expect(page.locator('#proof .walker img')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#all-paid')).toBeHidden()
  await expect(page.locator('#escrow-result')).toContainText('100 USDC sent', { timeout: 180_000 })
  await expect(page.locator('#all-paid')).toBeVisible()
  await expect(page.locator('#worth-of')).toHaveText('Paid')
  await expect(page.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
  // The money does not go back to whoever paid it.
  expect(await page.locator('#escrow-wallet').textContent()).not.toBe(await page.locator('#escrow-payer').textContent())
  await as(page, 'The payer')
  await expect(page.locator('#intro')).toHaveText('Everything was paid.')
  await expect(page.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
})

test('in the demo, the payer can also approve without leaving their page', async ({ page }) => {
  await page.goto('/')
  await page.locator('#case [value=me]').check()
  await page.getByRole('link', { name: 'Try the demo' }).click()
  await expect(page.locator('#who [value=me]')).toBeChecked()
  for (const next of ['Continue', 'Continue', 'Deposit 100 USDC']) await page.getByRole('button', { name: next, exact: true }).click()
  await deposited(page)
  await expect(page.locator('#intro')).toContainText('You pay and approve')
  await expect(page.locator('#roles a:visible')).toHaveText(['Payer and approver', 'The receiver'])
  await page.getByRole('link', { name: 'See it as the receiver' }).click()
  // The button of the page sends the email of a simulated person too: nobody else could.
  await page.locator('#write-address').click()
  await page.locator('#wallet').fill(WALLET)
  await page.locator('#use-wallet').click()
  const taken = page.waitForResponse(/\/emails$/)
  await page.locator('#write').click()
  await expect(page.locator('#proof')).toBeVisible({ timeout: 20_000 })
  await taken // one email at a time
  await as(page, 'Payer and approver')
  await expect(step(page, '#share')).toHaveText('Approve when the job is done')
  await page.getByRole('link', { name: 'Approve 100 USDC' }).click()
  await expect(step(page, '#share')).toHaveText('Wait until it is paid', { timeout: 20_000 })
  await expect(page.locator('#escrow-result')).toContainText('100 USDC sent', { timeout: 180_000 })
  await expect(page.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
})

test('one deposit pays several simulated people, and each one ends alone', async ({ page }) => {
  await page.goto('/#/demo/several')
  await expect(page.locator('#people')).toHaveValue(/ana@studio\.example/)
  await page.locator('#deposit').click()
  await expect(page.locator('#approver')).toBeVisible()
  await page.locator('#deposit').click()
  await page.locator('#add').click() // two milestones for everyone
  await page.getByRole('button', { name: 'Deposit 160 USDC' }).click()
  await expect(page.locator('#title')).toHaveText('Bakery opening', { timeout: 60_000 })
  const rows = page.locator('#group-rows > .row')
  await expect(rows).toHaveCount(4)
  await expect(page.locator('#group-parts')).toHaveText('160 USDC in escrow')
  await page.getByRole('button', { name: 'Simulate the email of Ana' }).click()
  const ana = rows.filter({ hasText: 'Ana Ruiz' })
  await expect(ana.locator('.status')).toHaveText('Milestone 1: dana@studio.example has to approve it.', { timeout: 120_000 })

  await as(page, 'The approver')
  await expect(page.locator('#simulate')).toBeHidden()
  await ana.getByRole('button', { name: 'Approve 30 USDC' }).click()
  await expect(page.locator('#group-parts')).toHaveText('30 USDC paid, 130 USDC in escrow', { timeout: 120_000 })
  await expect(ana.locator('.status')).toHaveText('Milestone 2: You approve it when the job is done.')
  await ana.getByRole('button', { name: 'Approve 30 USDC' }).click()
  await expect(ana.locator('.status')).toHaveText(/^Paid /, { timeout: 120_000 })
  await expect(page.locator('#group-parts')).toHaveText('60 USDC paid, 100 USDC in escrow')

  // Whoever pays has every transaction, and the other people still wait.
  await as(page, 'The payer')
  await expect(rows.last().locator('strong')).toHaveText('Ana Ruiz')
  await ana.locator('summary').click()
  const links = await ana.locator('.history a').evaluateAll(all => all.map(link => (link as HTMLAnchorElement).href))
  expect(new Set(links).size).toBe(4)
  for (const link of links) expect(link).toMatch(/\/tx\/[0-9a-f]{64}$/)
  await as(page, 'The receiver')
  await expect(page.locator('#title')).toHaveText('Logo design')
  await expect(page.locator('#worth-of')).toHaveText('Paid')
})

test('an email approves in a real escrow of Trustless Work', async ({ page }) => {
  await page.goto('/#/trustless')
  await page.getByRole('button', { name: 'Try it with an example' }).click()
  await expect(page.locator('#approval-amount')).toHaveText('100 USDC', { timeout: 90_000 })
  await expect(page.locator('#demo')).toBeVisible()
  await expect(page.locator('#approval-fee')).toContainText('0.3%')
  const [, id, packed] = page.url().match(/approve\/(C\w{55})\/(.+)/)!
  await page.getByRole('link', { name: 'Approve 50 USDC' }).first().click()
  await expect(page.locator('#approval-done')).toContainText('The receiver already has 49.85 USDC', { timeout: 120_000 })
  await expect(page.locator('#approval-receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
  await expect(page.locator('#approvals .place').first()).toHaveAttribute('data-state', 'paid')
  await expect(page.getByRole('link', { name: 'Approve 50 USDC' })).toHaveCount(1)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations).toEqual([])

  // Everyone can see how it goes, but not who approves.
  await page.goto(`/#/trustless/${id}`)
  await expect(page.locator('#work-balance')).toHaveText('50 USDC in escrow', { timeout: 20_000 })
  await expect(page.locator('#work-who')).toHaveText('Private')
  // A link that names someone else does not open, and neither does the page of a receiver.
  const details = unpack(packed)!
  await page.goto(`/#/approve/${id}/${pack({ ...details, approver: { ...details.approver, email: 'bob@studio.example' } })}`)
  await expect(page.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })
  await page.goto(`/#/escrow/${id}`)
  await expect(page.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })
  // Nor a contract that is not an escrow of Trustless Work.
  await page.goto(`/#/trustless/${deployment.contract}`)
  await expect(page.locator('#work-error')).toContainText('not an escrow of Trustless Work', { timeout: 20_000 })
})

test('the admin of a Trustless Work escrow says who approves, with a fingerprint', async ({ browser }, testInfo) => {
  // Someone creates the escrow elsewhere, and this wallet is its admin.
  const kept = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) },
  })
  const [{ createWork }, { browserAccount }] = await Promise.all([import('../src/trustless-example'), import('../src/stellar')])
  const { page } = await device(browser)
  await page.goto(`${testInfo.project.use.baseURL}/#/wallet`)
  const other = browserAccount('other')
  await page.locator('#create-wallet').click()
  await expect(page.locator('#has-wallet')).toBeVisible({ timeout: 60_000 })
  const admin = await page.evaluate(() => localStorage.getItem('postpaid:passkey-wallet')!)
  const id = await createWork(await other, admin, WALLET, (await other).address)

  await page.goto(`${testInfo.project.use.baseURL}/#/trustless/${id}`)
  const now = page.locator('#work-steps [aria-current=step] > h2')
  await expect(now).toHaveText('Say who approves', { timeout: 20_000 })
  await page.locator('#work-approver').fill('nobody')
  await page.getByRole('button', { name: 'Confirm with my wallet' }).click()
  await expect(page.locator('#work-approver-error')).toContainText('Write an email address')
  await page.locator('#work-approver').fill('postpaid.approver@gmail.com')
  await page.getByRole('button', { name: 'Confirm with my wallet' }).click()
  await expect(now).toHaveText('Send the approver their link', { timeout: 60_000 })
  await expect(page.locator('#work-who')).toHaveText('postpaid.approver@gmail.com')
  const invitation = new URL((await page.locator('#send-work').getAttribute('href'))!)
  expect(invitation.pathname).toBe('postpaid.approver@gmail.com')
  await page.reload() // this browser keeps the link
  await expect(now).toHaveText('Send the approver their link', { timeout: 20_000 })

  const approver = await (await browser.newContext(testInfo.project.use)).newPage()
  await approver.goto(invitation.searchParams.get('body')!.split('\n').pop()!)
  const link = approver.getByRole('link', { name: 'Approve 50 USDC' }).last()
  await expect(link).toBeVisible({ timeout: 20_000 })
  const email = new URL((await link.getAttribute('href'))!)
  expect(email.searchParams.get('subject') ?? email.searchParams.get('su')).toBe(`Approve milestone 2 of ${id}`)
  expect(email.searchParams.get('to') ?? email.pathname).toMatch(/^pay@/)
})

test('the mail server takes the emails of an escrow and refuses the rest with the reason', async ({ page }) => {
  test.skip(!process.env.MAILBOX_SMTP, 'Set MAILBOX_SMTP=host:port to run it')
  const [host, port] = process.env.MAILBOX_SMTP!.split(':')
  const server = createTransport({ host, port: Number(port), requireTLS: true, tls: { rejectUnauthorized: false } })
  const send = (raw: Buffer, to = `pay@${host}`) =>
    server.sendMail({ envelope: { from: 'dana@studio.example', to }, raw }).then(
      ({ response }) => response,
      (reason: { response: string }) => reason.response,
    )
  // An email goes to every escrow that waits for it, also to the ones of a run that stopped halfway.
  const code = `BK${Date.now()}`
  await deposit(page, `Approved: ${code}-1`, ['6'], WALLET)
  await as(page, 'The receiver')
  await page.waitForResponse(response => response.url().endsWith('/groups') && response.ok())
  const email = readFileSync(await simulated(page))
  expect(await send(email, `someone@${host}`)).toContain('550 Only pay@')
  expect(await send(Buffer.from(email.toString('latin1').replace(`${code}-1`, `${code}-2`), 'latin1'))).toContain(
    'was changed after it was sent',
  )
  expect(await send(Buffer.from(samples.flight.raw, 'latin1'))).toContain('No escrow of Postpaid waits for this email')
  // The right person and the right subject, but from the day before the deposit. The page says it too.
  const { key, published } = JSON.parse((await page.evaluate(() => localStorage.getItem('postpaid:simulated-sender')))!)
  const early = await signEmail({
    from: 'Dana Reyes <dana@studio.example>',
    to: `pay@${host}`,
    subject: `Approved: ${code}-1`,
    body: 'Too soon.',
    date: new Date(Date.now() - 86_400_000).toUTCString().replace('GMT', '+0000'),
    keyName: 'demo._domainkey.studio.example',
    key: await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']),
    extra: [`X-Simulated-Sender-Key: ${published}`],
  })
  expect(await send(Buffer.from(early, 'latin1'))).toContain('550 This email was sent before the deposit')
  await expect(page.locator('#escrow-result')).toContainText('This email was sent before the deposit', { timeout: 20_000 })
  // The next one still works. Only the headers matter: a long message or an attachment changes nothing.
  expect(await send(Buffer.concat([email, Buffer.alloc(2e6, 'a line of an attachment\r\n')]))).toContain('250')
  await expect(page.locator('#escrow-result')).toContainText('6 USDC sent', { timeout: 120_000 })
})

/** The mail service of the mailbox under test. Nothing leaves this computer. */
async function mailService() {
  const letters: { to: string; raw: string; text: string }[] = []
  while (true) {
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
    const open = await new Promise<boolean>(done => {
      relay.once('error', () => done(false))
      relay.listen(Number(process.env.MAILBOX_RELAY), () => done(true))
    })
    if (open) return { letters, relay }
    await new Promise(resolve => setTimeout(resolve, 1000)) // another test has the port
  }
}
/** The mailbox writes five times a day to each address, and a test can run more often. */
const freshAddresses = (...names: string[]) => names.map(name => `postpaid.${name}.${Date.now().toString(36)}@gmail.com`)
/** A header of an email, in one line. */
const header = (raw: string, name: string) =>
  raw
    .replace(/\r?\n[ \t]+/g, ' ')
    .match(new RegExp(`^${name}: (.*)$`, 'im'))?.[1]
    .trim()

test('the mailbox sends each person their link, once', async ({ browser }, testInfo) => {
  test.skip(!process.env.MAILBOX_RELAY, 'Set MAILBOX_RELAY=port, where the mailbox under test delivers what it writes')
  const { letters, relay } = await mailService()
  const [receiver, theApprover, payer] = freshAddresses('receiver', 'approver', 'payer')
  const { page } = await device(browser)
  await page.context().unroute(/\/links$/)
  await page.goto(`${testInfo.project.use.baseURL}/#/new`)
  await page.locator('#receiver').fill(receiver)
  await page.locator('#receiver').press('Enter')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await page.locator('#approver').fill(theApprover)
  await page.locator('#approver').press('Enter')
  await expect(page.locator('#links-note')).toHaveText('Postpaid will send each person their link by email.')
  await page.locator('#name').fill('Bakery website')
  await page.locator('[name=amount]').fill('5')
  await page.locator('#deposit').click()
  await deposited(page)
  await expect(page.locator('#told')).toHaveText(
    `Postpaid wrote to ${receiver}, ${theApprover}. If they do not see it, it may be in Spam.`,
    { timeout: 30_000 },
  )
  await expect(step(page, '#share')).toHaveText('Wait until it is paid')
  await page.reload()
  await expect(page.locator('#told')).toContainText('Postpaid wrote to', { timeout: 20_000 })
  expect(letters.map(({ to }) => to)).toEqual([receiver, theApprover])
  // An answer goes to the other person, not to Postpaid.
  expect(letters.map(({ raw }) => header(raw, 'Reply-To'))).toEqual([theApprover, receiver])
  const links = letters.map(({ text }) => text.match(/http\S+#\/\S+/)![0])
  expect(links.map(link => link.split('/#/')[1].split('/')[0])).toEqual(['escrow', 'approve'])
  const approver = await (await browser.newContext()).newPage()
  await approver.goto(links[1])
  await expect(approver.getByRole('link', { name: 'Approve 5 USDC' })).toBeVisible({ timeout: 20_000 })

  // Whoever pays and approves has nothing to read about it.
  letters.length = 0
  await page.goto(`${testInfo.project.use.baseURL}/#/new`)
  await page.locator('#receiver').fill(receiver)
  await page.locator('#receiver').press('Enter')
  await page.getByRole('radio', { name: 'Me', exact: true }).check()
  await page.locator('#approver').fill(payer)
  await page.locator('#approver').press('Enter')
  await page.locator('#name').fill('Bakery website')
  await page.locator('[name=amount]').fill('5')
  await page.locator('#deposit').click()
  await deposited(page)
  await expect(page.locator('#told')).toHaveText(`Postpaid wrote to ${receiver}. If they do not see it, it may be in Spam.`, {
    timeout: 30_000,
  })
  expect(letters.map(({ to }) => to)).toEqual([receiver])
  await new Promise<void>(closed => relay.close(closed))
})

test('whoever approves many payments gets one email, and reminders stay in the thread', async ({ browser }, testInfo) => {
  test.skip(!process.env.MAILBOX_RELAY, 'Set MAILBOX_RELAY=port, where the mailbox under test delivers what it writes')
  const { letters, relay } = await mailService()
  const { page } = await device(browser)
  await page.context().unroute(/\/links$/)
  await page.goto(`${testInfo.project.use.baseURL}/#/several`)
  const [ana, bruno, dana] = freshAddresses('ana', 'bruno', 'dana')
  await page.locator('#people').fill(`Ana Ruiz, ${ana}, 6, Logo design\nBruno Díaz, ${bruno}, 4, Menu translation`)
  await page.locator('#deposit').click()
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await page.locator('#approver').fill(dana)
  await page.locator('#approver').press('Enter')
  await page.locator('#name').fill('Bakery opening')
  await page.locator('#deposit').click()
  await expect(page.locator('#title')).toHaveText('Bakery opening', { timeout: 60_000 })
  await expect.poll(() => letters.map(({ to }) => to), { timeout: 60_000 }).toEqual([dana, ana, bruno])
  await expect(page.locator('#to-group-approver')).toBeHidden({ timeout: 20_000 })
  const links = letters.map(({ text }) => text.match(/http\S+#\/\S+/)![0])
  expect(links.map(link => link.split('/#/')[1].split('/')[0])).toEqual(['approvals', 'escrow', 'escrow'])
  expect(letters.slice(1).map(({ raw }) => header(raw, 'Reply-To'))).toEqual([dana, dana])

  // The link of the approver opens the whole list in a clean browser.
  const approver = await (await browser.newContext()).newPage()
  await approver.goto(links[0])
  await expect(approver.getByRole('link', { name: /^Approve \d+ USDC$/ })).toHaveText(['Approve 6 USDC', 'Approve 4 USDC'], {
    timeout: 20_000,
  })

  const anaRow = page.locator('#group-rows > .row').filter({ hasText: 'Ana Ruiz' })
  await anaRow.getByRole('button', { name: 'Remind them' }).click()
  await expect(page.locator('#group-result')).toContainText('Reminder sent', { timeout: 20_000 })
  const [first, again] = letters.filter(({ to }) => to === ana)
  expect(header(again.raw, 'Subject')).toBe(`Re: ${header(first.raw, 'Subject')}`)
  expect(header(again.raw, 'In-Reply-To')).toBe(header(first.raw, 'Message-ID'))
  expect(header(again.raw, 'References')).toContain(header(first.raw, 'References')!)
  expect(again.text).toContain('still wait for you')
  await expect(anaRow.getByText('Remind them')).toHaveCount(0)

  // Nobody can use it to insist: one reminder a day, also for whoever approves.
  const remind = async () =>
    (
      await page.request.post(`${process.env.VITE_MAILBOX_URL}/groups/reminders`, { data: `approver\n${links[0].split('/').pop()}` })
    ).status()
  expect([await remind(), await remind()]).toEqual([202, 503])
  expect(letters.filter(({ to }) => to === dana)).toHaveLength(2)
  await new Promise<void>(closed => relay.close(closed))
})

test('a delivery is signed, has its fingerprint on Stellar, and reaches whoever approves and whoever pays', async ({ page, browser }) => {
  test.skip(
    !process.env.MAILBOX_RELAY || !process.env.MAILBOX_SMTP || !process.env.MAILBOX_KEEPS,
    'It needs a mailbox of your own, with all its variables',
  )
  const { letters, relay } = await mailService()
  const [host, port] = process.env.MAILBOX_SMTP!.split(':')
  const server = createTransport({ host, port: Number(port), requireTLS: true, tls: { rejectUnauthorized: false } })
  const [approver] = freshAddresses('approver')
  const client = `client.${Date.now().toString(36)}@studio.example`
  await quiet(page)
  await page.goto('/#/demo')
  await expect(page.locator('#receiver')).toHaveValue('ana@studio.example')
  await page.locator('#deposit').click()
  await page.locator('#approver').fill(approver)
  await page.locator('#approver').press('Enter')
  const job = `Bakery website ${Date.now().toString(36)}`
  await page.locator('#name').fill(job)
  await page.locator('[name=amount]').fill('4')
  await page.locator('#deposit').click()
  await deposited(page, job)
  const payer = page.url()

  // The payer asks for the news from their own address: here, a simulated one.
  const { key, published } = JSON.parse((await page.evaluate(() => localStorage.getItem('postpaid:simulated-sender')))!)
  const signer = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const write = async (subject: string) =>
    server.sendMail({
      envelope: { from: client, to: `pay@${host}` },
      raw: Buffer.from(
        await signEmail({
          from: `Client <${client}>`,
          to: `pay@${host}`,
          subject,
          body: 'News.',
          keyName: 'demo._domainkey.studio.example',
          extra: [`X-Simulated-Sender-Key: ${published}`],
          key: signer,
        }),
        'latin1',
      ),
    })
  await page.getByText('Get the news by email').click()
  await page.locator('#escrow-news input').fill('client@gmail.com')
  const subject = decodeURIComponent((await page.locator('#escrow-news .write-news').getAttribute('href'))!).match(
    /News: [^&]*\([0-9a-f]{32}\)/,
  )![0]
  await write(subject)
  await expect(page.locator('#escrow-news .news-on')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => letters.map(({ to }) => to), { timeout: 20_000 }).toEqual([client])
  expect(letters[0].text).toContain('when someone delivers')
  const stop = decodeURIComponent(header(letters[0].raw, 'List-Unsubscribe')!).match(/subject=(.*)>/)![1]

  // The receiver: first a wallet, and then what they did.
  const { pathname, hash } = new URL(payer)
  await page.goto(`${pathname}${hash.replace('deposit', 'escrow')}`)
  await page.locator('#write-address').click()
  await page.locator('#wallet').fill(WALLET)
  await page.locator('#use-wallet').click()
  await page.locator('#write').click()
  await expect(page.locator('#escrow-result')).toContainText('Wallet confirmed', { timeout: 120_000 })
  // An email that delivers something, as any mail app writes it. Without an answer to a letter, its subject says which job it is.
  await expect(page.locator('#deliver-to')).toHaveText(/^pay@/)
  const between = 'b1'
  await server.sendMail({
    envelope: { from: 'ana@studio.example', to: `pay@${host}` },
    raw: Buffer.from(
      await signEmail({
        from: 'Ana Ruiz <ana@studio.example>',
        to: `pay@${host}`,
        subject: `Finished: ${job}`,
        type: `multipart/mixed; boundary=${between}`,
        body: `--${between}\nContent-Type: text/plain; charset=utf-8\n\nThe website is online: https://studio.example/bakery\n--${between}\nContent-Type: application/pdf\nContent-Disposition: attachment; filename="menu.pdf"\nContent-Transfer-Encoding: base64\n\n${btoa('menu')}\n--${between}--`,
        keyName: 'demo._domainkey.studio.example',
        extra: [`X-Simulated-Sender-Key: ${published}`],
        key: signer,
      }),
      'latin1',
    ),
  })
  await expect(page.locator('#escrow-handed .signer')).toHaveText('Signed by ana@studio.example', { timeout: 20_000 })
  const receipt = page.locator('#escrow-handed').getByRole('link', { name: 'See its fingerprint on Stellar' })
  await expect(receipt).toBeVisible({ timeout: 30_000 })
  const transaction = (await receipt.getAttribute('href'))!.split('/').pop()
  const { memo_type, memo } = await (await fetch(`https://horizon-testnet.stellar.org/transactions/${transaction}`)).json()
  expect(memo_type).toBe('hash')
  const [, , id, packed] = hash.split('/')
  const fingerprint = Buffer.from(memo, 'base64').toString('hex')
  const {
    people: [[{ sealed }]],
  } = await (await page.request.post(`${process.env.VITE_MAILBOX_URL}/groups/deliveries`, { data: `${id}/${packed}` })).json()
  const { code } = unpack(packed)!
  expect(fingerprint).toBe(await fingerprintOf(id, code, 0, (await unseal(code, sealed))!.header))

  // Each one hears it in their own thread, without the words of the receiver.
  await expect.poll(() => letters.map(({ to }) => to).sort(), { timeout: 20_000 }).toEqual([approver, client, client].sort())
  const [toApprover, toClient] = [letters.find(({ to }) => to === approver)!, letters.findLast(({ to }) => to === client)!]
  expect(toApprover.text).toContain('is done. See what they delivered')
  expect(toApprover.text).not.toContain('studio.example/bakery')
  expect(header(toApprover.raw, 'Reply-To')).toBe('ana@studio.example')
  expect(toClient.text).toContain('ana@studio.example delivered')
  expect(header(toClient.raw, 'In-Reply-To')).toBe(header(letters[0].raw, 'Message-ID'))
  const reader = await (await browser.newContext()).newPage()
  await reader.goto(toApprover.text.match(/http\S+#\/approve\/\S+/)![0])
  await expect(reader.locator('#approval-handed .said')).toHaveText('The website is online: studio.example/bakery', { timeout: 20_000 })
  await expect(reader.locator('#approval-handed .signer')).toHaveText('Signed by ana@studio.example')
  const [file] = await Promise.all([reader.waitForEvent('download'), reader.getByRole('button', { name: 'menu.pdf' }).click()])
  expect(readFileSync(await file.path(), 'utf8')).toBe('menu')

  // The public answer of the mailbox does not say that something was delivered, and another link gets nothing.
  const open = await (await page.request.get(`${process.env.VITE_MAILBOX_URL}/escrows/${id}`)).text()
  expect(open).not.toContain(fingerprint)
  expect(open).not.toContain('sealed')
  for (const [path, first] of [
    ['deliveries', ''],
    ['originals', `${fingerprint}\n`],
  ])
    expect(
      (
        await page.request.post(`${process.env.VITE_MAILBOX_URL}/groups/${path}`, {
          data: `${first}${id}/${pack({ ...unpack(packed)!, code: 5n })}`,
        })
      ).status(),
    ).toBe(422)

  await write(stop)
  await page.goto(payer.replace(/^[^#]*/, pathname))
  await expect(page.locator('#whose-turn')).toHaveText(`Delivered. ${approver} has to approve it.`, { timeout: 20_000 })
  await expect(page.getByText('Get the news by email')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('#escrow-past')).toBeVisible()
  await page.locator('#escrow-past summary').click()
  await expect(page.locator('#escrow-past .history')).toContainText('Delivered: The website is online')
  await expect(page.locator('#escrow-past .history a')).toHaveCount(3) // the deposit, the wallet and the delivery
  // Another email corrects it: from the window of the demo, or as an answer in the thread of Postpaid, whatever its subject says.
  const handed = async () =>
    (await (await page.request.post(`${process.env.VITE_MAILBOX_URL}/groups/deliveries`, { data: `${id}/${packed}` })).json()).people[0]
      .length
  await page.goto(`${pathname}${hash.replace('deposit', 'escrow')}`)
  await page.locator('#write-delivery').click()
  await expect(page.locator('#mail-subject')).toHaveText(`Delivered: ${job}`)
  await page.locator('#mail-text').fill('With the new prices.')
  await page.locator('#mail-send').click()
  await expect(page.locator('#escrow-handed .said').first()).toHaveText('With the new prices.', { timeout: 20_000 })
  await expect(page.locator('#escrow-handed .signer').first()).toHaveText('Signed by ana@studio.example')
  const answer = async (body: string, extra: string[]) =>
    server.sendMail({
      envelope: { from: 'ana@studio.example', to: `pay@${host}` },
      raw: Buffer.from(
        await signEmail({
          from: 'Ana Ruiz <ana@studio.example>',
          to: `pay@${host}`,
          subject: 'Re: Your wallet is ready',
          body,
          keyName: 'demo._domainkey.studio.example',
          extra: [`X-Simulated-Sender-Key: ${published}`, `References: <${id}.receiver@mail.example>`, ...extra],
          key: signer,
        }),
        'latin1',
      ),
    })
  await expect(answer('I am on vacation.', ['Auto-Submitted: auto-replied'])).rejects.toThrow()
  await expect(answer('  ', [])).rejects.toThrow('This email is empty')
  expect(await handed()).toBe(2)
  await answer('And the map.', [])
  await expect.poll(handed, { timeout: 20_000 }).toBe(3)
  await new Promise<void>(closed => relay.close(closed))
})

test('whoever chose a wallet once does nothing in the next escrow', async ({ page }) => {
  test.skip(!process.env.MAILBOX_KEEPS, 'Set MAILBOX_KEEPS=1 if the mailbox under test runs with KEEP_SIMULATED=1')
  await deposit(page, 'Approved: BK5523-1', ['2'])
  await as(page, 'The receiver')
  await page.locator('#simulate').click()
  await expect(page.locator('#escrow-result')).toContainText('Wallet confirmed', { timeout: 120_000 })
  const wallet = await page.locator('#escrow-wallet').textContent()
  await deposit(page, 'Approved: BK5523-2', ['3'])
  await expect(page.locator('#escrow-wallet')).toHaveText(wallet!, { timeout: 120_000 })
  await expect(page.locator('#send-links')).toHaveText('See it as the approver')
})

test('the demo says how much test money there is', async ({ page }) => {
  await page.goto('/#/demo')
  for (const next of ['Continue', 'Continue']) await page.getByRole('button', { name: next, exact: true }).click()
  await page.locator('[name=amount]').fill('20000')
  await page.getByRole('button', { name: 'Deposit 20,000 USDC' }).click()
  await expect(page.locator('#deposit-result')).toContainText('There was no test USDC for an amount so large. Write 1000 or less.', {
    timeout: 60_000,
  })
  await page.locator('[name=amount]').fill('1000')
  await page.getByRole('button', { name: 'Deposit 1,000 USDC' }).click()
  await deposited(page)
})

test('the contract decides when the money can go back, not the clock of the browser', async ({ page }) => {
  await deposit(page, 'Approved: BK5520-1', ['3', '4'])
  await page.clock.setFixedTime(Date.now() + 60 * 86_400_000)
  await page.reload()
  await expect(page.locator('#ledger .status').first()).toContainText('Nobody used the email by', { timeout: 20_000 })
  await expect(page.locator('#collect')).toBeHidden()
  await page.getByRole('button', { name: 'Refund 7 USDC to the payer' }).click()
  await expect(page.locator('#escrow-result')).toContainText('The receiver still has time to get it', { timeout: 40_000 })
})

test('someone who comes back after both emails reads about the payment last', async ({ page }) => {
  // The mailbox tells both things at once to a page that was in the background.
  let ready = false
  const done = { state: 'done', transaction: 'a'.repeat(64) }
  await page.route(/\/groups$/, route =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        people: [{ progress: ready ? { 0: done, wallet: done } : {}, letters: [], handed: [] }],
        approver: [],
        sending: false,
        news: false,
      },
    }),
  )
  await deposit(page, 'Approved: BK7730-1', ['9'])
  await as(page, 'The receiver')
  await expect(step(page, '#collect')).toHaveText('Choose your wallet')
  await page.waitForResponse(/\/groups$/)
  ready = true
  await expect(page.locator('#escrow-result')).toContainText('9 USDC sent', { timeout: 20_000 })
})

test('news about the page that someone left does not write on the next one', async ({ page }) => {
  await deposit(page, 'Approved: BK7731-1', ['9'])
  await as(page, 'The receiver')
  // The mailbox answers the email of Ana when the page of the approver is already open.
  let late: (() => void) | undefined
  await page.route(/\/emails$/, async route => {
    await new Promise<void>(resolve => {
      late = resolve
    })
    await route.fulfill({ status: 202, headers: { 'access-control-allow-origin': '*' }, json: { wallet: { state: 'queued' } } })
  })
  await page.getByRole('button', { name: 'Simulate the email of Ana' }).click()
  await expect.poll(() => late, { timeout: 60_000 }).toBeDefined()
  await as(page, 'The approver')
  const intro = page.locator('#intro')
  await expect(intro).toHaveText(/^You approve .* One email of yours releases the money\.$/)
  const said = await intro.evaluateHandle(intro => {
    const said: string[] = []
    new MutationObserver(() => said.push(intro.textContent!)).observe(intro, { childList: true })
    return said
  })
  const answered = page.waitForResponse(/\/emails$/)
  late!()
  await answered
  // Time for the contract to answer too.
  for (let count = 0; count < 3; count++) await page.waitForResponse(/\/groups$/)
  expect((await said.jsonValue()).filter(text => !text.startsWith('You approve'))).toEqual([])
  await expect(page.locator('#simulate')).toBeHidden()
})

test('finished escrows show how they ended', async ({ page }) => {
  const { id, release, refund } = deployment.escrows.concert
  await page.goto(`/#/escrow/${id}`)
  await expect(page.locator('#worth-of')).toHaveText('50 XLM paid, 50 XLM refunded', { timeout: 20_000 })
  for (const [i, transaction] of [release, refund].entries()) {
    await expect(page.locator('#ledger a').nth(i)).toHaveAttribute('href', new RegExp(transaction))
  }
  await page.goto(`/#/escrow/${'0'.repeat(64)}`)
  await expect(page.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })
})

test('an escrow in another token is not shown as XLM', async ({ page }) => {
  // Change the token in the answer of the network, as another payer could do.
  const xlm = Buffer.from(StrKey.decodeContract('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'))
  await page.route('https://soroban-testnet.stellar.org/**', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/"xdr":\s*"([^"]+)"/g, (whole, xdr: string) => {
      const bytes = Buffer.from(xdr, 'base64')
      const at = bytes.indexOf(xlm)
      return at < 0 ? whole : `"xdr":"${bytes.fill(7, at, at + xlm.length).toString('base64')}"`
    })
    await route.fulfill({ response, body })
  })
  await page.goto(`/#/escrow/${deployment.escrows.concert.id}`)
  await expect(page.locator('#worth')).toHaveText('1000000000 units of an unknown token', { timeout: 20_000 })
  await expect(page.locator('#escrow-token')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('50 XLM', { useInnerText: true })
})
