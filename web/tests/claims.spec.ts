import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { samples } from '../samples'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

const horizon = 'https://horizon-testnet.stellar.org/transactions/*/operations'
const HOLDER = samples.flight.claim.claimant

// Mock the network boundary only. Run LIVE_TESTNET=1 to exercise real receipts.
function operations(sample: typeof samples.flight) {
  return { _embedded: { records: [{
    transaction_successful: true,
    transaction_hash: sample.transaction,
    type: 'invoke_host_function',
    parameters: sample.parameters.map(value => ({ value })),
    asset_balance_changes: [{
      type: 'transfer', asset_type: 'native', amount: '50.0000000',
      from: deployment.contract, to: sample.claim.claimant,
    }],
  }] } }
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}

async function chooseExample(page: Page, sample: typeof samples.flight) {
  await page.locator('[data-dialog=picker]').click()
  await page.getByRole('dialog').getByRole('button').filter({ hasText: sample.sender }).click()
  await expect(page.locator('#detail')).toBeVisible()
}

const eml = (raw: string) => ({ name: 'mail.eml', mimeType: 'message/rfc822', buffer: Buffer.from(raw) })

test('the product is independent of the example senders and subjects', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('Approve payments by email')
  await expect(page.getByRole('link', { name: 'Promise a payment' })).toBeInViewport({ ratio: 1 })
  for (const sample of Object.values(samples)) {
    await expect(page.locator('body')).not.toContainText(sample.sender, { useInnerText: true })
  }
  await expect(page.locator('main')).not.toContainText(/flight|airline|concert|cancel/i)
  await accessible(page)
  await page.locator('[data-dialog=picker]').click()
  await accessible(page)
})

