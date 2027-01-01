import { expect, test } from '@playwright/test'
import { ADDRESS, jobOf, milestoneOf } from '../mailbox/emails'
import { line, queue } from '../mailbox/line'
import type { Entry } from '../mailbox/store'
import { daily } from '../mailbox/visitors'
import { pack } from '../src/details'
import { detailsOf } from '../src/group'
import type { SignedEmail } from '../src/mail'
import { Status, type Record } from '../src/stellar'
import { group } from './world'

// What the mailbox decides on its own, without Stellar, its disk or a proof.
// live.spec.ts sends it real emails on testnet.

/** Ana does two jobs, and Bruno one. */
const all = group()
const entry = (index: number, name: string, id = String(index + 1).repeat(64)): Entry => ({
  id,
  progress: {},
  emails: {},
  packed: pack({ ...detailsOf(all, index), name }),
})
const [short, logo, cards, menu] = [
  entry(0, 'Logo', 'b'.repeat(64)),
  entry(0, 'Logo design'),
  entry(0, 'Tarjetas de presentación', 'a'.repeat(64)),
  entry(1, 'Menu translation'),
]
const whose = (from: string, subject: string, headers: string[] = [`To: Postpaid <${ADDRESS}>`]) => {
  const raw = new TextEncoder().encode([`From: <${from}>`, `Subject: ${subject}`, ...headers, '', 'Done!'].join('\r\n'))
  return jobOf({ sender: from, subject } as SignedEmail, raw, [short, logo, cards, menu])
}

test('the mailbox finds the job that an email delivers', () => {
  const [ana, bruno] = all.people.map(({ email }) => email)
  expect(whose(bruno, 'I am done')).toBe(menu) // the only one that he has
  expect(whose(ana, 'Re: the logo design!')).toBe(logo)
  expect(whose(ana, 'The logo is ready')).toBe(short)
  expect(whose(ana, 'RE: TARJETAS DE PRESENTACION')).toBe(cards)
  // The thread says more than the subject.
  expect(whose(ana, 'Re: Logo design', [`To: ${ADDRESS}`, 'In-Reply-To:', ` <${cards.id}.receiver@mail.example>`])).toBe(cards)
  expect(() => whose(ana, 'I am done')).toThrow('You have several payments')

  expect(whose('eve@gmail.com', 'Logo design')).toBeUndefined()
  for (const automatic of ['Auto-Submitted: auto-replied', 'Precedence: bulk', 'X-Autoreply: yes'])
    expect(whose(bruno, 'Out of office', [`To: ${ADDRESS}`, automatic])).toBeUndefined()
  // Someone forwarded an old email of his.
  expect(() => whose(bruno, 'Menu translation', ['To: someone@gmail.com'])).toThrow('Write this email to')
})

test('a delivery is about the milestone that it names, or about the first one that waits', () => {
  const record = { outcomes: [Status.Paid, Status.Open, Status.Open].map(status => ({ status, at: 0n })) } as Record
  expect(milestoneOf('Re: Logo design', record)).toBe(1)
  expect(milestoneOf('Logo design, milestone 3', record)).toBe(2)
  expect(milestoneOf('Logo, hito 2', record)).toBe(1)
  for (const wrong of [1, 4]) expect(milestoneOf(`Logo design, milestone ${wrong}`, record)).toBe(-1)
})

test('emails wait in line, and each one knows how many go first', async () => {
  const done: string[] = []
  const open: { [name: string]: () => void } = {}
  const proofs = queue<string>(async name => {
    await new Promise<void>(resolve => {
      open[name] = resolve
    })
    if (name === 'broken') throw new Error('It does not stop the others')
    done.push(name)
  })
  const ahead = (name: string) => proofs.ahead(other => other === name)
  for (const name of ['first', 'broken', 'last']) proofs.add(name)
  expect(['first', 'broken', 'last', 'unknown'].map(ahead)).toEqual([undefined, 1, 2, undefined])
  expect(proofs.count()).toBe(3)
  open.first()
  await expect.poll(() => ahead('last')).toBe(1)
  open.broken()
  await expect.poll(() => open.last).toBeDefined()
  expect(ahead('last')).toBeUndefined()
  open.last()
  await expect.poll(() => proofs.count()).toBe(0)
  expect(done).toEqual(['first', 'last'])

  // The transactions of an account go one after the other, also after one that failed.
  const inTurn = line()
  const order: number[] = []
  const slow = inTurn(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
    order.push(1)
  })
  const failed = inTurn(async () => {
    throw new Error('No')
  })
  const last = inTurn(async () => order.push(2))
  await expect(failed).rejects.toThrow('No')
  await Promise.all([slow, last])
  expect(order).toEqual([1, 2])
})

test('the emails of the demo let the real ones go first', async () => {
  const done: string[] = []
  const open: (() => void)[] = []
  const proofs = queue<string>(
    async name => {
      await new Promise<void>(resolve => open.push(resolve))
      done.push(name)
    },
    name => name.startsWith('demo'),
  )
  for (const name of ['demo 1', 'demo 2', 'demo 3', 'real 1', 'real 2']) proofs.add(name)
  // The one that already started goes on.
  expect(['real 1', 'real 2', 'demo 2', 'demo 3'].map(name => proofs.ahead(other => other === name))).toEqual([1, 2, 3, 4])
  expect(['real 3', 'demo 4'].map(proofs.before)).toEqual([3, 5])
  for (let count = 1; count <= 5; count++) {
    await expect.poll(() => open.length).toBe(count)
    open.at(-1)!()
  }
  await expect.poll(() => done).toEqual(['demo 1', 'real 1', 'real 2', 'demo 2', 'demo 3'])
})

test('what a visitor can do in a day counts for their whole network, and only what fits', () => {
  const can = daily(3)
  expect(can('2001:db8:1:2::1', 2)).toBe(true)
  expect(can('2001:db8:1:2::2', 2)).toBe(false)
  expect(can('2001:db8:1:2:ffff::3')).toBe(true)
  expect(can('2001:db8:1:2::4')).toBe(false)
  expect(['2001:db8:1:3::1', '203.0.113.7', '203.0.113.8'].map(visitor => can(visitor, 3))).toEqual([true, true, true])
})
