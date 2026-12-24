import { expect, test, type Page } from '@playwright/test'
import { StrKey } from '@stellar/stellar-sdk/base'
import { samples } from '../samples'
import { pack, unpack } from '../src/details'
import deployment from '../../deployments/testnet.json' with { type: 'json' }

// The whole product against testnet, with a proof made in the browser. It needs
// the prover files: see "Prover files" in the README.
test.skip(!process.env.LIVE_TESTNET, 'Set LIVE_TESTNET=1 to run it')
test.describe.configure({ timeout: 240_000, mode: 'parallel' })

async function deposit(page: Page, first: string, amounts: string[], receiver: 'simulate-receiver' | 'pay-myself' = 'pay-myself') {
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
  await page.locator('#use-test').click()
  // The title first: the rest may still show the escrow before this one.
  await expect(page.locator('#title')).toHaveText('Bakery website', { timeout: 40_000 })
  await expect(page.locator('#worth-of')).toHaveText('In escrow')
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
  const older = await simulated(page)
  await deposit(page, 'Approved: BK5519-1', ['7', '11.5'])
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

test('the owner of an email chooses a wallet and gets paid, and no email reaches the network', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proving needs a computer')
  const sent = sentBy(page)
  await deposit(page, 'Approved: BK5521-1', ['9'], 'simulate-receiver')
  await expect(page.locator('#escrow-receiver')).toHaveText('ana@studio.example')
  await expect(page.locator('#escrow-wallet')).toHaveText('Not chosen yet')
  await expect(page.locator('#claim')).toBeHidden()

  // A link that names someone else as the receiver opens with a warning.
  const [, id, packed] = page.url().match(/escrow\/([0-9a-f]{64})(?:\/(.+))?/)!
  const details = unpack(packed ?? (await page.locator('#share-link').inputValue()).split('/').pop()!)!
  const altered = await page.context().newPage()
  await altered.goto(`/#/escrow/${id}/${pack({ ...details, receiver: { ...details.receiver!, email: 'bob@studio.example' } })}`)
  await expect(altered.locator('#escrow-signer')).toContainText('is not the one of the receiver', { timeout: 20_000 })
  await altered.close()

  // An approval cannot be collected yet, nor can the approver choose.
  await page.locator('#choice-file').setInputFiles({ name: 'other.eml', mimeType: 'message/rfc822', buffer: Buffer.from(samples.flight.raw) })
  await expect(page.locator('#escrow-result')).toContainText('The escrow needs one from dana@studio.example')
  await expect(page.locator('#wallet-subject')).toHaveText(/^Send my Postpaid money to G\w{55}$/)
  await page.locator('#simulate-choice').click()
  await expect(page.locator('#escrow-result')).toContainText('Wallet chosen', { timeout: 120_000 })
  await expect(page.locator('#escrow-wallet')).toHaveText(/^G/)
  await page.locator('#simulate-arrival').click()
  await expect(page.locator('#escrow-result')).toContainText('9 XLM sent', { timeout: 120_000 })

  expect(sent.some(text => text.includes('set_wallet'))).toBe(true) // the reading of the requests works
  for (const secret of [/studio\.example/i, /BK5521/, /Bakery/]) expect(sent.filter(text => secret.test(text))).toEqual([])

  // Someone with only the id sees the public part.
  const stranger = await (await page.context().browser()!.newContext()).newPage()
  await stranger.goto(`/#/escrow/${id}`)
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
