import { expect, test } from '@playwright/test'
import { readEmail, signEmail } from '../../circuits/lib/email.ts'
import { fingerprintOf, MOST, openDelivery, readContent, sealDelivery, shortOf, subjectWith, tokenIn, unseal, type Content, type Delivery } from '../src/delivery'
import { signerOf } from '../src/details'
import { detailsOf, idOf, packGroup, type Group } from '../src/group'
import { keyHash, MAX_SUBJECT } from '../src/mail'
import { factsOf } from '../src/news'
import { accessible, DAY, fitsIn, group, own, rows, world, written } from './world'

// What a receiver delivers: anyone with the link can check who signed it and
// what it was, without trusting the mailbox that keeps it.

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const newSender = async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])
  return { key: privateKey, record: `p=${Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')}` }
}
const LOGO: Content = { milestone: 0, note: 'The logo is ready,\nin two colors.', link: 'https://studio.example/logo', files: [{ name: 'logo.svg', size: 2100, hash: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' }] }

async function deliver(all: Group, index: number, content: Content, sender: Awaited<ReturnType<typeof newSender>>, from = all.people[index].email) {
  const [{ id }, details] = [all.people[index], detailsOf(all, index)]
  const eml = await signEmail({
    from: `Someone <${from}>`, to: 'pay@mail.example', subject: subjectWith('Delivered', details.name, await fingerprintOf(id, details.code, content)), body: 'Done.',
    keyName: 'test._domainkey.gmail.com', key: sender.key,
  })
  const email = await readEmail(Uint8Array.from(eml, char => char.charCodeAt(0)), async () => [sender.record])
  return { id, details, email, key: keyHash(email.modulus), delivery: await sealDelivery(id, details.code, content, email) }
}

test('a delivery opens only with the link, and says if the receiver signed it', async () => {
  const [all, sender] = [group(), await newSender()]
  const { id, details, email, key, delivery } = await deliver(all, 0, LOGO, sender)
  const signers = [signerOf(all.people[0].email, key, details.code)]
  expect(await openDelivery(id, details, signers, delivery)).toMatchObject({ ...LOGO, genuine: true, at: email.sentAt })
  // Nothing about it is readable without the code of the escrow, not even for whoever keeps it.
  expect(JSON.stringify(delivery)).not.toContain('studio.example')
  expect(await unseal(details.code + 1n, delivery.sealed)).toBeUndefined()

  const isGenuine = async (changed: Partial<Delivery>, about = { id, details, signers }) => (await openDelivery(about.id, about.details, about.signers, { ...delivery, ...changed }))?.genuine
  expect(await isGenuine({ sealed: (await sealDelivery(id, details.code, { ...LOGO, note: 'Another thing' }, email)).sealed })).toBe(false)
  expect(await isGenuine({ sealed: (await sealDelivery(id, details.code, LOGO, { ...email, header: email.header.replace('Delivered', 'delivered') })).sealed })).toBe(false)
  expect(await isGenuine({}, { id, details, signers: [signerOf(all.people[0].email, key + 1n, details.code)] })).toBe(false)
  expect(await isGenuine({}, { id: all.people[1].id, details, signers })).toBe(false)
  // Someone else with the same mail service signs with the same key.
  const other = await deliver(all, 0, LOGO, sender, 'bruno@gmail.com')
  expect(await isGenuine(other.delivery)).toBe(false)
})

test('what is delivered has limits, and its email fits in what a mail service signs', async () => {
  expect(readContent(LOGO)).toEqual(LOGO)
  expect(readContent({ ...LOGO, extra: 'x' })).toEqual(LOGO)
  for (const wrong of [
    null, {}, { ...LOGO, milestone: -1 }, { ...LOGO, milestone: 0.5 }, { ...LOGO, note: 'x'.repeat(MOST.note + 1) }, { ...LOGO, link: 'javascript:alert(1)' }, { ...LOGO, link: 'ftp://studio.example' },
    { ...LOGO, files: [{ name: 'logo.svg', size: 1, hash: 'short' }] }, { ...LOGO, files: Array(MOST.files + 1).fill(LOGO.files[0]) }, { milestone: 0, note: '  ', link: '', files: [] },
  ]) expect(readContent(wrong), JSON.stringify(wrong)).toBeUndefined()

  const fingerprint = await fingerprintOf('1'.repeat(64), 5n, LOGO)
  expect(await fingerprintOf('1'.repeat(64), 6n, LOGO)).not.toBe(fingerprint)
  expect(await fingerprintOf('1'.repeat(64), 5n, { ...LOGO, milestone: 1 })).not.toBe(fingerprint)
  const subject = subjectWith('Entregado', `Señalética para la panadería ${'larga '.repeat(20)}`, fingerprint)
  expect(subject).toMatch(/^[\x20-\x7e]+$/)
  expect(subject.length).toBeLessThanOrEqual(MAX_SUBJECT)
  expect(tokenIn(subject)).toBe(shortOf(fingerprint))
  expect(tokenIn('Approved: BK77-1')).toBeUndefined()
})

test('whoever wants the news hears each thing once', () => {
  const now = 1_000_000_000
  const milestone = (days: number) => ({ amount: 1n, subject: 1n, email_by: BigInt(now + days * DAY), refund_from: BigInt(now + (days + 7) * DAY) })
  const record = (statuses: number[], days: number[]) => ({ created_at: 1n, named_at: 0n, outcomes: statuses.map(status => ({ status, at: 1n })), escrow: { milestones: days.map(milestone) } }) as unknown as Parameters<typeof factsOf>[1]
  const kinds = (...about: Parameters<typeof factsOf>) => factsOf(...about).map(({ kind, milestone }) => `${kind} ${milestone}`)
  const handed = [{ milestone: 0, fingerprint: 'a'.repeat(64), at: 1 }]
  expect(kinds('1'.repeat(64), record([0, 0, 0, 0], [12, 2, -1, -9]), handed, now)).toEqual(['delivered 0', 'soon 1', 'refund 3'])
  // Once it is paid or refunded, what came before is no news.
  expect(kinds('1'.repeat(64), record([1, 2, 0, 0], [12, 2, 12, 12]), handed, now)).toEqual(['paid 0'])
  const keys = factsOf('1'.repeat(64), record([0], [2]), [...handed, { ...handed[0], fingerprint: 'b'.repeat(64) }], now).map(({ key }) => key)
  expect(new Set(keys).size).toBe(3)
})

test('everyone sees what was delivered, who signed it and that a file is the same', async ({ page }) => {
  const [all, sender] = [group(), await newSender()]
  const [bruno, carla] = [await deliver(all, 1, LOGO, sender), await deliver(all, 2, { ...LOGO, note: 'Photos', link: '', files: [] }, sender, 'eva@gmail.com')]
  const heard = written()
  heard.people[1].handed = [{ ...bruno.delivery, transaction: 'd'.repeat(64) }]
  heard.people[2].handed = [carla.delivery]
  await page.route(/horizon-testnet/, route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { successful: true, memo_type: 'hash', memo: Buffer.from(bruno.delivery.fingerprint, 'hex').toString('base64') } }))
  await world(page, all, { heard, key: bruno.key })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}`)

  const row = rows(page).filter({ hasText: 'Bruno Díaz' })
  await expect(row.locator('.status')).toHaveText('Delivered. dana@gmail.com has to approve it.')
  await expect(page.getByRole('radio', { name: 'Delivered 1' })).toBeVisible()
  await expect(row.locator('.said')).toHaveText(LOGO.note)
  await expect(row.getByRole('link', { name: 'studio.example/logo' })).toHaveAttribute('href', LOGO.link)
  await expect(row.locator('.signer')).toHaveText('Signed by bruno@gmail.com')
  await expect(row.getByRole('link', { name: 'See its fingerprint on Stellar' })).toHaveAttribute('href', new RegExp(`${'d'.repeat(64)}$`))
  const check = row.getByLabel('File to check')
  await check.setInputFiles({ name: 'copy.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('hello') })
  await expect(row.locator('.answer-file')).toHaveText('It is the same file: logo.svg')
  await check.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('other') })
  await expect(row.locator('.answer-file')).toHaveText('It is not one of the files that were delivered.')
  await row.locator('summary').click()
  await expect(row.locator('.history')).toContainText('Delivered: The logo is ready')
  // Another person of the same mail service wrote this one.
  await expect(rows(page).filter({ hasText: 'Carla Mena' }).locator('.history')).toContainText('Photos')
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(row.locator('.status')).toHaveText('Delivered. Approve it if it is right.')
  await expect(row.getByRole('link', { name: 'Approve 20 XLM' })).toBeVisible()
  const forged = rows(page).filter({ hasText: 'Carla Mena' })
  await expect(forged.locator('.signer')).toHaveText('Its receiver did not sign this. Do not trust it.')
  await expect(forged.locator('.status')).toHaveText('You approve it when the job is done.')
})

test('the payer asks for the news with an email of their own', async ({ page }) => {
  const all = group()
  const heard = written()
  await world(page, all, { heard })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}`)
  await page.getByText('Get the news by email').click()
  await page.locator('#group-news input').fill('client@gmail.com')
  const ask = page.locator('#group-news .write-news')
  await expect(ask).toHaveAttribute('href', /pay(%40|@)/)
  expect(decodeURIComponent((await ask.getAttribute('href'))!)).toMatch(/News: Bakery opening \([0-9a-f]{32}\)/)
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)
  await ask.evaluate(link => { link.addEventListener('click', event => event.preventDefault(), { once: true }); (link as HTMLElement).click() })
  await expect(page.locator('#group-news .waiting')).toBeVisible()
  heard.news = true
  await expect(page.locator('.news-on')).toHaveText('The news of this follow-up already go out by email.')
  await expect(ask).toBeHidden()
  // Whoever approves has their own emails.
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toContainText('You approve these payments')
  await expect(page.locator('#group-news')).toBeHidden()
})
