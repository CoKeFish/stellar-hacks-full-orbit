import { expect, test } from '@playwright/test'
import { detailsOf, idOf, packGroup, split, unpackGroup, type Group } from '../src/group'
import { accessible, fitsIn, group, LIVES, names, nextJanuary, own, PEOPLE, rows, world, written } from './world'

// Payments to several people without the network: what Stellar and the mailbox
// say is written in world.ts. live.spec.ts does the whole trip on testnet.

test('someone pays a whole list with one deposit, and hears what is wrong on each line', async ({ page }) => {
  await page.route(/soroban-testnet|\/groups|\/escrows\/|\/health$/, route => route.abort())
  await page.route(/dns\.google|cloudflare-dns/, route => route.fulfill({ json: { Status: 3 } }))
  await page.goto('/')
  await page.locator('.band').getByRole('link', { name: 'Pay several people' }).click()
  await expect(page.locator('#title')).toHaveText('Pay several people')
  const list = page.locator('#people')
  const next = page.locator('#deposit')
  await expect(list).toBeVisible()
  await expect(page.locator('#receiver')).toBeHidden()
  await accessible(page)

  await list.fill(
    [
      'Name, email, amount',
      'Ana Ruiz, ana@studio.example, 60',
      'Bruno, bruno@@studio.example, 45',
      'Carla, ana@studio.example, 30',
      'Diego, diego@studio.example, a lot',
      'Eva, eva@studio.example',
      'Félix 20',
    ].join('\n'),
  )
  await next.click()
  await expect(page.locator('#people-error')).toHaveText(
    [
      'Line 3: “bruno@@studio.example” is not a whole email address.',
      'Line 4: ana@studio.example is already on line 2.',
      'Line 5: “a lot” is not an amount. Write it like 1250.5, without other signs.',
      'Line 6: the amount is missing, after the email address.',
      'Line 7: the email address is missing.',
    ].join('\n'),
    { useInnerText: true },
  )
  await accessible(page)
  // Only the titles of the columns are left out: any other line is a person.
  await list.fill('Ana Ruiz, Mail design\nBruno, bruno@studio.example, 45\nCarla, carla@studio.example, 30')
  await next.click()
  await expect(page.locator('#people-error')).toHaveText('Line 1: the email address is missing.')
  await list.fill('Ana, ana@studio.example, 60')
  await next.click()
  await expect(page.locator('#people-error')).toContainText('at least two people')
  await list.fill('Ana, ana@studio.example, 60\nZoe, zoe@nowhere.invalid, 5')
  await next.click()
  await expect(page.locator('#people-error')).toContainText('Line 2: the mail service of nowhere.invalid does not publish the key')
  await list.fill(Array.from({ length: 31 }, (_, index) => `Person ${index}, person${index}@studio.example, 1`).join('\n'))
  await next.click()
  await expect(page.locator('#people-error')).toContainText('up to 30 people, and this list has 31')

  // As a spreadsheet copies it, and as people write it.
  await list.fill(
    'Name\tEmail\tAmount\tJob\nAna Ruiz\tana@studio.example\t60\tLogo design\nBruno Díaz <bruno@studio.example>; 45.5; Menu, in two languages\n\ncarla@studio.example 30',
  )
  await next.click()
  await expect(page.locator('#stages [aria-current=step] > h2')).toHaveText('Who approves?')
  await expect(page.locator('#stages')).toContainText('People: 3. In all: 135.5 USDC.')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await page.locator('#approver').fill('dana@studio.example')
  await next.click()
  await expect(page.locator('#stages [aria-current=step] > h2')).toHaveText('Until when?')
  await expect(page.locator('[name=amount]')).toBeHidden()
  const year = nextJanuary()
  await page.locator('[name=due]').fill(`${year}-01-31`)
  await expect(page.locator('.agreement:visible')).toHaveText(
    `135.5 USDC for 3 people. dana@studio.example approves each one with an email, until the end of January 31, ${year}. What is not approved can be refunded to you from February 7, ${year}.`,
  )
  await expect(next).toHaveText('Deposit 135.5 USDC')
  // The same milestones for everyone, and no more than what fits in one transaction.
  await page.locator('#add').click()
  await page.locator('#add').click()
  await expect(page.locator('#add')).toBeDisabled()
  await expect(page.locator('.agreement:visible')).toContainText('each one pays an equal part')
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  // The list is still there after a reload, and the decimal sign is the one of the language.
  await page.reload()
  await expect(next).toHaveText('Deposit 135.5 USDC')
  await expect(page.locator('[name=due]')).toHaveCount(3)
  await page.locator('#language').click()
  await expect(page.locator('#title')).toHaveText('Pagar a varias personas')
  await expect(page.locator('#people-error')).toContainText('Línea 3: “45.5” no es un monto') // so that question opens again
  await list.fill('Ana, ana@studio.example, 60,5\nBruno, bruno@studio.example, 45.5')
  await next.click()
  await expect(page.locator('#people-error')).toHaveText('Línea 2: “45.5” no es un monto. Escríbelo como 1250,5, sin otros signos.')
  // A thousand, as in English, is not one with 234 thousandths.
  await list.fill('Ana, ana@studio.example, 1,234\nBruno, bruno@studio.example, 0,125')
  await next.click()
  await expect(page.locator('#people-error')).toHaveText('Línea 1: “1,234” puede ser 1234 o 1,2340. Escríbelo de una de esas dos formas.')
  // As a spreadsheet copies it, and as someone separates it with commas.
  await list.fill('Ana\tana@studio.example\t1.234,50\tLogo\nBruno, bruno@studio.example, 1,000.25, Menú')
  await next.click()
  await expect(page.locator('#stages')).toContainText('Personas: 2. En total: 2234,75 USDC.')
})

