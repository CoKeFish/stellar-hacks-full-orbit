import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { samples } from '../samples'
import { pack, unpack } from '../src/details'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet, with a proof made in the browser. It needs
// the prover files: see "Prover files" in the README.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.use({ actionTimeout: 20_000 })
test.describe.configure({ timeout: 240_000, mode: 'parallel' })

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

async function deposit(page: Page, first: string, amounts: string[], receiver: 'simulate-receiver' | 'pay-myself' = 'pay-myself', recognize?: (finger: boolean) => Promise<unknown>) {
  await page.goto('/#/new')
  await page.locator('#simulate-approver').click()
  await page.locator('[name=subject]').fill(first)
  await page.locator('[name=amount]').fill(amounts[0])
  for (const amount of amounts.slice(1)) {
    await page.locator('#add').click()
    await page.locator('[name=amount]').last().fill(amount)
  }
  await page.locator('#name').fill('Bakery website')
  await page.locator(`#${receiver}`).click()
  await expect(page.locator('#receiver')).toHaveValue(receiver === 'pay-myself' ? /^G/ : 'ana@studio.example', { timeout: 30_000 })
  await page.locator('#deposit').click()
  if (recognize) {
    await page.locator('#use-passkey').click()
    await expect(page.locator('#wallets-status')).toContainText('Your wallet is ready', { timeout: 60_000 })
    await expect(page.locator('#use-passkey')).toContainText('It has 1,000 XLM', { timeout: 20_000 })
    // Without the right finger, nothing moves and nothing is kept.
    await recognize(false)
    await page.locator('#use-passkey').click()
    await expect(page.locator('#deposit-result')).toContainText('It was not confirmed', { timeout: 40_000 })
    expect(await page.evaluate(key => localStorage.getItem(key) ?? '[]', `postpaid:escrows:${deployment.contract}`)).toBe('[]')
    await recognize(true)
    await page.locator('#deposit').click()
  }
  await page.locator(recognize ? '#use-passkey' : '#use-test').click()
  // The title first: the rest may still show the escrow before this one.
  await expect(page.locator('#title')).toHaveText('Bakery website', { timeout: 40_000 })
  await expect(page.locator('#worth-of')).toHaveText('In escrow')
  expect(await page.evaluate(key => localStorage.getItem(key), `postpaid:escrows:${deployment.contract}`)).toContain('Bakery website')
}
/** Whoever deposits can also see the pages of the other people. */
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
  await deposit(page, 'Approved: BK5519-1', ['50'])
  await as(page, 'The receiver')
  const older = await simulated(page)
  await deposit(page, 'Approved: BK5519-1', ['7', '11.5'])
  await expect(page.locator('#worth')).toHaveText('18.5 XLM')
  const link = new URL((await page.locator('#send-receiver').getAttribute('href'))!).searchParams.get('body')!.split('\n').pop()!
  await as(page, 'The receiver')
  const email = await simulated(page)

  // Another person: a clean browser, without a wallet.
  const receiver = await (await browser.newContext()).newPage()
  await receiver.goto(link)
  await expect(receiver.locator('#ledger strong')).toHaveText(['Approved: BK5519-1', 'Approved: BK5519-2'], { timeout: 20_000 })
  await expect(receiver.locator('#share')).toBeHidden()
  await expect(receiver.locator('#roles')).toBeHidden()
  await expect(receiver.locator('#intro')).toContainText('You receive this money')
  await expect(receiver.locator('#simulated')).toBeHidden()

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
  await expect(page.locator('#simulate-arrival')).toBeVisible()
  expect(await page.locator('#simulated').isVisible()).toBe(true)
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

