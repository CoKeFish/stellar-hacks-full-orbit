import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { samples } from '../samples'
import { pack, unpack } from '../src/details'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet, with a proof made in the browser. It needs
// the prover files: see "Prover files" in the README.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.use({ actionTimeout: 20_000 })
test.describe.configure({ timeout: 240_000, mode: 'parallel' })

/** A wallet that exists on Testnet. */
const WALLET = samples.flight.claim.claimant

type Passkey = { credentialId: string, isResidentCredential: boolean, privateKey: string, signCount: number }
/** A clean browser on a device with a fingerprint reader, which can start with the passkeys of another. */
async function device(browser: Browser, passkeys: Passkey[] = []) {
  const page = await (await browser.newContext()).newPage()
  const reader = await page.context().newCDPSession(page)
  await reader.send('WebAuthn.enable')
  const { authenticatorId } = await reader.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } })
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
  await page.locator('#name').fill('Bakery website')
  await page.locator('#edit-subjects').click()
  await page.locator('[name=subject]').fill(first)
  await page.locator('[name=amount]').fill(amounts[0])
  for (const amount of amounts.slice(1)) {
    await page.locator('#add').click()
    await page.locator('[name=amount]').last().fill(amount)
  }
  await page.locator('#deposit').click()
  await page.getByRole('button', { name: /^Deposit [\d.]+ XLM$/ }).click()
  await deposited(page)
}
async function deposited(page: Page) {
  // The title first: the rest may still show the escrow before this one.
  await expect(page.locator('#title')).toHaveText('Bakery website', { timeout: 40_000 })
  await expect(page.locator('#worth-of')).toHaveText('In escrow')
  expect(await page.evaluate(key => localStorage.getItem(key), STORE)).toContain('Bakery website')
}
const STORE = `postpaid:escrows:${deployment.contract}`
/** The step of a list that is open. There is only one. */
const step = (page: Page, list: '#share' | '#collect') => page.locator(`${list} [aria-current=step] > h2`)
/** Presses a link that opens an email, without opening the mail app. */
const press = (link: Locator) => link.evaluate(element => {
  element.addEventListener('click', event => event.preventDefault(), { once: true })
  ;(element as HTMLElement).click()
})
/** In the demo, whoever deposits can also see the pages of the other people. */
async function as(page: Page, role: 'The payer' | 'The approver' | 'The receiver') {
  await page.locator('#roles').getByRole('link', { name: role }).click()
  await expect(page.locator('#roles [aria-current]')).toHaveText(role, { timeout: 20_000 })
}
async function simulated(page: Page) {
  const download = page.waitForEvent('download')
  await page.locator('#simulated-download').click()
  return (await download).path()
}

