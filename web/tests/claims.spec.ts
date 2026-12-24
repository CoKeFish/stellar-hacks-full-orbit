import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { samples } from '../samples'
import { es } from '../src/es'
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

/** Checks that would leave the page. Stellar stays silent unless a test answers for it. */
const offline = (page: Page) => page.route('https://soroban-testnet.stellar.org/**', route => route.abort())

const eml = (raw: string) => ({ name: 'mail.eml', mimeType: 'message/rfc822', buffer: Buffer.from(raw) })

test('the landing explains a general product and calls its examples examples', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#home h1')).toHaveText('Approve payments by email')
  await expect(page.locator('.hero').getByRole('link', { name: 'Promise a payment' })).toBeInViewport({ ratio: 1 })
  for (const section of await page.locator('#home > section').all()) {
    const text = await section.innerText()
    if (/flight|airline|concert/i.test(text)) expect(text).toContain('These are examples')
  }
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
  bad._embedded.records[0].parameters[6].value = samples.concert.parameters[6]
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
  await offline(page)
  await page.goto('/#/new')
  await accessible(page)
  await page.locator('#deposit').click()
  await expect(page.locator('#email-error')).toContainText('Choose an email')
  await expect(page.locator('#holder-error')).toHaveText('Write who gets paid.')
  await expect(page.locator('#sample')).toBeFocused()
  await accessible(page)

  await page.locator('#simulate-sender').click()
  await expect(page.locator('#new-signer')).toHaveText('Simulated sender')
  const [subject, amount, due] = ['subject', 'amount', 'due'].map(name => page.locator(`[name=${name}]`))
  await subject.fill('Approved: diseño 1')
  await page.locator('#holder').fill('GABC')
  await amount.fill('0')
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error')).toContainText('without accents')
  await expect(page.locator('#milestones .error')).toContainText('above zero')
  await expect(page.locator('#holder')).toBeFocused()
  await expect(page.locator('#holder-error')).toContainText('Write an email address, a Stellar address or a name')

  await subject.fill('Approved')
  await expect(page.locator('#subject-hint')).toContainText('Better with a reference')
  await subject.fill('Approved: invoice 1')
  await expect(page.locator('#subject-hint')).toBeEmpty()
  await page.locator('#holder').fill(HOLDER)
  await amount.fill('12.5')
  await due.fill('2099-01-31')
  await expect(page.locator('#summary')).toHaveText(
    `If dana@studio.example sends “Approved: invoice 1” by the end of January 31, 2099, 12.5 XLM go to ${HOLDER.slice(0, 5)}…\u2060${HOLDER.slice(-5)}. If not, you can take them back from February 7, 2099.`)
  await page.getByRole('button', { name: 'Deposit 12.5 XLM' }).click()
  await expect(page.locator('#wallets')).toBeVisible()
  await expect(page.locator('.error:not(:empty)')).toHaveCount(0)
  await accessible(page)
})

test('a long job is one deposit with a milestone per email', async ({ page }) => {
  await offline(page)
  await page.goto('/#/new/stages')
  await page.locator('#simulate-sender').click()
  const subjects = page.locator('[name=subject]')
  // One email names the first milestone, and the others follow its number.
  await expect(subjects).toHaveCount(3)
  for (const [i, subject] of ['Approved: BK41-1', 'Approved: BK41-2', 'Approved: BK41-3'].entries()) await expect(subjects.nth(i)).toHaveValue(subject)
  await page.locator('#add').click()
  await expect(subjects.nth(3)).toHaveValue('Approved: BK41-4')
  await expect(subjects.nth(3)).toBeFocused()
  await page.locator('.remove').nth(1).click()
  await expect(subjects).toHaveCount(3)
  await expect(page.locator('#milestones .place')).toHaveText(['1', '2', '3'])

  await page.locator('#holder').fill(HOLDER)
  for (const [i, amount] of ['50', '100.25', '0.75'].entries()) await page.locator('[name=amount]').nth(i).fill(amount)
  await expect(page.locator('#total')).toHaveText('151 XLM')
  await subjects.nth(2).fill('Approved:  BK41-1 ') // mail servers join the spaces
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error').nth(2)).toContainText('its own subject')
  await expect(page.locator('#wallets')).toBeHidden()
  await subjects.nth(2).fill('Approved: BK41-5')
  await page.locator('#deposit').click()
  await expect(page.locator('#wallets-title')).toHaveText('Deposit 151 XLM')
  await page.keyboard.press('Escape')

  while (await page.locator('#add').isEnabled()) await page.locator('#add').click()
  await expect(subjects).toHaveCount(20)
})