for (const sample of Object.values(samples)) {
  test(`verify ${sample.kind} and inspect the original transaction`, async ({ page }) => {
    if (!process.env.LIVE_TESTNET) {
      await page.route(horizon, route => route.fulfill({ json: operations(sample) }))
    }
    await page.goto('/')
    await chooseExample(page, sample)
    await expect(page.locator('#subject')).toHaveText(sample.subject)
    const request = page.waitForRequest(horizon)
    await page.locator('#verify').click()
    expect((await request).url()).toContain(sample.transaction)
    await expect(page.locator('#status')).toContainText('The holder received 50 test XLM', { timeout: 12000 })
    await expect(page.locator('#transaction')).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/tx/${sample.transaction}`)
    await accessible(page)
    await page.locator('.original').click()
    await expect(page.locator('#full-subject')).toHaveText(sample.subject)
    await page.keyboard.press('Escape')
    await expect(page.locator('#transaction')).toBeVisible()
  })
}

test('a failed lookup can be retried, and a mismatched or unpaid operation never succeeds', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 568 })
  let tries = 0
  const bad = operations(samples.flight)
  bad._embedded.records[0].parameters[5].value = samples.concert.parameters[5]
  const unpaid = operations(samples.flight)
  unpaid._embedded.records[0].asset_balance_changes = []
  await page.route(horizon, route => ++tries === 1
    ? route.abort() : route.fulfill({ json: [bad, unpaid][tries - 2] ?? operations(samples.flight) }))
  await page.goto('/')
  await chooseExample(page, samples.flight)
  await page.locator('#verify').press('Enter')
  await expect(page.locator('#status')).toContainText('Proof verified locally')
  await expect(page.locator('#transaction')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused()
  await expect(page.locator('#verify')).toBeInViewport({ ratio: 1 })
  await accessible(page)
  await page.getByRole('button', { name: 'Try again' }).click()
  for (const record of [bad, unpaid]) {
    await expect(page.locator('#status')).toContainText('Transaction mismatch')
    await expect(page.locator('#transaction')).toBeHidden()
    const next = page.waitForResponse(horizon)
    await page.getByRole('button', { name: 'Try again' }).click()
    expect(await (await next).json()).not.toEqual(record)
  }
  await expect(page.locator('#transaction')).toBeVisible()
})

test('switching examples cancels an outstanding lookup', async ({ page }) => {
  let finish!: () => void
  const paused = new Promise<void>(resolve => { finish = resolve })
  await page.route(horizon, async route => {
    await paused
    await route.fulfill({ json: operations(samples.flight) })
  })
  await page.goto('/')
  await chooseExample(page, samples.flight)
  await page.locator('#verify').click()
  await expect(page.locator('#status')).toContainText('Proof verified locally')
  await chooseExample(page, samples.concert)
  await expect(page.locator('#subject')).toHaveText(samples.concert.subject)
  finish()
  await expect(page.locator('#transaction')).toBeHidden()
  await expect(page.locator('#verify')).toBeEnabled()
})

test('a payer learns what is missing, then what will happen', async ({ page }) => {
  await page.goto('/#/new')
  await accessible(page)
  await page.locator('#deposit').click()
  await expect(page.locator('#email-error')).toContainText('Choose an email')
  await expect(page.locator('#holder-error')).toContainText('Stellar address')
  await expect(page.locator('#sample')).toBeFocused()
  await accessible(page)

  await page.locator('#simulate-sender').click()
  await expect(page.locator('#new-signer')).toHaveText('Simulated sender, to try the app')
  await page.locator('#new-subject').fill('Approved: diseño 1')
  await page.locator('#holder').fill('GABC')
  await page.locator('#amount').fill('0')
  await page.locator('#deposit').click()
  await expect(page.locator('#email-error')).toContainText('Accents')
  await expect(page.locator('#amount-error')).toContainText('above zero')
  await expect(page.locator('#new-subject')).toBeFocused()

  await page.locator('#new-subject').fill('Approved')
  await expect(page.locator('#new-subject-hint')).toContainText('Better with a reference')
  await page.locator('#new-subject').fill('Approved: invoice 1')
  await expect(page.locator('#new-subject-hint')).not.toContainText('reference')
  await page.locator('#holder').fill(HOLDER)
  await page.locator('#amount').fill('12.5')
  await page.locator('#deadline').fill('2099-01-31')
  await expect(page.locator('#summary')).toHaveText(
    `If dana@studio.example sends “Approved: invoice 1” by the end of January 31, 2099, 12.5 XLM go to ${HOLDER.slice(0, 5)}…${HOLDER.slice(-5)}. If not, you can take them back from February 7, 2099.`)
  await page.getByRole('button', { name: 'Deposit 12.5 XLM' }).click()
  await expect(page.locator('#wallets')).toBeVisible()
  await expect(page.locator('.error:not(:empty)')).toHaveCount(0)
  await accessible(page)
})

test('an email is checked on the device, and a changed one is refused with the reason', async ({ page }) => {
  await page.goto('/#/new')
  await expect(page.locator('#new')).toBeVisible()
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  const attempts: [string, string][] = [
    ['', 'no email headers'],
    ['From: A <a@business.example>\r\nSubject: Milestone 46 approved\r\n\r\nHi', 'not signed'],
    [samples.flight.raw.replace('WR123', 'WR124'), 'was changed after it was sent'],
    [samples.flight.raw.replace('alerts@', 'billing@'), 'was changed after it was sent'],
    [samples.flight.raw.replace('s=test', 's=other'), 'no longer publishes the key'],
  ]
  for (const [raw, reason] of attempts) {
    await page.locator('#sample-file').setInputFiles(eml(raw))
    await expect(page.locator('#email-error')).toContainText(reason)
    await expect(page.locator('#with-email')).toBeHidden()
  }
  await page.locator('#sample-file').setInputFiles(eml(samples.flight.raw))
  await expect(page.locator('#new-sender')).toHaveText(samples.flight.email)
  await expect(page.locator('#new-subject')).toHaveValue(samples.flight.subject)
  await expect(page.locator('#email-error')).toBeEmpty()
  expect(requests).toEqual([])
})

test('a domain made to look like another one is refused', async ({ page }) => {
  // The key is the attacker's: they control everything under attacker.net.
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const published = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  await page.route(/dns\.google|cloudflare-dns/, route => route.fulfill({ json: { Answer: [{ type: 16, data: `"p=${published}"` }] } }))
  const forged = (tags: string) => {
    const headers = 'from:Big Company <pay@big-company.com>\r\nsubject:Approved: invoice 1\r\ndate:Wed, 23 Dec 2026 20:20:05 +0000\r\n'
    const signature = `v=1; a=rsa-sha256; c=relaxed/relaxed; ${tags}; h=from:subject:date; bh=AAAA; b=`
    const b = createSign('RSA-SHA256').update(`${headers}dkim-signature:${signature}`).sign(privateKey, 'base64')
    return eml(`DKIM-Signature: ${signature}${b}\r\n${headers}\r\nHi`)
  }
  await page.goto('/#/new')
  await expect(page.locator('#new')).toBeVisible()
  for (const tags of [
    'd=big-company.com._domainkey.attacker.net; s=s1',
    'd=big-company.com._DOMAINKEY.attacker.net; s=s1',
    'd=attacker.net; s=s1._domainkey.big-company.com',
  ]) {
    await page.locator('#sample-file').setInputFiles(forged(tags))
    await expect(page.locator('#email-error'), tags).toContainText('Do not trust it')
    await expect(page.locator('#with-email')).toBeHidden()
  }
  // The same key under its real domain is accepted, with a warning.
  await page.locator('#sample-file').setInputFiles(forged('d=attacker.net; s=s1'))
  await expect(page.locator('#new-signer')).toContainText('Signed by attacker.net, a different domain')
  await expect(page.locator('#new-signer')).toHaveAttribute('data-state', 'warning')
})

test('a broken payment link says what to do', async ({ page }) => {
  await page.goto('/#/receive')
  await accessible(page)
  await page.locator('#link').fill('hello')
  await page.getByRole('button', { name: 'Open' }).click()
  await expect(page.locator('#link-error')).toContainText('not a payment link')
  await page.route('https://soroban-testnet.stellar.org/**', route => route.abort())
  await page.locator('#link').fill(`https://example.com/#/p/${deployment.claims.flight.id}`)
  await page.getByRole('button', { name: 'Open' }).click()
  await expect(page.locator('h1')).toHaveText('No answer from Stellar')
})

test('help is keyboard accessible and layout fits narrow screens', async ({ page }) => {
  await page.goto('/')
  await page.setViewportSize({ width: 320, height: 650 })
  await page.locator('[data-dialog=guide]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#guide')).toBeVisible()
  await accessible(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-dialog=guide]')).toBeFocused()
  for (const view of ['', 'new', 'receive', 'example/concert']) {
    await page.goto(`/#/${view}`)
    await expect(page.locator('.letter > :is(section, form):visible')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBe(320)
  }
})
