import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { samples } from '../samples'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

const horizon = 'https://horizon-testnet.stellar.org/transactions/*/operations'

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
  await page.locator('[data-dialog=picker]:visible').click()
  await page.getByRole('dialog').getByRole('button').filter({ hasText: sample.sender }).click()
  await expect(page.locator('#example-notice')).toBeVisible()
}

test('the product is independent of the example senders and subjects', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('Payments by signed email')
  await expect(page.locator('#detail')).toBeHidden()
  await expect(page.locator('#examples')).toBeInViewport({ ratio: 1 })
  for (const sample of Object.values(samples)) {
    await expect(page.locator('body')).not.toContainText(sample.sender, { useInnerText: true })
  }
  await expect(page.locator('main')).not.toContainText(/flight|airline|concert|cancel/i)
  await accessible(page)
  await page.locator('#examples').click()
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
    await expect(page.locator('#transaction')).toBeVisible()
    await expect(page.locator('#transaction')).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/tx/${sample.transaction}`)
    await accessible(page)
    await page.locator('.original').click()
    await expect(page.locator('#full-subject')).toHaveText(sample.subject)
    await page.keyboard.press('Escape')
    await expect(page.locator('#transaction')).toBeVisible()
    await page.locator('#reset').click()
    await expect(page.locator('#examples')).toBeFocused()
  })
}

test('a failed lookup can be retried, and a mismatched or unpaid operation never succeeds', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 568 })
  let tries = 0
  const bad = operations(samples.flight)
  bad._embedded.records[0].parameters[4].value = samples.concert.parameters[4]
  const unpaid = operations(samples.flight)
  unpaid._embedded.records[0].asset_balance_changes = []
  await page.route(horizon, route => ++tries === 1
    ? route.abort() : route.fulfill({ json: [bad, unpaid][tries - 2] ?? operations(samples.flight) }))
  await page.goto('/')
  await chooseExample(page, samples.flight)
  await expect(page.locator('#verify')).toBeInViewport({ ratio: 1 })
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

test('switching samples cancels an outstanding lookup', async ({ page }) => {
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
  finish()
  await expect(page.locator('#subject')).toHaveText(samples.concert.subject)
  await expect(page.locator('#transaction')).toBeHidden()
  await expect(page.locator('#verify')).toBeEnabled()
})

test('inspect, download and reopen a sample, reject an edited copy locally', async ({ page }) => {
  await page.goto('/')
  await chooseExample(page, samples.flight)
  await page.locator('.original').click()
  await page.locator('summary').press('Enter')
  await expect(page.locator('#headers')).toContainText('DKIM-Signature')
  const download = page.waitForEvent('download')
  await page.locator('#download').click()
  const original = test.info().outputPath('flight.eml')
  await (await download).saveAs(original)
  await page.keyboard.press('Escape')
  await expect(page.locator('.original')).toBeFocused()
  await page.locator('#reset').click()
  const network: string[] = []
  page.on('request', req => network.push(req.url()))
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#choose').press('Enter')
  await (await chooser).setFiles({
    name: 'flight.eml', mimeType: 'message/rfc822',
    buffer: Buffer.from(samples.flight.raw.replace('WR123', 'WR124')),
  })
  await expect(page.locator('#preview')).toContainText('unverified')
  await expect(page.locator('#verify')).toBeHidden()
  await expect(page.locator('#transaction')).toBeHidden()
  await page.locator('#reset').click()
  await page.locator('#file').setInputFiles(original)
  await expect(page.locator('#subject')).toHaveText(samples.flight.subject)
  await expect(page.locator('#verify')).toBeVisible()
  expect(network).toEqual([])
})

test('other email previews stay local and never borrow a verified receipt', async ({ page }) => {
  await page.route(horizon, route => route.fulfill({ json: operations(samples.flight) }))
  await page.goto('/')
  await chooseExample(page, samples.flight)
  await page.locator('#verify').click()
  await expect(page.locator('#transaction')).toBeVisible()
  await page.locator('#reset').click()
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.locator('#file').setInputFiles({
    name: 'approval.eml', mimeType: 'message/rfc822',
    buffer: Buffer.from('From: Operations <office@business.example>\r\nSubject: Milestone 46 approved\r\n\r\n<img src="https://tracker.example/secret">'),
  })
  await expect(page.locator('#sender')).toHaveText('Operations')
  await expect(page.locator('#subject')).toHaveText('Milestone 46 approved')
  await expect(page.locator('#preview')).toContainText('unverified')
  await expect(page.locator('#example-notice')).toBeHidden()
  await expect(page.locator('#transaction')).toBeHidden()
  await expect(page.locator('#verify')).toBeHidden()
  await expect(page.locator('.original')).toBeHidden()
  await expect(page.locator('.result')).toBeHidden()
  await page.locator('#reset').click()
  await expect(page.locator('#subject')).toHaveText('')
  expect(requests).toEqual([])
})

test('unreadable files show a recoverable error', async ({ page }) => {
  await page.goto('/')
  await page.locator('#file').setInputFiles({ name: 'empty.eml', mimeType: 'message/rfc822', buffer: Buffer.from('') })
  await expect(page.getByRole('alert')).toContainText('Cannot read')
  await chooseExample(page, samples.concert)
  await expect(page.locator('#subject')).toHaveText(samples.concert.subject)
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
