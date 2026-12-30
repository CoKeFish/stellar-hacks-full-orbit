import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { SMTPServer } from 'smtp-server'
import { ADDRESS, deliveriesOf, draft, progressOf, progressOfBook, receive, receiveFor, register, rehearse, remind, resume, sendGroupLinks, sendLinks, status, TryLater } from './desk'
import { readNotebook, writeNotebook } from './notebooks'
import { prepare } from './prover'

// Two doors to the same desk: the mail server, for the emails of people, and a
// small web server, for the pages of the app.
const HOST = process.env.MAIL_HOST ?? 'localhost'

const MAX_HEADERS = 128 * 1024
/** Only the headers are signed for us, so the rest of the email is not even kept in memory. */
async function headersOf(stream: Readable) {
  let head = Buffer.alloc(0)
  let whole = false
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    if (whole) continue
    head = Buffer.concat([head, chunk])
    whole = head.length > MAX_HEADERS || /\r?\n\r?\n/.test(head.toString('latin1'))
  }
  return new Uint8Array(head.subarray(0, MAX_HEADERS))
}

/** Mail services encrypt what they send, and do not ask who signed the certificate. */
function certificate() {
  const [key, cert] = ['mail.key', 'mail.crt'].map(name => join(process.env.DATA_DIR ?? './data', name))
  if (!existsSync(cert)) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '3650', '-subj', `/CN=${HOST}`, '-keyout', key, '-out', cert], { stdio: 'ignore' })
  }
  return { key: readFileSync(key), cert: readFileSync(cert) }
}

const refusal = (text: string, responseCode: number) => Object.assign(new Error(text), { responseCode })
const mail = new SMTPServer({
  ...certificate(), name: HOST, banner: 'Postpaid', disabledCommands: ['AUTH'], authOptional: true,
  size: 30 * 1024 * 1024, maxClients: 20, socketTimeout: 60_000,
  onRcptTo({ address }, _session, done) {
    done(address.toLowerCase() === ADDRESS ? undefined : refusal(`Only ${ADDRESS} gets mail here.`, 550))
  },
  // The answer goes back to the sender: their mail service tells them the reason.
  onData(stream, _session, done) {
    headersOf(stream).then(receive).then(() => done(null, 'Got it'), reason => {
      const text = reason instanceof Error ? reason.message : 'This email could not be read.'
      done(refusal(text.replace(/[^\x20-\x7e]/g, char => char === '“' || char === '”' ? '"' : '?').slice(0, 400), reason instanceof TryLater ? 451 : 550))
    })
  },
})
mail.on('error', reason => console.log(`mail: ${reason.message}`))

const calls = new Map<string, number>()
setInterval(() => calls.clear(), 60_000).unref()
/** The proxy adds the address of the visitor at the end. */
function tooMany(request: IncomingMessage) {
  const visitor = String(request.headers['x-forwarded-for'] ?? request.socket.remoteAddress).split(',').pop()!.trim()
  const count = (calls.get(visitor) ?? 0) + 1
  calls.set(visitor, count)
  return count > 240
}
async function bodyOf(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    if ((size += chunk.length) > MAX_HEADERS) throw refusal('Too long', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function answer(request: IncomingMessage): Promise<[code: number, body: object]> {
  if (tooMany(request)) return [429, {}]
  const { pathname } = new URL(request.url ?? '/', 'http://localhost')
  if (request.method === 'GET' && pathname === '/health') return [200, status()]
  const [, notebook] = pathname.match(/^\/notebooks\/([0-9a-f]{64})$/) ?? []
  if (notebook && request.method === 'GET') {
    const stored = await readNotebook(notebook)
    return stored ? [200, stored] : [404, {}]
  }
  if (notebook && request.method === 'POST') {
    return await writeNotebook(notebook, JSON.parse((await bodyOf(request)).toString('utf8'))) ? [200, {}] : [409, {}]
  }
  // About one payment or a whole list: the body says it as a link does.
  const [, asked] = pathname.match(/^\/groups(|\/links|\/reminders|\/deliveries)$/) ?? []
  if (asked !== undefined) {
    if (request.method !== 'POST') return [405, {}]
    const body = (await bodyOf(request)).toString('utf8')
    if (asked === '/links' || asked === '/reminders') return await (asked === '/links' ? sendGroupLinks : remind)(body) ? [202, {}] : [503, {}]
    const found = await (asked ? deliveriesOf : progressOfBook)(body)
    return found ? [200, found] : [422, { problem: 'This link is not about this escrow.' }]
  }
  const [, id, part] = pathname.match(/^\/escrows\/([0-9a-f]{64}|C[A-Z2-7]{55})(?:\/(emails|links|drafts))?$/) ?? []
  if (!id) return [404, {}]
  if (request.method === 'GET' && !part) {
    const progress = progressOf(id)
    return progress ? [200, progress] : [404, {}]
  }
  if (request.method !== 'POST') return [405, {}]
  const body = await bodyOf(request)
  if (part === 'drafts') return await draft(id, body.toString('utf8')) ? [202, {}] : [422, { problem: 'This link is not about this escrow.' }]
  if (part === 'links') return await sendLinks(id, body.toString('utf8')) ? [200, {}] : [503, {}]
  if (!part) {
    const progress = await register(id, body.toString('utf8'))
    return progress ? [200, progress] : [422, { problem: 'This link is not about this escrow.' }]
  }
  try {
    return [202, await receiveFor(id, new Uint8Array(body))]
  } catch (reason) {
    if (reason instanceof TryLater) return [503, { problem: reason.message }]
    return [422, { problem: reason instanceof Error ? reason.message : 'This email could not be read.' }]
  }
}
const web = createServer(async (request, response) => {
  const [code, body] = await answer(request).catch(reason => {
    console.log(`web: ${(reason instanceof Error ? reason.message : JSON.stringify(reason)).slice(0, 200)}`)
    return [reason instanceof SyntaxError ? 422 : reason?.responseCode ?? 503, {}] as const
  })
  // Any copy of the app can use it. There are no sessions or cookies to protect.
  response.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  response.end(JSON.stringify(body))
})

await prepare()
const start = Date.now()
await rehearse()
console.log(`An example was proved in ${((Date.now() - start) / 1000).toFixed(1)} s`)
resume()
web.listen(Number(process.env.WEB_PORT ?? 8025))
mail.listen(Number(process.env.MAIL_PORT ?? 2525))
console.log(`${ADDRESS} is open`)
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0))
