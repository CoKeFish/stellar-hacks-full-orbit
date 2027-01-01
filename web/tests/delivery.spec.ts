import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { hasSignedBody, readEmail, signEmail } from '../../circuits/lib/email.ts'
import {
  deliverySubject,
  lock,
  openDelivery,
  openOriginal,
  readContent,
  sealDelivery,
  tokenIn,
  unseal,
  wordsIn,
  type Delivery,
} from '../src/delivery'
import { signerOf } from '../src/details'
import { detailsOf, idOf, packGroup, type Group } from '../src/group'
import { keyHash, MAX_SUBJECT } from '../src/mail'
import { whoSigned } from '../src/match'
import { factsOf } from '../src/news'
import { accessible, DAY, fitsIn, group, own, rows, world, written } from './world'

// What a receiver delivers with a normal email: anyone with the link can check
// who signed it and what it was, without trusting the mailbox that keeps it.

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const newSender = async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify'],
  )
  return { key: privateKey, record: `p=${Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')}` }
}
const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'))
/** As a mail app writes an answer with a file, and an image in its signature. */
const ANSWER = `--b1
Content-Type: multipart/related; boundary=b2

--b2
Content-Type: text/plain; charset=utf-8

¡Listo! The logo is ready,
in two colors: https://studio.example/logo.

On Wed, Dec 30, 2026 at 9:00 AM Postpaid <postpaid@mail.example>
wrote:

> When “Logo design” is done, answer this email.
> https://postpaid-stellar.vercel.app/#/escrow/secret
--b2
Content-Type: image/png; name=face.png
Content-Disposition: inline; filename=face.png
Content-ID: <face>
Content-Transfer-Encoding: base64

aGVsbG8=
--b2--
--b1
Content-Type: image/svg+xml; name="logo.svg"
Content-Disposition: attachment; filename="logo.svg"
Content-Transfer-Encoding: base64

aGVsbG8=
--b1--`
const SAID = '¡Listo! The logo is ready,\nin two colors: https://studio.example/logo.'

type Sender = Awaited<ReturnType<typeof newSender>>
async function deliver(
  all: Group,
  index: number,
  sender: Sender,
  { from = all.people[index].email, body = ANSWER, type = 'multipart/mixed; boundary=b1' } = {},
) {
  const [{ id }, details] = [all.people[index], detailsOf(all, index)]
  const raw = bytes(
    await signEmail({
      from: `Someone <${from}>`,
      to: 'pay@mail.example',
      subject: 'Re: 100 USDC in escrow for you',
      body,
      type,
      keyName: 'test._domainkey.gmail.com',
      key: sender.key,
    }),
  )
  const email = await readEmail(raw, async () => [sender.record])
  return {
    id,
    details,
    raw,
    email,
    key: keyHash(email.modulus),
    original: await lock(details.code, raw),
    delivery: await sealDelivery(id, details.code, 0, email, await readContent(raw), raw.length),
  }
}

test('a delivery opens only with the link, and says if the receiver signed it', async () => {
  const [all, sender] = [group(), await newSender()]
  const { id, details, email, raw, key, original, delivery } = await deliver(all, 0, sender)
  const signers = [signerOf(all.people[0].email, key, details.code)]
  const handed = (await openDelivery(id, details, signers, delivery))!
  expect(handed).toMatchObject({ note: SAID, files: [{ name: 'logo.svg', size: 5 }], genuine: true, at: email.sentAt })
  const opened = (await openOriginal(details.code, handed, original))!
  expect(opened.note).toBe(SAID)
  expect(Buffer.from(opened.files[0].bytes).toString()).toBe('hello')
  // Nothing about it is readable without the code of the escrow, not even for whoever keeps it.
  expect(JSON.stringify(delivery)).not.toContain('studio.example')
  expect(Buffer.from(original).includes('logo.svg')).toBe(false)
  expect(await unseal(details.code + 1n, delivery.sealed)).toBeUndefined()
  expect(await openOriginal(details.code + 1n, handed, original)).toBeUndefined()

  // Another text or another file is not what they signed.
  for (const [mine, theirs] of [
    ['two colors', 'ten colors'],
    ['aGVsbG8=\n--b1--', 'b3RoZXI=\n--b1--'],
  ]) {
    const changed = bytes(Buffer.from(raw).toString('latin1').replace(mine.replace('\n', '\r\n'), theirs.replace('\n', '\r\n')))
    expect(changed).not.toEqual(raw)
    expect(await openOriginal(details.code, handed, await lock(details.code, changed))).toBeUndefined()
  }
  const isGenuine = async (changed: Partial<Delivery>, about = { id, details, signers }) =>
    (await openDelivery(about.id, about.details, about.signers, { ...delivery, ...changed }))?.genuine
  const content = { note: 'x', files: [] }
  expect(
    await isGenuine({
      sealed: (await sealDelivery(id, details.code, 0, { ...email, header: email.header.replace('Re:', 're:') }, content, 1)).sealed,
    }),
  ).toBe(false)
  expect(await isGenuine({ milestone: 1 })).toBe(false)
  expect(await isGenuine({}, { id, details, signers: [signerOf(all.people[0].email, key + 1n, details.code)] })).toBe(false)
  expect(await isGenuine({}, { id: all.people[1].id, details, signers })).toBe(false)
  // Someone else with the same mail service signs with the same key.
  expect(await isGenuine((await deliver(all, 0, sender, { from: 'bruno@gmail.com' })).delivery)).toBe(false)
})

