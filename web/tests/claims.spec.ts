import { expect, test, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { Keypair, xdr } from '@stellar/stellar-sdk/base'
import { execFileSync } from 'node:child_process'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { wholePage } from '../pages'
import { samples } from '../samples'
import { composeLink } from '../src/compose'
import { newCode, pack, signerOf, subjectHash, unpack } from '../src/details'
import { es } from '../src/es'
import { keysOf } from '../src/mail'
import { fits } from '../src/match'
import type { Record } from '../src/stellar'
import { subjectsOf } from '../src/trustless'
import deployment from '../../deployments/testnet.json' with { type: 'json' }
import { nextJanuary } from './world'

const horizon = 'https://horizon-testnet.stellar.org/transactions/*/operations'
const WALLET = samples.flight.claim.claimant

// Mock the network boundary only. Run LIVE_TESTNET=1 to exercise real receipts.
function operations(sample: typeof samples.flight) {
  return {
    _embedded: {
      records: [
        {
          transaction_successful: true,
          transaction_hash: sample.transaction,
          type: 'invoke_host_function',
          parameters: sample.parameters.map(value => ({ value })),
          asset_balance_changes: [
            {
              type: 'transfer',
              asset_type: 'native',
              amount: '50.0000000',
              from: deployment.contract,
              to: sample.claim.claimant,
            },
          ],
        },
      ],
    },
  }
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}

async function chooseExample(page: Page, sample: typeof samples.flight) {
  // They belong to the demo.
  if (!(await page.locator('#demo').isVisible())) await page.goto('/#/demo')
  await page.locator('[data-dialog=picker]').click()
  await page.getByRole('dialog').getByRole('button').filter({ hasText: sample.sender }).click()
  await expect(page.locator('#detail')).toBeVisible()
}

/** Checks that would leave the page. Stellar stays silent unless a test answers for it. */
const offline = (page: Page) => page.route(/soroban-testnet\.stellar\.org|\/escrows\/|\/health$/, route => route.abort())

/** Answers the first questions of the form. Only the amount is missing. */
async function answer(page: Page, receiver: string, approver: string, who: 'Me' | 'Someone else' = 'Someone else') {
  await page.locator('#receiver').fill(receiver)
  await page.locator('#receiver').press('Enter')
  await page.getByRole('radio', { name: who }).check()
  await page.locator('#approver').fill(approver)
  await page.locator('#approver').press('Enter')
  await expect(page.locator('[name=amount]').first()).toBeFocused()
}

const eml = (raw: string) => ({ name: 'mail.eml', mimeType: 'message/rfc822', buffer: Buffer.from(raw) })

test('the landing explains a general product and calls its examples examples', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#home h1')).toHaveText('Follow up and pay by email')
  await expect(page.locator('.hero').getByRole('link', { name: 'Deposit in escrow' })).toBeInViewport({ ratio: 1 })
  for (const section of await page.locator('#home > section').all()) {
    const text = await section.innerText()
    if (/flight|airline|concert/i.test(text)) expect(text).toContain('These are examples')
  }
  await accessible(page)
})

test('the example of the home moves alone, stops and also works without motion', async ({ page }) => {
  await page.goto('/')
  const step = page.locator('#scenes [aria-current]')
  const title = page.locator('.reel h2:visible')
  await page.locator('#example').scrollIntoViewIfNeeded()
  await expect(title).toHaveText('The payer fills in three things')
  const tops = await page.locator('#scenes li').evaluateAll(steps => steps.map(step => step.getBoundingClientRect().top))
  expect(new Set(tops).size, 'the steps are in one row').toBe(1)
  await expect(step).toHaveText('Send', { timeout: 12_000 })
  await expect(title).toHaveText('One tap sends the link')
  await page.getByRole('button', { name: 'Pause' }).click()
  const bar = () =>
    page.evaluate(async () => {
      // A browser takes one frame to pause or play.
      await Promise.all(document.getAnimations().map(animation => animation.ready))
      return getComputedStyle(document.querySelector('#scenes [aria-current]')!, '::before').transform
    })
  const stopped = await bar()
  await page.waitForTimeout(700)
  expect(await bar()).toBe(stopped)
  await page.getByRole('button', { name: 'Play' }).click()
  await page.waitForTimeout(200)
  expect(await bar()).not.toBe(stopped)

  // Choosing a different step while paused shows its completed illustration.
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.locator('#scenes').getByRole('button', { name: 'Receive' }).click()
  await expect(title).toHaveText('Ana sets up her wallet')
  await expect(page.locator('.reader .outcome').last()).toHaveCSS('opacity', '1')
  const ready = await bar()
  await page.getByRole('button', { name: 'Play' }).click()
  await page.waitForTimeout(200)
  expect(await bar()).not.toBe(ready)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('#pause')).toBeHidden()
  await page.locator('#scenes').getByRole('button', { name: 'Paid' }).click()
  await expect(title).toHaveText('That email brings the money, and it is all in writing')
  await expect(page.locator('.receipt .postage')).toHaveCSS('opacity', '1')
  expect(await page.locator('#example').evaluate(root => root.getAnimations({ subtree: true }).length)).toBe(0)
  await accessible(page)
})

