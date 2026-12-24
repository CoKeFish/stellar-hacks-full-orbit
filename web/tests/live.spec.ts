import { expect, test, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { samples } from '../samples'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet, with a proof made in the browser. It needs
// the prover files: see "Prover files" in the README.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.describe.configure({ timeout: 90_000, mode: 'parallel' })

async function promise(page: Page, first: string, amounts: string[]) {
  await page.goto('/#/new')
  await page.locator('#simulate-sender').click()
  await page.locator('[name=subject]').fill(first)
  await page.locator('[name=amount]').fill(amounts[0])
  for (const amount of amounts.slice(1)) {
    await page.locator('#add').click()
    await page.locator('[name=amount]').last().fill(amount)
  }
  await page.locator('#name').fill('Bakery website')
  await page.locator('#pay-myself').click()
  await expect(page.locator('#holder')).toHaveValue(/^G/, { timeout: 30_000 })
  await page.locator('#deposit').click()
  await page.locator('#use-test').click()
  // The title first: the rest may still show the payment before this one.
  await expect(page.locator('#title')).toHaveText('Bakery website', { timeout: 40_000 })
  await expect(page.locator('#worth-of')).toHaveText('Waiting in the contract')
}
async function simulated(page: Page) {
  const download = page.waitForEvent('download')
  await page.locator('#simulated-download').click()
  return (await download).path()
}

test('someone with only the link collects each milestone with its own email', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  // Two payments wait for the same words. Each needs its own approval.
  await promise(page, 'Approved: BK5519-1', ['50'])
  const older = await simulated(page)
  await promise(page, 'Approved: BK5519-1', ['7', '11.5'])
  await expect(page.locator('#worth')).toHaveText('18.5 XLM')
  const link = await page.locator('#share-link').inputValue()
  const email = await simulated(page)

  // Another person: a clean browser, without a wallet.
  const receiver = await (await browser.newContext()).newPage()
  await receiver.goto(link)
  await expect(receiver.locator('#ledger strong')).toHaveText(['Approved: BK5519-1', 'Approved: BK5519-2'], { timeout: 20_000 })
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
  await expect(receiver.locator('#worth-of')).toHaveText('7 XLM paid, 11.5 XLM waiting')
  await receiver.locator('#received-file').setInputFiles(email)
  await expect(receiver.locator('#payment-result')).toContainText('already paid or returned', { timeout: 20_000 })

  // The payer sees it too, and the second milestone still waits.
  await page.reload()
  await expect(page.locator('#ledger .place').first()).toHaveAttribute('data-state', 'paid', { timeout: 20_000 })
  await expect(page.locator('#ledger .place').last()).toHaveAttribute('data-state', 'open')
  await expect(page.locator('#simulate-arrival')).toBeVisible()
  expect(await page.locator('#simulated').isVisible()).toBe(true)
})

test('money sent to an email waits until its owner chooses a wallet', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  await page.goto('/#/new')
  await page.locator('#holder').fill('ana@mailbox.example') // linked by scripts/testnet-check.sh
  await expect(page.locator('#holder-note')).toContainText(`gets paid in ${deployment.link.wallet.slice(0, 5)}`, { timeout: 20_000 })

  await page.locator('#simulate-sender').click()
  await page.locator('#simulate-receiver').click()
  await expect(page.locator('#holder-note')).toContainText('ana@studio.example has no wallet here yet', { timeout: 20_000 })
  await page.locator('[name=amount]').fill('9')
  await page.locator('#deposit').click()
  await page.locator('#use-test').click()
  await expect(page.locator('#payment-holder')).toHaveText('ana@studio.example', { timeout: 40_000 })
  await expect(page.locator('#payment-wallet')).toHaveText('Not chosen yet')
  await expect(page.locator('#claim')).toBeHidden()

  await page.getByRole('link', { name: 'Choose my wallet' }).click()
  await page.locator('#simulate-choice').click()
  await expect(page.locator('#receive-result')).toContainText('ana@studio.example can get paid', { timeout: 60_000 })
  await page.getByRole('link', { name: 'Go to the payment' }).click()
  await expect(page.locator('#payment-wallet')).toHaveText(/^G/, { timeout: 20_000 })
  await page.locator('#simulate-arrival').click()
  await expect(page.locator('#payment-result')).toContainText('9 XLM sent', { timeout: 60_000 })
})

test('the contract decides when the money can go back, not the clock of the browser', async ({ page }) => {
  await promise(page, 'Approved: BK5520-1', ['3', '4'])
  await page.clock.setFixedTime(Date.now() + 60 * 86_400_000)
  await page.reload()
  await expect(page.locator('#ledger .status').first()).toContainText('Nobody collected it by', { timeout: 20_000 })
  await expect(page.locator('#claim')).toBeHidden()
  await page.getByRole('button', { name: 'Return 7 XLM to the payer' }).click()
  await expect(page.locator('#payment-result')).toContainText('There is still time to collect it', { timeout: 40_000 })
})

test('finished payments show how they ended', async ({ page }) => {
  const { id, claim, refund } = deployment.claims.concert
  await page.goto(`/#/p/${id}`)
  await expect(page.locator('#worth-of')).toHaveText('50 XLM paid, 50 XLM returned', { timeout: 20_000 })
  for (const [i, transaction] of [claim, refund].entries()) {
    await expect(page.locator('#ledger a').nth(i)).toHaveAttribute('href', new RegExp(transaction))
  }
  await page.goto(`/#/p/${'0'.repeat(64)}`)
  await expect(page.locator('#title')).toHaveText('Payment not found', { timeout: 20_000 })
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
  await expect(page.locator('#worth')).toHaveText('1000000000 units of an unknown token', { timeout: 20_000 })
  await expect(page.locator('#payment-token')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('50 XLM', { useInnerText: true })
})