test('an amount is divided without losing a cent, and the link of a group is whole or nothing', () => {
  for (const [amount, parts] of [
    [100_0000000n, 3],
    [1n, 2],
    [5_0000001n, 3],
    [60_0000000n, 1],
  ] as const) {
    const shares = split(amount, parts)
    expect(shares).toHaveLength(parts)
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(amount)
  }
  expect(split(100_0000000n, 3)).toEqual([33_3300000n, 33_3300000n, 33_3400000n])

  const all = group()
  const packed = packGroup(all)
  expect(packed).toMatch(/^[\w-]+\.[\w-]+$/)
  expect(unpackGroup(packed)).toEqual(all)
  for (const damaged of [packed.slice(0, -9), packed.slice(9), packed.replace('.', ''), 'hello', '', '.'])
    expect(unpackGroup(damaged)).toBeUndefined()
  // From the escrow of one person, nobody recognizes the others.
  const each = all.people.map((_, index) => detailsOf(all, index))
  expect(new Set(each.map(({ code }) => code)).size).toBe(all.people.length)
  expect(new Set(each.flatMap(({ subjects }) => subjects)).size).toBe(all.people.length)
  expect(each.some(({ code }) => code === all.secret)).toBe(false)
  expect(detailsOf({ ...all, milestones: 2 }, 0).subjects).toEqual(['Approved: BK77-1-1', 'Approved: BK77-1-2'])
})

test('while many emails wait in line, nobody reads that it takes less than a minute', async ({ page }) => {
  const all = group()
  const heard = written()
  heard.people[1].progress = { 0: { state: 'queued', ahead: 3 } }
  await world(page, all, { heard, lives: LIVES.map(() => ({ wallet: LIVES[0].wallet })) })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}/${packGroup(all)}`)
  const bruno = rows(page).filter({ hasText: 'Bruno Díaz' }).locator('.status')
  await expect(bruno).toHaveText('In line. Emails before this one: 3. About 2 min.')
  heard.people[1].progress = { 0: { state: 'proving' } }
  await expect(bruno).toHaveText('Paying now. It usually takes less than a minute.', { timeout: 10_000 })
})

test('an approval that waited for the wallet is being paid, and nobody reads that its day passed', async ({ page }) => {
  const all = group()
  const heard = written()
  for (const person of heard.people) person.progress = { 0: { state: 'held' } }
  const [wallet, due] = [LIVES[0].wallet, -1]
  await world(page, all, { heard, lives: [{ wallet }, { wallet, due }, {}, { due }, { wallet }, { wallet }] })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}/${packGroup(all)}`)
  const statusOf = (name: string) => rows(page).filter({ hasText: name }).locator('.status')
  for (const ready of ['Ana Ruiz', 'Bruno Díaz'])
    await expect(statusOf(ready)).toHaveText('Paying now. It usually takes less than a minute.')
  for (const waiting of ['Carla Mena', 'Diego Paz'])
    await expect(statusOf(waiting)).toHaveText(`Already approved. ${waiting} has to choose a wallet.`)
})

test('whoever approved everyone reads that it arrived, also before the wallets are ready', async ({ page }) => {
  const all = group()
  const heard = written()
  for (const person of heard.people) person.progress = { wallet: { state: 'queued' }, 0: { state: 'held' } }
  await world(page, all, { heard, lives: PEOPLE.map(() => ({})) })
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toHaveText(
    'Your approvals arrived. Each payment leaves when its turn comes and the receiver has a wallet.',
  )
  await expect(rows(page).locator('.status')).toHaveText(
    PEOPLE.map(() => 'Already approved. Postpaid is saving their wallet, and then it pays.'),
  )
  await accessible(page)
})