test('the example also shows a payer who approves', async ({ page }) => {
  await page.goto('/')
  const title = page.locator('.reel h2:visible')
  await page.locator('#scenes').getByRole('button', { name: 'Approve' }).click()
  await expect(title).toHaveText('Dana approves by email')
  await page.locator('#case [value=me]').check()
  await expect(page.locator('#scenes [aria-current]')).toHaveText('Deposit') // from the beginning
  await expect(page.locator('.reel .type:visible')).toHaveText(['ana@studio.example', 'Me', '100'])
  await page.locator('#scenes').getByRole('button', { name: 'Approve' }).click()
  await expect(title).toHaveText('The payer approves by email')
  await expect(page.getByRole('link', { name: 'Try the demo' })).toHaveAttribute('href', '#/demo/me')
  await accessible(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('the service and the demo do not mix', async ({ page }) => {
  await offline(page)
  for (const view of ['', 'new', 'receive', 'wallet', 'trustless']) {
    await page.goto(`/#/${view}`)
    await expect(page.locator(view ? '.sheet:visible' : '#home:visible')).toHaveCount(1)
    await expect(page.locator('#demo')).toBeHidden()
    await expect(page.locator('main'), view).not.toContainText(/simulat/i, { useInnerText: true })
    await expect(page.locator('.network')).toBeInViewport() // the money is never taken for real
  }
  await page.goto('/')
  await page.getByRole('link', { name: 'Try the demo' }).click()
  await expect(page.locator('#demo')).toContainText('Simulated people')
  await expect(page.locator('#receiver')).toHaveValue('ana@studio.example')
  await accessible(page)
  await page.locator('[data-dialog=picker]').click()
  await accessible(page)
  await page.keyboard.press('Escape')
  // The example is already filled in: three taps pay it.
  for (const step of ['#approver', '#wallets-status']) {
    await page.locator('#deposit').click()
    await expect(page.locator(step)).toBeVisible()
  }
  await expect(page.locator('#deposit')).toHaveText('Deposit 100 USDC')
  await expect(page.locator('#wallets-status')).toHaveText('The demo pays with test money.')
  await expect(page.locator('#use-varial')).toBeHidden()
  // The service starts empty.
  await page.locator('#demo').getByRole('link', { name: 'Leave' }).click()
  await page.getByRole('link', { name: 'Deposit in escrow' }).click()
  await expect(page.locator('#receiver')).toHaveValue('')
  await expect(page.locator('#demo')).toBeHidden()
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
    await expect(page.locator('#status')).toContainText('The receiver got 50 test XLM', { timeout: 12000 })
    await expect(page.locator('#transaction')).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/tx/${sample.transaction}`)
    await accessible(page)
    await page.locator('#detail [data-dialog=original]').click()
    await expect(page.locator('#full-subject')).toHaveText(sample.subject)
    await page.keyboard.press('Escape')
    await expect(page.locator('#transaction')).toBeVisible()
  })
}

test('a failed lookup can be retried, and a mismatched or unpaid operation never succeeds', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 568 })
  let tries = 0
  const bad = operations(samples.flight)
  bad._embedded.records[0].parameters[4].value = samples.concert.parameters[4]
  const unpaid = operations(samples.flight)
  unpaid._embedded.records[0].asset_balance_changes = []
  await page.route(horizon, route =>
    ++tries === 1 ? route.abort() : route.fulfill({ json: [bad, unpaid][tries - 2] ?? operations(samples.flight) }),
  )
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
  const paused = new Promise<void>(resolve => {
    finish = resolve
  })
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

test('a payer answers one question at a time, and can change any answer', async ({ page }) => {
  await offline(page)
  await page.goto('/#/new')
  const next = page.locator('#deposit')
  const question = page.locator('#stages [aria-current=step] > h2')
  await expect(question).toHaveText('Who receives the money?')
  for (const later of ['#approver', '#name']) await expect(page.locator(later)).toBeHidden()
  await expect(page.locator('#stages .then:visible')).toHaveCount(0)
  await accessible(page)
  await next.click()
  await expect(page.locator('#receiver-error')).toHaveText('Write who receives the money.')
  await expect(page.locator('#receiver')).toBeFocused()
  await page.locator('#receiver').fill('GABC')
  await next.click()
  await expect(page.locator('#receiver-error')).toContainText('Write an email address, a Stellar address or a name')
  // Nobody could take the money out of the contract itself.
  await page.locator('#receiver').fill(deployment.contract)
  await next.click()
  await expect(page.locator('#receiver-error')).toContainText('is not a wallet: nobody could take the money out of it')
  await expect(page.locator('#approver')).toBeHidden()
  await accessible(page)
  await page.locator('#receiver').fill(WALLET)
  // One click is enough, even if it is also what ends the writing.
  await next.click()

  // The answer folds, and the next question opens.
  await expect(question).toHaveText('Who approves?')
  await expect(page.locator('#receiver')).toBeHidden()
  await expect(page.locator('#receiver-answer')).toContainText(WALLET.slice(-5))
  await expect(page.locator('#approver')).toBeFocused()
  await expect(page.locator('#approver-label')).toHaveText('Your email')
  await expect(page.locator('#approver')).toHaveAttribute('autocomplete', 'email')
  await next.click()
  await expect(page.locator('#approver-error')).toHaveText('Write the email of who approves.')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await expect(page.locator('#approver-label')).toHaveText('Their email')
  await accessible(page)
  await page.locator('#approver').fill('dana@studio.example')
  await page.locator('#approver').press('Enter')

  await expect(question).toHaveText('How much?')
  const [subject, amount, due] = ['subject', 'amount', 'due'].map(name => page.locator(`[name=${name}]`))
  await expect(amount).toBeFocused()
  await expect(subject).toBeHidden() // the app wrote it
  await expect(next).toHaveText('Deposit')
  for (const [wrong, reason] of [
    ['0', 'above zero'],
    ['-5', 'above zero'],
    ['1,000', 'without a sign for the thousands'],
    ['12,5', 'only the number'],
    ['1.234', 'It could be 1234 or 1.2340'],
    ['1,23,456.5', 'only the number'],
    ['1,234.123456789', 'seven decimals'],
    ['1.12345678', 'seven decimals'],
    ['1234567890123', 'a smaller amount'],
  ]) {
    await amount.fill(wrong)
    await expect(page.locator('#milestones .error')).toBeEmpty() // it is being corrected
    await expect(amount).toHaveAttribute('aria-invalid', 'false')
    await next.click()
    await expect(page.locator('#milestones .error')).toContainText(reason)
  }
  await page.locator('#edit-subjects').click()
  await subject.fill('Approved: diseño 1')
  await next.click()
  await expect(page.locator('#milestones .error')).toContainText('without accents')
  // Another email with the same subject could release the money.
  for (const generic of ['Approved', 'Approved 1', 'Milestone 2 is done']) {
    await subject.fill(generic)
    await next.click()
    await expect(page.locator('#milestones .error')).toContainText('Add a reference that only this job has')
  }
  await subject.fill('Approved: invoice 1042')
  // A spreadsheet writes the thousands, and with both signs there is no doubt.
  for (const [copied, pays] of [
    ['1,234.50', '1,234.5'],
    ['1.234,50', '1,234.5'],
    ['1,234,567', '1,234,567'],
    ['1.234.567,125', '1,234,567.125'],
  ]) {
    await amount.fill(copied)
    await expect(next).toHaveText(`Deposit ${pays} USDC`)
  }
  await amount.fill('12.5')
  const year = nextJanuary()
  await due.fill(`${year}-01-31`)
  // What will happen, and one button that says how much.
  await expect(page.locator('.agreement:visible')).toHaveText(
    `If dana@studio.example sends “Approved: invoice 1042” by the end of January 31, ${year}, 12.5 USDC go to ${WALLET.slice(0, 5)}…\u2060${WALLET.slice(-5)}. If not, you can get a refund from February 7, ${year}.`,
  )
  await expect(next).toHaveText('Deposit 12.5 USDC')
  await page.locator('#currency').selectOption('XLM')
  await expect(next).toHaveText('Deposit 12.5 XLM')
  await accessible(page)

  // An answer opens again where it was, and then the payer goes back to the last question.
  await page.getByRole('button', { name: 'Change who receives' }).click()
  await expect(page.locator('#receiver')).toBeFocused()
  await expect(page.locator('#receiver')).toHaveValue(WALLET)
  await expect(page.locator('#approver-answer')).toHaveText('dana@studio.example')
  await page.locator('#receiver').fill('ana@studio.example')
  await page.locator('#receiver').press('Enter')
  await expect(question).toHaveText('How much?')
  await expect(amount).toHaveValue('12.5')
  await expect(page.locator('.agreement:visible')).toContainText('12.5 XLM go to ana@studio.example')

  // Nobody pays by accident someone who approves their own payment.
  await expect(page.locator('#review-note')).toBeEmpty()
  await page.getByRole('button', { name: 'Change who receives' }).click()
  await page.locator('#receiver').fill('Dana@studio.example')
  await page.locator('#receiver').press('Enter')
  await expect(page.locator('#review-note')).toHaveText(/dana@studio\.example approves their own payment/i)
  await accessible(page)
})

test('a reload erases nothing that the payer wrote', async ({ page }) => {
  await offline(page)
  await page.goto('/#/new/milestones')
  const question = page.locator('#stages [aria-current=step] > h2')
  await page.locator('#receiver').fill('ana@studio.example')
  await page.reload()
  await expect(question).toHaveText('Who receives the money?')
  await expect(page.locator('#receiver')).toHaveValue('ana@studio.example')

  // Whoever is quicker than the check of the old answer does not wait for it.
  await page.route(/dns\.google|cloudflare-dns/, async route => {
    await new Promise(resolve => setTimeout(resolve, 3000))
    await route.fulfill({ json: { Status: 3 } }).catch(() => {}) // the test may be over
  })
  await page.locator('#receiver').fill('ana@nowhere.invalid')
  await page.reload()
  await expect(page.locator('#receiver')).toHaveValue('ana@nowhere.invalid')
  await answer(page, 'zoe@studio.example', 'dana@studio.example')
  await page.locator('#name').fill('Bakery website')
  await page.locator('#currency').selectOption('XLM')
  await page.locator('.remove').first().click()
  await page.locator('#edit-subjects').click()
  await page.locator('[name=subject]').last().fill('Invoice BK1042')
  for (const [index, amount] of ['50', '70'].entries()) await page.locator('[name=amount]').nth(index).fill(amount)
  const first = await page.locator('[name=subject]').first().inputValue()
  await page.reload()
  await expect(question).toHaveText('How much?')
  await expect(page.locator('#receiver-answer')).toHaveText('zoe@studio.example')
  await expect(page.locator('#approver-answer')).toHaveText('dana@studio.example')
  await expect(page.locator('#name')).toHaveValue('Bakery website')
  for (const [index, subject] of [first, 'Invoice BK1042'].entries())
    await expect(page.locator('[name=subject]').nth(index)).toHaveValue(subject)
  await expect(page.locator('#deposit')).toHaveText('Deposit 120 XLM')

  // An answer that was open stays open, and the others keep theirs.
  await page.getByRole('button', { name: 'Change who approves' }).click()
  await page.reload()
  await expect(question).toHaveText('Who approves?')
  await expect(page.getByRole('radio', { name: 'Someone else' })).toBeChecked()
  await page.locator('#deposit').click()
  await expect(page.locator('#deposit')).toHaveText('Deposit 120 XLM')

  // It is not for another form, nor for another browser tab.
  await page.goto('/#/several')
  await expect(page.locator('#people')).toBeEmpty()
  await page.goto('/#/new')
  await expect(page.locator('#receiver')).toBeEmpty()
  await page.locator('#receiver').fill('ana@studio.example')
  const other = await page.context().newPage()
  await other.goto('/#/new')
  await expect(other.locator('#receiver')).toBeEmpty()

  // A link that fills in the form starts again only if it is another one.
  await page.goto('/#/new/for/receiver=ana%40studio.example&amount=30')
  await answer(page, 'bruno@studio.example', 'dana@studio.example')
  await page.reload()
  await expect(page.locator('#receiver-answer')).toHaveText('bruno@studio.example')
  await expect(page.locator('#deposit')).toHaveText('Deposit 30 USDC')
  await page.goto('/#/new/for/receiver=carla%40studio.example&amount=45')
  await expect(page.locator('#receiver')).toHaveValue('carla@studio.example')
  await expect(page.locator('#receiver')).toBeVisible()
})

test('whoever paid before chooses people instead of writing them', async ({ page }) => {
  await offline(page)
  const entry = (receiver: string, approver: string, more: object) => ({
    id: String(Math.random()),
    title: 'Website',
    receipts: {},
    mine: true,
    ...more,
    details: pack({
      name: 'Website',
      code: 1n,
      subjects: ['Approved: 1'],
      approver: { email: approver, keys: ['k'] },
      receiver: { email: receiver, keys: ['k'] },
    }),
  })
  await page.addInitScript(
    ([key, list]) => localStorage.setItem(key, list),
    [
      `postpaid:escrows:${deployment.contract}`,
      JSON.stringify([
        entry('ana@studio.example', 'roy@studio.example', { self: true }),
        entry('bob@studio.example', 'dana@studio.example', {}),
        entry('ana@studio.example', 'dana@studio.example', {}),
        entry('simulated@studio.example', 'simulated@studio.example', { demo: true }),
      ]),
    ],
  )
  await page.goto('/#/new')
  await expect(page.locator('#receiver-known button')).toHaveText(['ana@studio.example', 'bob@studio.example'])
  await accessible(page)
  await page.getByRole('button', { name: 'ana@studio.example' }).click() // that is the whole answer
  await expect(page.locator('#approver')).toHaveValue('roy@studio.example')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await expect(page.locator('#approver')).toHaveValue('')
  await page.locator('#approver-known').getByRole('button', { name: 'dana@studio.example' }).click()
  await expect(page.locator('[name=amount]')).toBeFocused()
  await expect(page.locator('#receiver-answer')).toHaveText('ana@studio.example')
  await expect(page.locator('#approver-answer')).toHaveText('dana@studio.example')
  // The demo has its own people.
  await page.goto('/#/demo')
  await expect(page.locator('.person')).toHaveCount(0)
})

test('a long job is one deposit with a milestone per email', async ({ page }) => {
  await offline(page)
  await page.goto('/#/new/milestones')
  await answer(page, WALLET, 'dana@studio.example')
  const next = page.locator('#deposit')
  const subjects = page.locator('[name=subject]')
  // The first milestone has a number, and the others follow it.
  await expect(subjects).toHaveCount(3)
  await expect(subjects.first()).toHaveValue(/^Approved: [A-Z2-9]{4}-1$/)
  const reference = (await subjects.first().inputValue()).slice(0, -1)
  for (const i of [1, 2]) await expect(subjects.nth(i)).toHaveValue(`${reference}${i + 1}`)
  await page.locator('#add').click()
  await expect(subjects.nth(3)).toHaveValue(`${reference}4`)
  await expect(page.locator('[name=amount]').nth(3)).toBeFocused()
  await page.locator('.remove').nth(1).click()
  await expect(subjects).toHaveCount(3)
  await expect(page.locator('#milestones .place')).toHaveText(['1', '2', '3'])

  for (const [i, amount] of ['50', '100.25', '0.75'].entries()) await page.locator('[name=amount]').nth(i).fill(amount)
  await expect(page.locator('#total')).toHaveText('151 USDC')
  await page.locator('#edit-subjects').click()
  await subjects.nth(2).fill(` ${reference.replace(' ', '  ')}1 `) // mail servers join the spaces
  await next.click()
  await expect(page.locator('#milestones .error').nth(2)).toContainText('its own subject')
  await subjects.nth(2).fill(`${reference}5`)
  await expect(page.locator('.agreement:visible')).toContainText('151 USDC in all')
  await expect(next).toHaveText('Deposit 151 USDC')

  while (await page.locator('#add').isEnabled()) await page.locator('#add').click()
  await expect(subjects).toHaveCount(20)
})

test('people can go by an email or a Stellar name, and never by a doubtful one', async ({ page }) => {
  await offline(page)
  const cors = { 'access-control-allow-origin': '*' }
  const answers: { [name: string]: object } = {
    'ana*names.example': { stellar_address: 'ana*names.example', account_id: WALLET },
    'exchange*names.example': { account_id: WALLET, memo_type: 'id', memo: '7' },
    'broken*names.example': { account_id: 'GABC' },
  }
  await page.route('https://names.example/.well-known/stellar.toml', route =>
    route.fulfill({ headers: cors, body: 'VERSION="2.0"\nFEDERATION_SERVER="https://names.example/federation"\n' }),
  )
  await page.route('https://names.example/federation?*', route => {
    const answer = answers[new URL(route.request().url()).searchParams.get('q')!]
    return route.fulfill({ status: answer ? 200 : 404, headers: cors, json: answer ?? { detail: 'not found' } })
  })
  await page.route('https://silent.example/**', route => route.abort())
  // This mail service publishes no key where the app knows to look.
  await page.route(/dns\.google|cloudflare-dns/, route =>
    route.fulfill({
      json: /type=MX.*unknown-mail/.test(route.request().url())
        ? { Answer: [{ type: 15, data: '10 mx.unknown-mail.com.' }] }
        : { Status: 3 },
    }),
  )

  await page.goto('/#/new')
  const receiver = page.locator('#receiver')
  await receiver.fill('ana*names.example')
  await expect(page.locator('#receiver-note')).toHaveText(
    `names.example says that this name is ${WALLET.slice(0, 5)}…\u2060${WALLET.slice(-5)}.`,
  )
  await expect(page.locator('#summary')).toContainText(WALLET.slice(-5))
  await accessible(page)
  for (const [name, reason] of [
    ['exchange*names.example', 'needs a memo'],
    ['broken*names.example', 'does not know this name'],
    ['bob*names.example', 'does not know this name'],
    ['ana*silent.example', 'silent.example did not answer'],
    ['ana@unknown-mail.com', 'Could not find the key that signs the emails of unknown-mail.com'],
    ['ana', 'Write an email address'],
    // Nobody can have these, so the money would wait for an email that cannot exist.
    ...[
      'ana@studio',
      'ana@@studio.example',
      'ana@home@studio.example',
      'ana..ruiz@studio.example',
      '.ana@studio.example',
      'ana,@studio.example',
      'ana@-studio.example',
    ].map(address => [address, 'Write an email address']),
  ]) {
    await receiver.fill(name)
    await expect(page.locator('#receiver-error'), name).toContainText(reason)
    await expect(page.locator('#receiver-note')).toBeEmpty()
    await expect(page.locator('#summary')).not.toContainText(WALLET.slice(-5))
  }
  // The approver has no wallet: only an email address will do.
  await receiver.fill('ana*names.example')
  await receiver.press('Enter')
  for (const [name, reason] of [
    ['dana@nobody-there.com', 'nobody-there.com does not publish any mail server'],
    ['dana@unknown-mail.com', 'Choose an email that you have from this person'],
    [WALLET, 'Write an email address'],
  ]) {
    await page.locator('#approver').fill(name)
    await expect(page.locator('#approver-error'), name).toContainText(reason)
    // Only then the app asks for a past email.
    await expect(page.locator('#sample')).toBeVisible({ visible: name.includes('@') })
  }
})

test('an address is enough when its mail service publishes a known key', async ({ page }) => {
  await offline(page)
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const published = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const asked: string[] = []
  await page.route(/dns\.google|cloudflare-dns/, route => {
    const name = new URL(route.request().url()).searchParams.get('name')!
    asked.push(name)
    return route.fulfill({
      json: name === '20251104._domainkey.gmail.com' ? { Answer: [{ type: 16, data: `"v=DKIM1; k=rsa; p=${published}"` }] } : { Status: 3 },
    })
  })
  await page.goto('/#/new')
  await page.locator('#receiver').fill('ana@gmail.com')
  await expect(page.locator('#receiver-note')).toContainText('They choose their wallet later')
  await page.locator('#receiver').press('Enter')
  await page.locator('#approver').fill('Dana.Reyes@Gmail.com')
  await expect(page.locator('#approver-note')).toHaveText('Signature key of gmail.com found')
  await expect(page.locator('#summary')).toContainText('dana.reyes@gmail.com')
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.filter(name => /dana|ana\b|@/i.test(name))).toEqual([]) // only the domain is asked
})

test('an approval opens already written in the mail service of the approver', () => {
  const draft = {
    to: 'ana+pay@studio.example',
    cc: 'bob@studio.example',
    subject: 'Approved: 50% & more',
    body: 'One\n\nhttps://x.example/#/a',
  }
  const at = (touch: boolean, from?: string) => {
    Object.assign(globalThis, { matchMedia: () => ({ matches: touch }) })
    return new URL(composeLink(draft, from))
  }
  const gmail = at(false, 'dana@gmail.com')
  expect([gmail.host, ...['authuser', 'to', 'cc', 'su', 'body'].map(name => gmail.searchParams.get(name))]).toEqual([
    'mail.google.com',
    'dana@gmail.com',
    draft.to,
    draft.cc,
    draft.subject,
    draft.body,
  ])
  const outlook = at(false, 'dana@hotmail.com')
  expect([outlook.host, ...['to', 'cc', 'subject', 'body'].map(name => outlook.searchParams.get(name))]).toEqual([
    'outlook.live.com',
    draft.to,
    draft.cc,
    draft.subject,
    draft.body,
  ])
  // Phones and other services use the mail app of the device.
  for (const link of [at(true, 'dana@gmail.com'), at(false, 'dana@studio.example'), at(false)]) {
    expect(link.searchParams.get('cc')).toBe(draft.cc)
    expect(link.href.replace(/&body.*/, '')).toBe('mailto:ana%2Bpay@studio.example?subject=Approved%3A%2050%25%20%26%20more')
  }
})

test('a browser without passkeys offers other ways', async ({ page }) => {
  await offline(page)
  await page.addInitScript(() => {
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential
  })
  await page.goto('/#/wallet')
  await accessible(page)
  await expect(page.locator('#send')).toBeHidden()
  await page.locator('#create-wallet').click()
  await expect(page.locator('#wallet-status')).toContainText('cannot use fingerprints')
  await page.goto('/#/new')
  await answer(page, WALLET, 'dana@studio.example')
  await expect(page.locator('#deposit')).toHaveText('Pay with Varial')
})

test('a wallet says when Stellar does not tell its balance', async ({ page }) => {
  await offline(page)
  let asked = 0
  page.on('request', request => {
    asked += Number(request.url().includes('soroban-testnet'))
  })
  await page.addInitScript(wallet => localStorage.setItem('postpaid:passkey-wallet', wallet), deployment.contract)
  await page.goto('/#/wallet')
  await expect(page.locator('#balance-USDC')).toHaveText('— USDC', { timeout: 20_000 })
  await expect(page.locator('#wallet-status')).toHaveText('No answer from Stellar. Check your connection and reload the page.')
  expect(asked).toBeGreaterThan(3) // it asked again before it gave up
  await expect(page.locator('#send')).toBeVisible()
  await accessible(page)
})

test('another currency asks for the balance of the payer again', async ({ page }) => {
  await offline(page)
  await page.addInitScript(wallet => localStorage.setItem('postpaid:passkey-wallet', wallet), deployment.contract)
  await page.goto('/#/new')
  await answer(page, 'ana@gmail.com', 'dana@gmail.com')
  await expect(page.locator('#wallets-status')).toContainText('From your wallet')
  await page.waitForTimeout(500)
  const asked = page.waitForRequest(/soroban-testnet/, { timeout: 5_000 })
  await page.locator('#currency').selectOption('XLM')
  await asked
})

test('a fingerprint window that never opened can be asked for again', async ({ page }) => {
  await offline(page)
  // As an extension that takes the request and shows nothing.
  await page.addInitScript(() => {
    CredentialsContainer.prototype.get = () => Promise.reject(new DOMException('No', 'NotAllowedError'))
    // It cannot be changed, and it does not say so.
    Object.defineProperty(navigator.credentials, 'get', { get: () => () => new Promise(() => {}), set: () => {} })
  })
  await page.goto('/#/wallet')
  await page.locator('#find-wallet').click()
  const help = page.locator('#passkey-help')
  await expect(help).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('#wallet-status')).not.toContainText('No wallet was opened')
  await accessible(page)
  await help.getByRole('button', { name: 'Show it again' }).click()
  // The second request goes to the browser itself, and its answer is the one that counts.
  await expect(page.locator('#wallet-status')).toContainText('No wallet was opened')
  await expect(help).toBeHidden()
  await expect(page.locator('#find-wallet')).toBeEnabled()
})

test('every style that names an element finds it in the page, and no two have the same name', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const html = wholePage(read('../index.html'))
  const css = [...read('../src/style.css').matchAll(/@import '(.+?)'/g)].map(([, file]) => read(`../src/${file}`)).join('')
  const named = new Set(
    [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].flatMap(rule =>
      [...rule[1].matchAll(/#([a-z][\w-]*)/g)].map(id => id[1]),
    ),
  )
  expect(named.size).toBeGreaterThan(10)
  expect([...named].filter(id => !html.includes(`id="${id}"`))).toEqual([])
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id)
  expect(ids.filter((id, place) => ids.indexOf(id) !== place)).toEqual([])
})

test('a link carries its private details whole or not at all', () => {
  const details = {
    name: 'Web de la panadería',
    code: newCode(),
    subjects: ['Approved: 1', '=?utf-8?q?dise=C3=B1o?='],
    approver: { email: 'dana@studio.example', keys: ['a._domainkey.b.example'] },
    receiver: { email: 'ana@gmail.com', keys: [] },
  }
  const packed = pack(details)
  expect(packed).toMatch(/^[\w-]+$/)
  expect(unpack(packed)).toEqual(details)
  for (const damaged of [packed.slice(0, -9), 'hello', '', btoa('{"a":1}'), btoa('["a","zz",["b"],["c"]]'), btoa('["a","1",[],["c"]]')])
    expect(unpack(damaged)).toBeUndefined()

  // The subjects of Trustless Work are public, so its links show in another way that they are true.
  const escrow = deployment.trustless_work.escrow
  const work = { name: 'Website', code: 5n, subjects: subjectsOf(escrow, 2), approver: details.approver, key: 9n }
  expect(unpack(pack(work))).toEqual(work)
  const record = (id: string, signer: bigint) =>
    ({
      escrow: {
        payer: '',
        token: '',
        approver: [signer],
        receiver: { tag: 'Wallet', values: [''] },
        milestones: work.subjects.map(() => ({ amount: 1n, subject: 0n, email_by: 0n, refund_from: 0n })),
      },
      created_at: 0n,
      named_at: 0n,
      outcomes: [],
      work: { id, title: '', named: true, balance: 0n, fee: 0, milestones: [] },
    }) satisfies Record
  const signer = signerOf('dana@studio.example', 9n, 5n)
  expect(fits(work, record(escrow, signer))).toBe(true)
  expect(fits(work, record(deployment.contract, signer))).toBe(false)
  expect(fits(work, record(escrow, signer + 1n))).toBe(false)
  expect(fits({ ...work, approver: { ...work.approver, email: 'bob@studio.example' } }, record(escrow, signer))).toBe(false)
  expect(fits({ ...work, key: undefined }, record(escrow, signer))).toBe(false)

  // The same person or subject cannot be recognized in another escrow.
  expect(signerOf('Dana@Studio.example', 7n, 1n)).toBe(signerOf('dana@studio.example', 7n, 1n))
  expect(signerOf('dana@studio.example', 7n, 1n)).not.toBe(signerOf('dana@studio.example', 7n, 2n))
  expect(subjectHash('Approved', 1n)).not.toBe(subjectHash('Approved', 2n))
  // They are what the circuit computed for the example emails.
  const { code, subject, subjectHash: proved } = samples.concert.claim
  expect(subjectHash(subject, BigInt(code)).toString()).toBe(proved)
})

test('Node can load the code that reads the keys, as the script that checks the companies does', () => {
  test.skip(!process.features.typescript, 'This version of Node does not read TypeScript')
  const load = "const { keysOf } = await import('./src/mail.ts'); console.log(typeof keysOf)"
  const answer = execFileSync(process.execPath, ['--input-type=module', '-e', load], { cwd: new URL('..', import.meta.url) })
  expect(answer.toString().trim()).toBe('function')
})

test('the home says if the email of someone is enough to approve, and if not why', async ({ page }) => {
  const [good, short] = [2048, 1024].map(modulusLength =>
    generateKeyPairSync('rsa', { modulusLength }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  )
  const keys: { [name: string]: string } = {
    'google._domainkey.agency.com': good,
    'google._domainkey.old-company.com': short,
    'google._domainkey.two-services.com': short,
    'selector1._domainkey.two-services.com': good,
  }
  const asked: string[] = []
  await page.route(/dns\.google|cloudflare-dns/, route => {
    const query = new URL(route.request().url()).searchParams
    const name = query.get('name')!
    asked.push(name)
    const mail = query.get('type') === 'MX' && name !== 'nobody-there.com'
    const server = name === 'no-email.com' ? '0 .' : '10 mx.mail.example.'
    return route.fulfill({
      json: {
        Answer: mail ? [{ type: 15, data: server }] : keys[name] ? [{ type: 16, data: `"v=DKIM1; p=${keys[name]}"` }] : [],
      },
    })
  })
  await page.goto('/')
  const [field, note] = [page.getByLabel('Does the email of your approver work?'), page.locator('#check-note')]
  for (const [email, answer] of [
    ['dana', 'Write an email address.'],
    ['Dana@agency.com', 'This address is enough: agency.com publishes a key that Postpaid can check.'],
    ['dana@old-company.com', 'old-company.com has an old key of 1024 bits, which does not work. Use another address of this person.'],
    ['dana@nobody-there.com', 'nobody-there.com does not publish any mail server. Check how it is written.'],
    ['dana@no-email.com', 'no-email.com does not publish any mail server. Check how it is written.'],
    [
      'dana@two-services.com',
      'The address of someone at two-services.com is not enough. To deposit, you also need an email that this person sent you.',
    ],
    [
      'dana@own-server.com',
      'The address of someone at own-server.com is not enough. To deposit, you also need an email that this person sent you.',
    ],
  ]) {
    await field.fill(email)
    await expect(note).toBeEmpty()
    await field.press('Enter')
    await expect(note).toHaveText(answer)
  }
  expect(asked.filter(name => /dana/i.test(name))).toEqual([])
  expect((await new AxeBuilder({ page }).include('#check-form').analyze()).violations).toEqual([])
})

test('the keys of a company are the ones of the mailbox of its people, not of the programs that write for it', async () => {
  const [good, small] = [2048, 1024].map(modulusLength =>
    generateKeyPairSync('rsa', { modulusLength }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  )
  const { fetch } = globalThis
  const found = async (records: { [selector: string]: string }) => {
    globalThis.fetch = async url => {
      const key = records[new URL(String(url)).searchParams.get('name')!.split('._domainkey.')[0]]
      return Response.json({ Answer: key ? [{ type: 16, data: `"v=DKIM1; p=${key}"` }] : [] })
    }
    return (await keysOf('dana@company.test')).map(({ name }) => name.split('.')[0])
  }
  try {
    expect(await found({ google: good, k2: good, s1: good })).toEqual(['google'])
    expect(await found({ selector1: small, selector2: good, default: good })).toEqual(['selector2'])
    expect(await found({ default: good })).toEqual(['default'])
    // Then only an email of that person can tell which one signs.
    expect(await found({ google: small, k2: good, k3: good })).toEqual([])
    expect(await found({ google: small, selector1: good })).toEqual([])
    expect(await found({ s1: good, mail: good })).toEqual([])
  } finally {
    globalThis.fetch = fetch
  }
})

test('the language changes in place and stays', async ({ page }) => {
  await page.goto('/#/new')
  await page.locator('#receiver').fill(WALLET)
  await page.locator('#receiver').press('Enter')
  await page.locator('#approver').fill('dana@studio.example')
  await expect(page.locator('#approver-note')).toHaveText('Simulated sender')
  const subject = await page.locator('[name=subject]').inputValue()
  await page.locator('#language').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.locator('#title')).toHaveText('Depositar en garantía')
  await expect(page.locator('[name=subject]')).toHaveValue(subject) // what the payer has seen stays
  await expect(page.locator('#approver-note')).toHaveText('Remitente simulado')
  await page.locator('#deposit').click()
  await page.locator('[name=amount]').fill('1.000') // a thousand here, one in English
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error')).toContainText('sin separar los miles, como 1000 o 12,5')
  await page.locator('[name=amount]').fill('1,234') // a thousand in English
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error')).toHaveText('Puede ser 1234 o 1,2340. Escríbelo de una de esas dos formas.')
  await page.locator('[name=amount]').fill('12,5')
  const agreement = page.locator('.agreement:visible')
  await expect(agreement).toContainText('Si no, puedes')
  await page.locator('[name=due]').fill('2020-01-01')
  await page.locator('[name=amount]').focus()
  await expect(page.locator('#milestones .error')).toHaveText('Elige una fecha futura.')
  await expect(agreement).not.toContainText('2020')
  await page.locator('[name=due]').fill('2099-12-31') // nobody could take the money back before
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error')).toHaveText(
    'Elige una fecha dentro de un año. Antes de ella, nadie puede recuperar el dinero.',
  )
  await page.locator('[name=amount]').fill('1000,5')
  await expect(page.locator('#summary')).toContainText('1000,5 USDC van a')
  await page.getByRole('button', { name: 'Cambiar quién aprueba' }).click()
  await page.locator('#sample-file').setInputFiles(eml(samples.flight.raw.replace('WR123', 'WR124')))
  await expect(page.locator('#approver-error')).toHaveText(
    'La firma de regional-air.example no coincide. El correo se cambió después de enviarse.',
  )
  await accessible(page)
  await page.reload()
  await expect(page.locator('#title')).toHaveText('Depositar en garantía')
  await page.goto('/#/')
  await expect(page.locator('#home h1')).toHaveText('Haz seguimiento y paga por correo')
  await page.locator('#language').click()
  await expect(page.locator('#home h1')).toHaveText('Follow up and pay by email')
})

test('every text has a translation with the same values', async ({ page }) => {
  // The compiler checks the texts written in code. These come from elsewhere.
  const used = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const html = await page.evaluate(
    source => {
      const root = new DOMParser().parseFromString(source, 'text/html')
      const roots: (Document | DocumentFragment)[] = [root, ...[...root.querySelectorAll('template')].map(template => template.content)]
      return roots.flatMap(part =>
        [...part.querySelectorAll('*')].flatMap(element =>
          element.closest('[translate=no], title, script, noscript, svg')
            ? []
            : [
                ...[...element.childNodes].filter(node => node.nodeType === 3).map(node => node.nodeValue!),
                element.getAttribute('aria-label') ?? '',
                element.getAttribute('placeholder') ?? '',
              ],
        ),
      )
    },
    wholePage(used('../index.html')),
  )
  const same = /^[\d.,:…\s_]*$|^\d+ USDC$|^USDC$|^XLM$|^[GC]…$|\.example$|^(Gmail|Apple Mail):$|^Stellar Testnet$/
  const errors = [...(used('../../circuits/lib/email.ts') + used('../src/mail.ts')).matchAll(/(?:Error|NoAnswer)\((['`])(.+?)\1\)/g)].map(
    match => match[2].replace('${MAX_SUBJECT}', '{max}').replace(/\$\{(\w+\.)?\w+\}/, '{domain}'),
  )
  expect(errors.length).toBeGreaterThan(10)
  const texts = [...html.map(text => text.trim().replace(/\s+/g, ' ')), ...errors]
  expect(texts.filter(text => !same.test(text) && !Object.hasOwn(es, text))).toEqual([])
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [english, spanish] of Object.entries(es)) expect(names(spanish), english).toEqual(names(english))
  // Each person has one name: quien paga, quien aprueba, quien recibe.
  expect(Object.values(es).filter(text => /benefici|cobr|aprobador|pagador/i.test(text))).toEqual([])
})

