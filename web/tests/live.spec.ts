import { expect, test, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { samples } from '../samples'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet, with a proof made in the browser. It needs
// the prover files: see "Prover files" in the README.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.describe.configure({ timeout: 90_000 })

async function promise(page: Page, subject: string, amount: string) {
  await page.goto('/#/new')
  await page.locator('#simulate-sender').click()
  await page.locator('#new-subject').fill(subject)
  await page.locator('#amount').fill(amount)
  await page.locator('#pay-myself').click()
  await expect(page.locator('#holder')).toHaveValue(/^G/, { timeout: 30_000 })
  await page.locator('#deposit').click()
  await page.locator('#use-test').click()
  await expect(page.locator('h1')).toHaveText('Waiting for an email', { timeout: 40_000 })
}
async function simulated(page: Page) {
  const download = page.waitForEvent('download')
  await page.locator('#simulated-download').click()
  return (await download).path()
}

test('someone with only the link and the email gets paid once', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  const subject = 'Approved: milestone 5519'
  // Two payments wait for the same words. Each needs its own approval.
  await promise(page, subject, '50')
  const older = await simulated(page)
  await promise(page, subject, '7')
  const link = await page.locator('#share-link').inputValue()
  const email = await simulated(page)

  // Another person: a clean browser, without a wallet.
  const receiver = await (await browser.newContext()).newPage()
  await receiver.goto(link)
  await expect(receiver.locator('#payment-subject')).toHaveText(subject, { timeout: 20_000 })
  await expect(receiver.locator('#share')).toBeHidden()
  await expect(receiver.locator('#simulated')).toBeHidden()

  // The wrong email is refused before any download.
  await receiver.locator('#received-file').setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(receiver.locator('#payment-result')).toContainText('This email is from alerts@regional-air.example')
  await receiver.locator('#received-file').setInputFiles(older)
  await expect(receiver.locator('#payment-result')).toContainText('sent before the payment was promised', { timeout: 20_000 })

  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#payment-result')).toContainText('7 XLM sent', { timeout: 60_000 })
  await expect(receiver.locator('#receipt')).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/)

  await page.reload()
  await expect(page.locator('h1')).toHaveText('Paid', { timeout: 20_000 })
  await expect(page.locator('#claim')).toBeHidden()
})

test('finished payments show how they ended', async ({ page }) => {
  await page.goto(`/#/p/${deployment.claims.concert.id}`)
  await expect(page.locator('h1')).toHaveText('Paid', { timeout: 20_000 })
  await expect(page.locator('#receipt')).toHaveAttribute('href', new RegExp(deployment.claims.concert.claim))
  await page.goto(`/#/p/${'0'.repeat(64)}`)
  await expect(page.locator('h1')).toHaveText('Payment not found', { timeout: 20_000 })
})

test('a payment in another token is not shown as XLM', async ({ page }) => {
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
  await page.goto(`/#/p/${deployment.claims.concert.id}`)
  await expect(page.locator('#payment-amount')).toHaveText('500000000 units of an unknown token', { timeout: 20_000 })
  await expect(page.locator('#payment-token')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('50 XLM', { useInnerText: true })
})