test('the page says when the mailbox does not answer, until it is back', async ({ page }) => {
  const all = group()
  await world(page, all, { heard: written() })
  let works = true
  await page.route(/\/groups$/, route => (works ? route.fallback() : route.abort()))
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}/${packGroup(all)}`)
  await expect(rows(page)).toHaveCount(PEOPLE.length)
  const notice = page.locator('#no-mailbox')
  await expect(notice).toBeHidden()
  works = false
  await expect(notice).toContainText('The emails that you already sent are not lost', { timeout: 15_000 })
  await accessible(page)
  works = true
  await expect(notice).toBeHidden()
  works = false
  await expect(notice).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => {
    location.hash = '#/new'
  })
  await expect(page.locator('#title')).toHaveText('Deposit in escrow')
  await expect(notice).toBeHidden()
})

test('the bar of the demo says that it is writing the email of someone', async ({ page }) => {
  const all: Group = { ...group(), approver: { email: 'dana@studio.example', keys: ['demo._domainkey.studio.example'] } }
  await world(page, all, { heard: written(), lives: PEOPLE.map(() => ({})) })
  // Ana gets a wallet first, and the network takes its time.
  let answer = () => {}
  await page.route(/soroban-testnet/, async route => {
    if (route.request().postDataJSON().method === 'getLedgerEntries') return route.fallback()
    await new Promise<void>(resolve => {
      answer = resolve
    })
    return route.abort()
  })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}/${packGroup(all)}`)
  const button = page.locator('#simulate')
  await expect(button).toHaveText('Simulate the email of Ana')
  await button.click()
  await expect(button).toHaveText('Writing the email…')
  await expect(button).toBeDisabled()
  answer()
  await expect(button).toHaveText('Stellar Testnet did not answer. Try again.')
  await expect(button).toBeEnabled()

  // The approver has nobody to simulate, and the email that was being written does not bring the button back.
  await button.click()
  await expect(button).toHaveText('Writing the email…')
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toContainText('You approve these payments')
  await expect(button).toBeHidden()
  const ended = page.waitForEvent('requestfailed')
  answer()
  await ended
  await page.waitForTimeout(500)
  await expect(button).toBeHidden()
})

test('the payer follows everyone in one page, and what needs attention comes first', async ({ page }) => {
  const all = group()
  const heard = written()
  heard.people[0].progress = { wallet: { state: 'done', transaction: 'b'.repeat(64) }, 0: { state: 'done', transaction: 'c'.repeat(64) } }
  const { asked } = await world(page, all, { heard })
  await own(page, all)
  await page.goto('/')
  await page.locator('#recent').getByRole('link', { name: 'Bakery opening' }).click()
  await expect(page.locator('#title')).toHaveText('Bakery opening')
  await expect(page.locator('#intro')).toHaveText('You pay. What needs attention comes first.')
  await expect(page.locator('#group-worth')).toHaveText('210 XLM')
  await expect(page.locator('#group-parts')).toHaveText('10 XLM paid, 150 XLM in escrow, 50 XLM refunded')
  await expect(names(page)).toHaveText(['Carla Mena', 'Diego Paz', 'Bruno Díaz', 'Félix Sosa', 'Ana Ruiz', 'Eva Gil'])
  await expect(rows(page).locator('.status')).toHaveText([
    'Carla Mena has to choose a wallet.',
    'Nobody approved it in time. The money can go back to the payer.',
    'dana@gmail.com has to approve it.',
    'The day to approve it has passed',
    /^Paid /,
    /^Refunded /,
  ])
  await expect(rows(page).first().locator('.due')).toHaveAttribute('data-soon', '')
  await expect(rows(page).nth(3).locator('.due')).toContainText('It can be refunded from')
  await expect(rows(page).nth(1).getByRole('button', { name: 'Refund 40 XLM' })).toBeVisible()
  expect(asked.some(({ path }) => path === '/groups/links')).toBe(false) // everyone has theirs
  await accessible(page)

  // What happened with someone, each thing with its transaction.
  const ana = rows(page).filter({ hasText: 'Ana Ruiz' })
  await ana.locator('summary').click()
  await expect(ana.locator('.history li')).toHaveText([
    /Deposit made/,
    /They chose the wallet/,
    /Postpaid sent them their link/,
    /10 XLM paid/,
  ])
  await expect(ana.locator('.history a')).toHaveCount(3)
  await expect(ana.locator('.history a').last()).toHaveAttribute('href', new RegExp(`${'c'.repeat(64)}$`))

  // The list can be shorter, and the history stays open.
  await page.getByRole('radio', { name: 'To approve 1' }).click()
  await expect(names(page)).toHaveText(['Bruno Díaz'])
  await page.getByRole('radio', { name: 'Everyone 6' }).click()
  await expect(ana.locator('.history')).toBeVisible()

  // Postpaid reminds them in the same thread, once a day.
  const carla = rows(page).filter({ hasText: 'Carla Mena' })
  await carla.getByRole('button', { name: 'Remind them' }).click()
  await expect(page.locator('#group-result')).toContainText('Reminder sent')
  expect(asked.find(({ path }) => path === '/groups/reminders')?.body).toBe(`2\n${packGroup(all)}`)
  await expect(carla.getByText('Remind them')).toHaveCount(0)
  await carla.locator('summary').click()
  await expect(carla.locator('.history')).toContainText('Postpaid reminded them')
  // A message of their own goes from their email, with the subject of that thread.
  const letter = decodeURIComponent((await carla.getByRole('link', { name: 'Write to Carla Mena' }).getAttribute('href'))!)
  expect(letter).toContain('carla@gmail.com')
  expect(letter).toContain('Re: 30 XLM')
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  await page.locator('#language').click()
  await expect(rows(page).nth(1).locator('.status')).toHaveText('Nadie lo aprobó a tiempo. El dinero puede volver a quien paga.')
  await expect(page.locator('#intro')).toHaveText('Tú pagas. Lo que necesita atención va primero.')
})