test('an email is checked on the device, and a changed one is refused with the reason', async ({ page }) => {
  await page.goto('/#/new')
  await expect(page.locator('#deposit-form')).toBeVisible()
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
    await expect(page.locator('#approver-error')).toContainText(reason)
    await expect(page.locator('#by-sample')).toBeHidden()
  }
  await page.locator('#sample-file').setInputFiles(eml(samples.flight.raw))
  await expect(page.locator('#sample-sender')).toHaveText(samples.flight.email)
  await expect(page.locator('[name=subject]')).toHaveValue(samples.flight.subject)
  await expect(page.locator('#approver-error')).toBeEmpty()
  expect(requests.filter(url => !url.endsWith('.woff2'))).toEqual([]) // the page only loads its own letters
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
  await expect(page.locator('#deposit-form')).toBeVisible()
  for (const tags of [
    'd=big-company.com._domainkey.attacker.net; s=s1',
    'd=big-company.com._DOMAINKEY.attacker.net; s=s1',
    'd=attacker.net; s=s1._domainkey.big-company.com',
  ]) {
    await page.locator('#sample-file').setInputFiles(forged(tags))
    await expect(page.locator('#approver-error'), tags).toContainText('Do not trust it')
    await expect(page.locator('#by-sample')).toBeHidden()
  }
  // The same key under its real domain is accepted, with a warning.
  await page.locator('#sample-file').setInputFiles(forged('d=attacker.net; s=s1'))
  await expect(page.locator('#sample-signer')).toContainText('Signed by attacker.net, a different domain')
  await expect(page.locator('#sample-signer')).toHaveAttribute('data-state', 'warning')
})