test('a fingerprint is enough to pay, and the emails for the others are already written', async ({ browser }, testInfo) => {
  const { page, passkeys, recognize } = await device(browser)
  await deposit(page, 'Approved: BK5522-1', ['20', '30'], 'simulate-receiver', recognize)

  // Whoever approves gets a link to a page where each button writes the email.
  const invitation = new URL((await page.locator('#send-approver').getAttribute('href'))!)
  expect(invitation.pathname).toBe('dana@studio.example')
  const link = invitation.searchParams.get('body')!.split('\n').pop()!
  expect(link).toContain('/#/approve/')
  await expect(page.locator('#intro')).toContainText('You pay.')
  for (const other of ['#claim', '#choose']) await expect(page.locator(other)).toBeHidden()
  await as(page, 'The approver')
  await expect(page.locator('#intro')).toContainText('You approve.')
  await as(page, 'The receiver')
  await expect(page.locator('#choose')).toBeVisible()
  await as(page, 'The payer')
  const approver = await (await browser.newContext(testInfo.project.use)).newPage()
  await approver.goto(link)
  await expect(approver.locator('#approval-amount')).toHaveText('50 XLM', { timeout: 20_000 })
  const email = new URL((await approver.getByRole('link', { name: 'Approve' }).last().getAttribute('href'))!)
  expect([email.protocol, email.pathname, email.searchParams.get('subject')]).toEqual(['mailto:', 'ana@studio.example', 'Approved: BK5522-2'])
  const { violations } = await new AxeBuilder({ page: approver }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations).toEqual([])
  expect(await approver.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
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
  await deposit(payer, 'Approved: BK5521-1', ['9'], 'simulate-receiver')
  await page.goto(new URL((await payer.locator('#send-receiver').getAttribute('href'))!).searchParams.get('body')!.split('\n').pop()!)
  await expect(page.locator('#escrow-receiver')).toHaveText('ana@studio.example', { timeout: 20_000 })
  await expect(page.locator('#escrow-wallet')).toHaveText('Not chosen yet')
  await expect(page.locator('#claim')).toBeHidden()

  // A link that names someone else as the receiver opens with a warning.
  const [, id, packed] = page.url().match(/escrow\/([0-9a-f]{64})\/(.+)/)!
  const details = unpack(packed)!
  const altered = await page.context().newPage()
  await altered.goto(`${new URL(page.url()).origin}/#/escrow/${id}/${pack({ ...details, receiver: { ...details.receiver!, email: 'bob@studio.example' } })}`)
  await expect(altered.locator('#escrow-signer')).toContainText('is not the one of the receiver', { timeout: 20_000 })
  await altered.close()

  // An approval cannot be collected yet, nor can the approver choose.
  await page.locator('#choice-file').setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(page.locator('#escrow-result')).toContainText('The escrow needs one from dana@studio.example')
  await expect(page.locator('#wallet-subject')).toHaveText('Send my Postpaid money to ____')
  await page.locator('#create-my-wallet').click()
  await expect(page.locator('#wallet-subject')).toHaveText(/^Send my Postpaid money to C\w{55}$/, { timeout: 60_000 })
  // Only the browser that simulates a sender can write its emails. The email decides, so anyone can hand it in.
  await as(payer, 'The receiver')
  await payer.locator('#wallet').fill((await page.locator('#wallet-subject').textContent())!.split(' ').pop()!)
  await payer.locator('#simulate-choice').click()
  await expect(payer.locator('#escrow-result')).toContainText('Wallet chosen', { timeout: 120_000 })
  await expect(payer.locator('#escrow-wallet')).toHaveText(/^C/)
  await page.reload()
  await expect(page.locator('#claim')).toBeVisible({ timeout: 20_000 })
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

test('the contract decides when the money can go back, not the clock of the browser', async ({ page }) => {
  await deposit(page, 'Approved: BK5520-1', ['3', '4'])
  await page.clock.setFixedTime(Date.now() + 60 * 86_400_000)
  await page.reload()
  await expect(page.locator('#ledger .status').first()).toContainText('Nobody collected it by', { timeout: 20_000 })
  await expect(page.locator('#claim')).toBeHidden()
  await page.getByRole('button', { name: 'Refund 7 XLM to the payer' }).click()
  await expect(page.locator('#escrow-result')).toContainText('There is still time to collect it', { timeout: 40_000 })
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