test('without the mailbox, the payer sends the links from their own email', async ({ page }) => {
  const all = group()
  await world(page, all, { posts: false, lives: PEOPLE.map(() => ({})) })
  await own(page, all)
  await page.goto(`/#/follow-up/${idOf(all)}`)
  await expect(page.locator('#to-group-approver h2')).toHaveText('Send the approver their link')
  const toApprover = decodeURIComponent((await page.locator('#write-group-approver').getAttribute('href'))!)
  expect(toApprover).toContain('dana@gmail.com')
  expect(toApprover).toContain(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(rows(page).first().locator('.status')).toHaveText('Send Ana Ruiz their link.')
  const write = rows(page).first().getByRole('link', { name: 'Write the email' })
  expect(decodeURIComponent((await write.getAttribute('href'))!)).toContain(`/#/escrow/${all.people[0].id}/`)
  await write.evaluate(link => {
    link.addEventListener('click', event => event.preventDefault(), { once: true })
    ;(link as HTMLElement).click()
  })
  // The next one comes up, and this one waits for the wallet.
  await expect(rows(page).filter({ hasText: 'Ana Ruiz' }).locator('.status')).toHaveText('Ana Ruiz has to choose a wallet.')
  await expect(names(page).first()).toHaveText('Bruno Díaz')
  await accessible(page)

  // The list moves, so the second click of a double click would write to someone else.
  for (const clickCount of [1, 2]) {
    await write.hover()
    await page.mouse.down({ clickCount })
    await page.mouse.up({ clickCount })
    await expect(names(page).first()).toHaveText('Carla Mena')
  }
  await expect(rows(page).locator('.status', { hasText: /^Send .+ their link\.$/ })).toHaveCount(4)
})

test('whoever approves has one page for everyone, with one email for each person', async ({ page }) => {
  const all = group()
  await world(page, all, { heard: written() })
  await page.goto(`/#/approvals/${idOf(all)}/${packGroup(all)}`)
  await expect(page.locator('#intro')).toHaveText('You approve these payments. Each one needs an email of yours.')
  await expect(page.locator('#group-help')).toContainText('Send it from dana@gmail.com without changing the subject')
  // Also for someone who has no wallet yet: the approval waits for it.
  await expect(rows(page).getByRole('link', { name: /^Approve / })).toHaveText(['Approve 30 XLM', 'Approve 20 XLM'])
  await expect(page.getByRole('button', { name: /Refund|Remind/ })).toHaveCount(0)
  await expect(page.getByText('Copy the link of the receiver').filter({ visible: true })).toHaveCount(0)
  const approve = rows(page).first().getByRole('link', { name: 'Approve 30 XLM' })
  const email = decodeURIComponent((await approve.getAttribute('href'))!).replace(/\+/g, ' ')
  expect(email).toContain('Approved: BK77-3')
  expect(email).toContain('pay@')
  await approve.evaluate(link => {
    link.addEventListener('click', event => event.preventDefault(), { once: true })
    ;(link as HTMLElement).click()
  })
  await expect(rows(page).first().locator('.status')).toHaveText('Waiting for your email. It can take a minute.')
  await expect(rows(page).first().getByRole('link', { name: 'Open it again' })).toBeVisible()
  await accessible(page)
  for (const width of [320, 1280]) await fitsIn(page, width)

  // A link that says something else than Stellar does not open.
  const other = packGroup({
    ...all,
    approver: all.approver,
    people: all.people.map(person => ({ ...person })),
    reference: 'Approved: XX11',
  })
  await page.goto(`/#/approvals/${idOf(all)}/${other}`)
  await expect(page.locator('#title')).toHaveText('Escrow not found')
})