test('a payer hears before the deposit that a wallet does not accept USDC', async ({ page }) => {
  // Stellar only has the account, without a line for that asset.
  const accountId = Keypair.fromPublicKey(WALLET).xdrAccountId()
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })).toXDR('base64')
  const entry = xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId,
      balance: 1n,
      seqNum: 1n,
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: new Uint8Array(4),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
    }),
  ).toXDR('base64')
  await page.route(/soroban-testnet/, route => {
    const { id, method } = route.request().postDataJSON()
    return method === 'getLedgerEntries'
      ? route.fulfill({
          json: { jsonrpc: '2.0', id, result: { latestLedger: 1, entries: [{ key, xdr: entry, lastModifiedLedgerSeq: 1 }] } },
        })
      : route.abort()
  })
  await page.goto('/#/new')
  await page.locator('#receiver').fill(WALLET)
  await expect(page.locator('#receiver-note')).toContainText('does not accept USDC yet')
  await answer(page, WALLET, 'dana@studio.example')
  await page.locator('[name=amount]').fill('1')
  await expect(page.locator('#review-note')).toContainText('does not accept USDC yet')
  await accessible(page)
  // XLM needs nothing.
  await page.locator('#currency').selectOption('XLM')
  await expect(page.locator('.agreement:visible')).toContainText('1 XLM go to')
  await expect(page.locator('#review-note')).toBeEmpty()
})