test('someone with only the link collects each milestone with its own email', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  // Two escrows wait for the same words. Each needs its own approval.
  await deposit(page, 'Approved: BK5519-1', ['50'], WALLET)
  await as(page, 'The receiver')
  const older = await simulated(page)
  await deposit(page, 'Approved: BK5519-1', ['7', '11.5'], WALLET)
  await expect(page.locator('#worth')).toHaveText('18.5 XLM')
  const link = new URL((await page.locator('#send-receiver').getAttribute('href'))!, page.url()).href
  await as(page, 'The receiver')
  const email = await simulated(page)

  // Another person: a clean browser, without a wallet.
  const receiver = await (await browser.newContext()).newPage()
  await receiver.goto(link)
  await expect(receiver.locator('#ledger strong')).toHaveText(['Approved: BK5519-1', 'Approved: BK5519-2'], { timeout: 20_000 })
  await expect(receiver.locator('#share')).toBeHidden()
  await expect(receiver.locator('#roles')).toBeHidden()
  await expect(receiver.locator('#intro')).toContainText('You receive this money')
  await expect(receiver.locator('#simulate')).toBeHidden()
  await expect(step(receiver, '#collect')).toHaveText('Get the money') // the payer already wrote the wallet

  // The wrong email is refused before any download.
  await receiver.locator('#received-file').setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(receiver.locator('#escrow-result')).toContainText('This email is from alerts@regional-air.example')
  await receiver.locator('#received-file').setInputFiles(older)
  await expect(receiver.locator('#escrow-result')).toContainText('sent before the deposit', { timeout: 20_000 })

  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#escrow-result')).toContainText('7 XLM sent', { timeout: 120_000 })
  await expect(receiver.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
  await expect(receiver.locator('#worth-of')).toHaveText('7 XLM paid, 11.5 XLM in escrow')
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

/** Every text that leaves the browser, also inside base64. */
function sentBy(page: Page) {
  const sent: string[] = []
  page.context().on('request', request => {
    const body = request.postData() ?? ''
    sent.push(request.url(), body, ...[...body.matchAll(/[A-Za-z0-9+/=]{40,}/g)].map(match => Buffer.from(match[0], 'base64').toString('latin1')))
  })
  return sent
}

test('a payer who also approves is guided from the wallet to the approval', async ({ browser }, testInfo) => {
  const { page, passkeys, recognize } = await device(browser)
  const button = page.locator('#deposit')
  // Real addresses. Only the public keys of their domain are read, and nothing is sent.
  await page.goto(`${testInfo.project.use.baseURL}/#/new`)
  await page.locator('#receiver').fill('postpaid.receiver@gmail.com')
  await page.locator('#approver').fill('postpaid.payer@gmail.com')
  await button.click()
  await page.locator('#name').fill('Bakery website')
  await page.locator('[name=amount]').fill('20')
  await page.locator('#add').click()
  await page.locator('[name=amount]').last().fill('30')
  const subject = await page.locator('[name=subject]').last().inputValue()
  await button.click()
  await button.click() // creates the wallet
  await expect(page.locator('#wallets-status')).toContainText('which has 1,000 XLM', { timeout: 60_000 })
  await expect(button).toHaveText('Deposit 50 XLM')
  // Without the right finger, nothing moves and nothing is kept.
  await recognize(false)
  await button.click()
  await expect(page.locator('#deposit-result')).toContainText('It was not confirmed', { timeout: 40_000 })
  expect(await page.evaluate(key => localStorage.getItem(key) ?? '[]', STORE)).toBe('[]')
  await recognize(true)
  await button.click()
  await deposited(page)

  // Nothing of the demo, and one thing to do at a time.
  await expect(page.locator('#demo')).toBeHidden()
  await expect(page.locator('#intro')).toContainText('You pay.')
  await expect(page.locator('#collect')).toBeHidden()
  await expect(step(page, '#share')).toHaveText('Send the receiver their link')
  await expect(page.locator('#escrow .primary:visible')).toHaveCount(1)
  const invitation = new URL((await page.locator('#send-receiver').getAttribute('href'))!)
  expect(invitation.pathname).toBe('postpaid.receiver@gmail.com')
  const theirs = invitation.searchParams.get('body')!.split('\n').pop()!
  expect(theirs).toContain('/#/escrow/')
  await press(page.locator('#send-receiver'))
  await expect(step(page, '#share')).toHaveText('Approve when the job is done')
  await page.locator('#send-approver').click()
  await expect(page.locator('#intro')).toContainText('You approve')
  await expect(page.locator('#approval-amount')).toHaveText('50 XLM')

  // The page of the approver also works with nothing but its link.
  const approver = await (await browser.newContext(testInfo.project.use)).newPage()
  const link = page.url()
  await approver.goto(link)
  const last = approver.getByRole('link', { name: 'Approve 30 XLM' })
  await expect(last).toBeVisible({ timeout: 20_000 })
  await expect(approver.locator('#approval-from')).toHaveText('postpaid.payer@gmail.com')
  const email = new URL((await last.getAttribute('href'))!)
  const written = (...names: string[]) => names.map(name => email.searchParams.get(name)).find(Boolean)
  expect(written('subject', 'su')).toBe(subject)
  expect(written('to') ?? email.pathname).toBe('postpaid.receiver@gmail.com')
  await press(last)
  await expect(approver.locator('#approval-done')).toContainText('Did you send it?')
  const { violations } = await new AxeBuilder({ page: approver }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations).toEqual([])
  expect(await approver.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // The receiver starts with a wallet. A phone sends them to a computer for the proof.
  await approver.goto(theirs)
  await expect(step(approver, '#collect')).toHaveText('Choose your wallet', { timeout: 20_000 })
  await approver.locator('#write-address').click()
  await approver.locator('#wallet').fill(WALLET)
  await approver.locator('#use-wallet').click()
  await expect(step(approver, '#collect')).toHaveText('Confirm it with an email')
  await approver.locator('#mailbox').fill('postpaid.receiver@gmail.com')
  await approver.locator('#write').click()
  await expect(approver.locator('#mailbox-error')).toContainText('another address')
  await approver.locator('#mailbox').fill('friend@business.com')
  await press(approver.locator('#write'))
  await expect(step(approver, '#collect')).toHaveText('Bring the email that arrived')
  await expect(approver.locator('#bring .drop')).toBeVisible({ visible: testInfo.project.name === 'desktop' })
  await expect(approver.getByText('Continue on a computer.').first()).toBeVisible({ visible: testInfo.project.name !== 'desktop' })
  await approver.goto(link.replace(/.{12}$/, 'AAAAAAAAAAAA'))
  await expect(approver.locator('#title')).toHaveText('Escrow not found', { timeout: 20_000 })

  // The same passkey on another device opens the same wallet, which can pay anyone.
  const other = (await device(browser, await passkeys())).page
  await other.goto(`${new URL(page.url()).origin}/#/wallet`)
  await other.locator('#find-wallet').click()
  await expect(other.locator('#balance')).toHaveText('950 XLM', { timeout: 60_000 })
  await other.locator('#send-to').fill(deployment.contract)
  await other.locator('#send-amount').fill('5000')
  await other.getByRole('button', { name: 'Send' }).click()
  await expect(other.locator('#wallet-result')).toContainText('does not have enough XLM', { timeout: 30_000 })
  await other.locator('#send-to').fill(samples.flight.claim.claimant)
  await other.locator('#send-amount').fill('1.5')
  await other.getByRole('button', { name: 'Send' }).click()
  await expect(other.locator('#wallet-result')).toContainText('1.5 XLM sent', { timeout: 60_000 })
  await expect(other.locator('#balance')).toHaveText('948.5 XLM')
  await expect(other.locator('#send-receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
})

test('the owner of an email gets paid in a wallet made with a fingerprint, and no email reaches the network', async ({ page: payer, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  const { page } = await device(browser)
  const sent = [sentBy(payer), sentBy(page)]
  await deposit(payer, 'Approved: BK5521-1', ['9'])
  await page.goto(new URL((await payer.locator('#send-receiver').getAttribute('href'))!, payer.url()).href)
  await expect(page.locator('#escrow-receiver')).toHaveText('ana@studio.example', { timeout: 20_000 })
  await expect(page.locator('#escrow-wallet')).toHaveText('Not chosen yet')
  await expect(step(page, '#collect')).toHaveText('Choose your wallet')

  // A link that names someone else as the receiver opens with a warning.
  const [, id, packed] = page.url().match(/escrow\/([0-9a-f]{64})\/(.+)/)!
  const details = unpack(packed)!
  const altered = await page.context().newPage()
  await altered.goto(`${new URL(page.url()).origin}/#/escrow/${id}/${pack({ ...details, receiver: { ...details.receiver!, email: 'bob@studio.example' } })}`)
  await expect(altered.locator('#escrow-signer')).toContainText('is not the one of the receiver', { timeout: 20_000 })
  await altered.close()

  // An approval cannot be collected yet, nor can the approver choose.
  await page.locator('#received-file').setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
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
  // Coming back to the page is enough to see it.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(step(page, '#collect')).toHaveText('Get the money', { timeout: 20_000 })
  const reminder = new URL((await page.locator('#ask-approval').getAttribute('href'))!)
  expect([reminder.pathname, reminder.searchParams.get('body')]).toEqual(['dana@studio.example', expect.stringContaining('/#/approve/')])
  await page.locator('#received-file').setInputFiles(await simulated(payer))
  await expect(page.locator('#escrow-result')).toContainText('9 XLM sent', { timeout: 120_000 })

  await page.locator('#wallet-link').click()
  await expect(page.locator('#balance')).toHaveText('9 XLM', { timeout: 20_000 })

  expect(sent.flat().some(text => text.includes('set_wallet'))).toBe(true) // the reading of the requests works
  for (const secret of [/studio\.example/i, /BK5521/, /Bakery/]) expect(sent.flat().filter(text => secret.test(text))).toEqual([])

  // Someone with only the id sees the public part.
  const stranger = await (await browser.newContext()).newPage()
  await stranger.goto(`${new URL(page.url()).origin}/#/escrow/${id}`)
  await expect(stranger.locator('#worth')).toHaveText('9 XLM', { timeout: 20_000 })
  await expect(stranger.locator('#escrow-approver')).toHaveText('Private')
  await expect(stranger.locator('#ledger strong')).toHaveText('Milestone 1')
  await expect(stranger.locator('body')).not.toContainText('BK5521')
})

test('the demo goes from the deposit to the payment with simulated people', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  await page.goto('/#/demo')
  for (const next of ['Continue', 'Continue', 'Deposit 100 XLM']) await page.getByRole('button', { name: next, exact: true }).click()
  await deposited(page)
  await page.getByRole('link', { name: 'See it as the receiver' }).click()
  await page.getByRole('button', { name: 'Simulate the email of Ana' }).click()
  await expect(page.locator('#escrow-result')).toContainText('Wallet confirmed', { timeout: 120_000 })
  await as(page, 'The approver')
  await page.getByRole('link', { name: 'Approve 100 XLM' }).click()
  await page.getByRole('link', { name: 'See it as the receiver' }).click()
  await page.getByRole('button', { name: 'Simulate the approval of Dana' }).click()
  await expect(page.locator('#escrow-result')).toContainText('100 XLM sent', { timeout: 120_000 })
  await expect(page.locator('#worth-of')).toHaveText('Paid')
  await expect(page.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)
  // The money does not go back to whoever paid it.
  expect(await page.locator('#escrow-wallet').textContent()).not.toBe(await page.locator('#escrow-payer').textContent())
  await as(page, 'The payer')
  await expect(page.locator('#intro')).toHaveText('Everything was paid.')
})

test('the contract decides when the money can go back, not the clock of the browser', async ({ page }) => {
  await deposit(page, 'Approved: BK5520-1', ['3', '4'])
  await page.clock.setFixedTime(Date.now() + 60 * 86_400_000)
  await page.reload()
  await expect(page.locator('#ledger .status').first()).toContainText('Nobody used the email by', { timeout: 20_000 })
  await expect(page.locator('#collect')).toBeHidden()
  await page.getByRole('button', { name: 'Refund 7 XLM to the payer' }).click()
  await expect(page.locator('#escrow-result')).toContainText('The receiver still has time to get it', { timeout: 40_000 })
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