test('the body of an email is read as its signature covers it', async () => {
  const sender = await newSender()
  const raw = await signEmail({
    from: 'a@gmail.com',
    to: 'b@gmail.com',
    subject: 'Hi',
    body: 'One\n\n  two \t three  \n\n\n',
    keyName: 'test._domainkey.gmail.com',
    key: sender.key,
  })
  const { header } = await readEmail(bytes(raw), async () => [sender.record])
  expect(await hasSignedBody(header, bytes(raw))).toBe(true)
  expect(await hasSignedBody(header, bytes(`${raw}\r\n\r\n`))).toBe(true)
  expect(await hasSignedBody(header, bytes(raw.replace('One', 'Two')))).toBe(false)
  expect(await hasSignedBody(header, bytes(raw.split('\r\n\r\n')[0]))).toBe(false)
  // The vector of RFC 6376, section 3.4.5: "relaxed" joins the spaces, and forgets the ones at the end.
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(' C\r\nD E\r\n'))).toString('base64')
  const signed = (tags: string) => `from:a@gmail.com\r\ndkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; bh=${hash};${tags} b=`
  const email = bytes('From: a@gmail.com\r\n\r\n C \r\nD \t E\r\n\r\n\r\n')
  expect(await hasSignedBody(signed(''), email)).toBe(true)
  // With a length, anyone could add something at the end.
  expect(await hasSignedBody(signed(' l=5;'), email)).toBe(false)
})

test('only the words of the receiver count, and not the email that they answer', async () => {
  for (const [text, words] of [
    ['Done.\n\nEl mié, 30 dic 2026 a las 9:00, Postpaid (<postpaid@mail.example>) escribió:\n\n> Cuando termines\n> responde\n', 'Done.'],
    ['Done.\n\n________________________________\nDe: Postpaid <postpaid@mail.example>\nEnviado: miércoles', 'Done.'],
    ['Done.\n\nFrom: Postpaid <postpaid@mail.example>\nSent: Wednesday\nTo: me\n\nWhen it is done', 'Done.'],
    ['> When it is done?\n\nToday.', 'Today.'],
    ['Done.\n-- \nAna Ruiz\nDesigner', 'Done.'],
    ['From: the shop, to: the web.\nOn Monday I finish:\n- the map', 'From: the shop, to: the web.\nOn Monday I finish:\n- the map'],
  ])
    expect(wordsIn(text), text).toBe(words)
  const html = await readContent(
    bytes(
      'From: a@b.example\r\nContent-Type: text/html\r\n\r\n<style>p{}</style><p>It is <b>ready</b> &amp; online</p><p>Bye</p><blockquote>before</blockquote>',
    ),
  )
  expect(html).toEqual({ note: 'It is ready & online\nBye', files: [] })
  expect(
    (
      await readContent(
        bytes('From: a@b.example\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename="../a\\\\b.txt"\r\n\r\nx'),
      )
    ).files[0].name,
  ).not.toMatch(/[\\/]/)

  const subject = deliverySubject('Entregado', `Señalética para la panadería ${'larga '.repeat(20)}`, 'hito 12')
  expect(subject).toMatch(/^Entregado: Senaletica [\x20-\x7e]+, hito 12$/)
  expect(subject.length).toBeLessThanOrEqual(MAX_SUBJECT)
  expect(tokenIn(subject)).toBeUndefined()
})

test('whoever wants the news hears each thing once', () => {
  const now = 1_000_000_000
  const milestone = (days: number) => ({
    amount: 1n,
    subject: 1n,
    email_by: BigInt(now + days * DAY),
    refund_from: BigInt(now + (days + 7) * DAY),
  })
  const record = (statuses: number[], days: number[]) =>
    ({
      created_at: 1n,
      named_at: 0n,
      outcomes: statuses.map(status => ({ status, at: 1n })),
      escrow: { milestones: days.map(milestone) },
    }) as unknown as Parameters<typeof factsOf>[1]
  const kinds = (...about: Parameters<typeof factsOf>) => factsOf(...about).map(({ kind, milestone }) => `${kind} ${milestone}`)
  const handed = [{ milestone: 0, fingerprint: 'a'.repeat(64), at: 1 }]
  expect(kinds('1'.repeat(64), record([0, 0, 0, 0], [12, 2, -1, -9]), handed, now)).toEqual(['delivered 0', 'soon 1', 'refund 3'])
  // Once it is paid or refunded, what came before is no news.
  expect(kinds('1'.repeat(64), record([1, 2, 0, 0], [12, 2, 12, 12]), handed, now)).toEqual(['paid 0'])
  const keys = factsOf('1'.repeat(64), record([0], [2]), [...handed, { ...handed[0], fingerprint: 'b'.repeat(64) }], now).map(
    ({ key }) => key,
  )
  expect(new Set(keys).size).toBe(3)
})