test('someone who uses Trustless Work learns what their escrow needs', async ({ page }) => {
  await offline(page)
  await page.goto('/')
  await page.locator('.terms a[href="#/trustless"]').click()
  await expect(page.locator('#work-steps [aria-current=step] > h2')).toHaveText('Name Postpaid in your escrow')
  await expect(page.locator('#postpaid-address')).toHaveText(deployment.trustless_work.approver)
  await accessible(page)
  await page.locator('#work-id').fill('hello')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.locator('#work-error')).toContainText('It starts with C')
  await page.locator('#work-id').fill(deployment.trustless_work.escrow)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.locator('#title')).toHaveText('No answer from Stellar')
})

test('a broken link says what to do', async ({ page }) => {
  await page.goto('/#/receive')
  await accessible(page)
  await page.locator('#link').fill('hello')
  await page.getByRole('button', { name: 'Open' }).click()
  await expect(page.locator('#link-error')).toContainText('not the whole link')
  await page.route('https://soroban-testnet.stellar.org/**', route => route.abort())
  await page.locator('#link').fill(`https://example.com/#/escrow/${deployment.escrows.flight.id}/abc`)
  await page.getByRole('button', { name: 'Open' }).click()
  await expect(page.locator('#title')).toHaveText('No answer from Stellar')
  await expect(page.locator('#nothing')).toBeVisible()
  // A link that lost its end: the connection has nothing to do with it.
  for (const view of ['escrow', 'deposit', 'approve']) {
    await page.goto(`/#/${view}/${deployment.escrows.flight.id.slice(0, 32)}`)
    await expect(page.locator('#title')).toHaveText('Escrow not found')
    await expect(page.locator('#intro')).toContainText('Check that the link is complete')
  }
  await page.goto('/#/receive')
  await expect(page.locator('#nothing')).toBeHidden()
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
  for (const view of ['', 'new', 'demo', 'receive', 'wallet', 'trustless', 'example/concert']) {
    await page.goto(`/#/${view}`)
    await expect(page.locator(view ? '.sheet:visible' : '#home:visible')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBe(320)
  }
})