test('the receiver can go by a Stellar name, and never by a doubtful one', async ({ page }) => {
  await offline(page)
  const cors = { 'access-control-allow-origin': '*' }
  const answers: { [name: string]: object } = {
    'ana*names.example': { stellar_address: 'ana*names.example', account_id: HOLDER },
    'exchange*names.example': { account_id: HOLDER, memo_type: 'id', memo: '7' },
    'broken*names.example': { account_id: 'GABC' },
  }
  await page.route('https://names.example/.well-known/stellar.toml', route =>
    route.fulfill({ headers: cors, body: 'VERSION="2.0"\nFEDERATION_SERVER="https://names.example/federation"\n' }))
  await page.route('https://names.example/federation?*', route => {
    const answer = answers[new URL(route.request().url()).searchParams.get('q')!]
    return route.fulfill({ status: answer ? 200 : 404, headers: cors, json: answer ?? { detail: 'not found' } })
  })
  await page.route('https://silent.example/**', route => route.abort())
  // This mail service publishes no key where the app knows to look.
  await page.route(/dns\.google|cloudflare-dns/, route => route.fulfill({ json: { Status: 3 } }))

  await page.goto('/#/new')
  const holder = page.locator('#holder')
  await holder.fill('ana*names.example')
  await expect(page.locator('#holder-note')).toHaveText(`names.example says that this name is ${HOLDER.slice(0, 5)}…\u2060${HOLDER.slice(-5)}.`)
  await expect(page.locator('#summary')).toContainText(HOLDER.slice(-5))
  await accessible(page)
  for (const [name, reason] of [
    ['exchange*names.example', 'needs a memo'], ['broken*names.example', 'does not know this name'], ['bob*names.example', 'does not know this name'],
    ['ana*silent.example', 'silent.example did not answer'], ['ana@unknown-mail.com', 'Could not find the key that signs the emails of unknown-mail.com'],
    ['ana', 'Write an email address'],
  ]) {
    await holder.fill(name)
    await expect(page.locator('#holder-error'), name).toContainText(reason)
    await expect(page.locator('#holder-note')).toBeEmpty()
    await expect(page.locator('#summary')).not.toContainText(HOLDER.slice(-5))
  }
})

test('the email that chooses a wallet says so in its subject', async ({ page }) => {
  await offline(page)
  await page.goto('/#/receive')
  await expect(page.locator('#link-subject')).toHaveText('Send my Postpaid money to ____')
  await expect(page.locator('#copy-subject')).toBeDisabled()
  await expect(page.locator('#write')).toBeHidden()
  await page.locator('#wallet').fill(HOLDER)
  await expect(page.locator('#link-subject')).toHaveText(`Send my Postpaid money to ${HOLDER}`)
  await expect(page.locator('#write')).toHaveAttribute('href', `mailto:?subject=Send%20my%20Postpaid%20money%20to%20${HOLDER}`)
  await accessible(page)
  await page.locator('#choice-file').setInputFiles(eml(samples.flight.raw))
  await expect(page.locator('#receive-result')).toContainText('It has to be exactly the one in step 2')
  await expect(page.locator('#choose')).toBeVisible()
  await expect(page.locator('#language')).toBeEnabled()
})

test('the language changes in place and stays', async ({ page }) => {
  await page.goto('/#/new')
  await page.locator('#simulate-sender').click()
  await page.locator('[name=amount]').fill('12.5')
  await page.locator('#language').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.locator('#title')).toHaveText('Prometer un pago')
  await expect(page.locator('[name=subject]')).toHaveValue('Approved: BK41-1') // what the payer wrote is theirs
  await expect(page.locator('#new-signer')).toHaveText('Remitente simulado')
  await page.locator('[name=amount]').fill('1.000') // a thousand here, one in English
  await page.locator('#deposit').click()
  await expect(page.locator('#milestones .error')).toContainText('mayor que cero, como 12,5')
  await page.locator('[name=amount]').fill('1000,5')
  await expect(page.locator('#deposit')).toHaveText('Depositar 1000,5 XLM')
  await page.locator('#other-email').click()
  await page.locator('#sample-file').setInputFiles(eml(samples.flight.raw.replace('WR123', 'WR124')))
  await expect(page.locator('#email-error')).toHaveText('La firma de regional-air.example no coincide. El correo se cambió después de enviarse.')
  await accessible(page)
  await page.reload()
  await expect(page.locator('#title')).toHaveText('Prometer un pago')
  await page.goto('/#/')
  await expect(page.locator('#home h1')).toHaveText('Aprueba pagos por correo')
  await page.locator('#language').click()
  await expect(page.locator('#home h1')).toHaveText('Approve payments by email')
})

test('every text has a translation with the same values', async ({ page }) => {
  // The compiler checks the texts written in code. These come from elsewhere.
  const used = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const html = await page.evaluate(source => {
    const root = new DOMParser().parseFromString(source, 'text/html')
    const roots: (Document | DocumentFragment)[] = [root, ...[...root.querySelectorAll('template')].map(template => template.content)]
    return roots.flatMap(part => [...part.querySelectorAll('*')].flatMap(element =>
      element.closest('[translate=no], title, script, noscript, svg') ? [] : [
        ...[...element.childNodes].filter(node => node.nodeType === 3).map(node => node.nodeValue!),
        element.getAttribute('aria-label') ?? '', element.getAttribute('placeholder') ?? '',
      ]))
  }, used('../index.html'))
  const same = /^[\d.,:…\s_]*$|^\d+ XLM$|^XLM$|^G…$|\.example$|^(Gmail|Apple Mail):$|^Stellar Testnet$/
  const errors = [...(used('../../circuits/lib/email.ts') + used('../src/mail.ts')).matchAll(/Error\((['`])(.+?)\1\)/g)]
    .map(match => match[2].replace('${MAX_SUBJECT}', '{max}').replace(/\$\{(\w+\.)?\w+\}/, '{domain}'))
  expect(errors.length).toBeGreaterThan(10)
  const texts = [...html.map(text => text.trim().replace(/\s+/g, ' ')), ...errors]
  expect(texts.filter(text => !same.test(text) && !Object.hasOwn(es, text))).toEqual([])
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [english, spanish] of Object.entries(es)) expect(names(spanish), english).toEqual(names(english))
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
  await expect(page.locator('[name=subject]')).toHaveValue(samples.flight.subject)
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
  await expect(page.locator('#title')).toHaveText('No answer from Stellar')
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
  for (const view of ['', 'new/stages', 'receive', 'example/concert']) {
    await page.goto(`/#/${view}`)
    await expect(page.locator(view ? '.sheet:visible' : '#home:visible')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBe(320)
  }
})