test('everyone sees what was delivered, who signed it and that a file is the same', async ({ page }) => {
  const [all, sender] = [group(), await newSender()]
  const [bruno, carla] = [
    await deliver(all, 1, sender),
    await deliver(all, 2, sender, { from: 'eva@gmail.com', body: 'Photos', type: 'text/plain' }),
  ]
  const heard = written()
  heard.people[1].handed = [{ ...bruno.delivery, transaction: 'd'.repeat(64) }]
  heard.people[2].handed = [carla.delivery]
  await page.route(/horizon-testnet/, route =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { successful: true, memo_type: 'hash', memo: Buffer.from(bruno.delivery.fingerprint, 'hex').toString('base64') },
    }),
  )
  const { originals } = await world(page, all, { heard, key: bruno.key })
  originals.set(bruno.delivery.fingerprint, bruno.original)
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}`)

  const row = rows(page).filter({ hasText: 'Bruno Díaz' })
  await expect(row.locator('.status')).toHaveText('Delivered. dana@gmail.com has to approve it.')
  await expect(page.getByRole('radio', { name: 'Delivered 1' })).toBeVisible()
  await expect(row.locator('.said')).toContainText('The logo is ready')
  await expect(row.locator('.said')).not.toContainText('wrote')
  await expect(row.getByRole('link', { name: 'studio.example/logo' })).toHaveAttribute('href', 'https://studio.example/logo')
  await expect(row.locator('.signer')).toHaveText('Signed by bruno@gmail.com')
  await expect(row.getByRole('link', { name: 'See its fingerprint on Stellar' })).toHaveAttribute('href', new RegExp(`${'d'.repeat(64)}$`))
  const [file] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', { name: 'logo.svg' }).click()])
  expect(file.suggestedFilename()).toBe('logo.svg')
  expect(readFileSync(await file.path(), 'utf8')).toBe('hello')
  await row.locator('summary').click()
  await expect(row.locator('.history')).toContainText('Delivered: ¡Listo! The logo is ready')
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

  // Without the email itself, it only says who sent it. And a mailbox that shows something else is caught.
  originals.delete(bruno.delivery.fingerprint)
  await page.reload()
  await expect(row.locator('.signer')).toHaveText('Sent by bruno@gmail.com')
  originals.set(bruno.delivery.fingerprint, await lock(bruno.details.code, carla.raw))
  await page.reload()
  await expect(row.locator('.signer')).toHaveText('This is not what bruno@gmail.com signed. Do not trust it.')
  await expect(row.locator('.status')).toHaveText('You approve it when the job is done.')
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
  await ask.evaluate(link => {
    link.addEventListener('click', event => event.preventDefault(), { once: true })
    ;(link as HTMLElement).click()
  })
  await expect(page.locator('#group-news .waiting')).toBeVisible()
  heard.news = true
  await expect(page.locator('.news-on')).toHaveText('The news of this follow-up already go out by email.')
  await expect(ask).toBeHidden()
  // Whoever approves has their own emails.
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toContainText('You approve these payments')
  await expect(page.locator('#group-news')).toBeHidden()
})

test('a paid escrow says whose mail service signed the approval, and never about someone else', async () => {
  const [details, sender] = [detailsOf(group(), 0), await newSender()]
  const { modulus } = await readEmail(
    bytes(
      await signEmail({
        from: 'Dana <dana@gmail.com>',
        to: 'pay@mail.example',
        subject: 'Hi',
        body: '',
        keyName: 'test._domainkey.gmail.com',
        key: sender.key,
      }),
    ),
    async () => [sender.record],
  )
  const recordOf = (status: number) =>
    ({
      outcomes: [{ status, at: 1n }],
      escrow: { approver: [signerOf('dana@gmail.com', keyHash(modulus), details.code)], receiver: { tag: 'Wallet', values: [] } },
    }) as unknown as Parameters<typeof whoSigned>[1]
  const [open, paid, refunded] = [0, 1, 2].map(recordOf)
  const { fetch } = globalThis
  try {
    globalThis.fetch = async () => Response.json({ Status: 0, Answer: [{ type: 16, data: `"${sender.record}"` }] })
    expect(await whoSigned(details, paid)).toBe('gmail.com')
    for (const other of [open, refunded]) expect(await whoSigned(details, other)).toBeUndefined()
    // Anyone can write a link that names another person, or that has another code.
    expect(await whoSigned({ ...details, approver: { ...details.approver, email: 'eve@gmail.com' } }, paid)).toBeUndefined()
    expect(await whoSigned({ ...details, code: details.code + 1n }, paid)).toBeUndefined()
    // Gmail does not publish that key any more.
    globalThis.fetch = async () => Response.json({ Status: 3 })
    expect(await whoSigned(details, paid)).toBeUndefined()
  } finally {
    globalThis.fetch = fetch
  }
})
