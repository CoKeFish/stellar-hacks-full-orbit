// Postpaid inside Gmail: a Google Workspace add-on in one file, to paste in
// script.google.com. Each person of an escrow does their part without leaving
// their inbox:
// - Whoever pays opens a deposit for the person who wrote the open email.
// - Whoever receives puts a request for a deposit in the email they are writing.
// - Whoever approves sees the money and gets the approval email already written.
// It has no keys and moves no money. The approval is a normal email that the
// person sends, and the contract checks its signature as always.

const APP = 'https://postpaid-stellar.vercel.app'
const SERVER = 'https://postpaid.suchima.com'
const MAILBOX = 'pay@postpaid.suchima.com'
const RPC = 'https://soroban-testnet.stellar.org/'

/** The tokens with a name, by the id of their contract. */
const TOKENS = {
  '5045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f01': 'USDC',
  'd7928b72c2703ccfeaf7eb9ff4ef4d504a55a8b979fc9b450ea2c842b4d1ce61': 'XLM',
}
/** A transaction that asks the contract for an escrow. It is only simulated, so nobody signs it. The 32 zeros after byte 148 are the id. */
const QUESTION = 'AAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGQAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABixiCsgXZYu6gMtRGr4z3yfZXH/cJcmyvEvfTkC82AVYAAAADZ2V0AAAAAAEAAAANAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const ID_AT = 148

/** In the language of Gmail. */
const say = (english, spanish) => /^es/i.test(Session.getActiveUserLocale()) ? spanish : english
const myAddress = () => Session.getEffectiveUser().getEmail().toLowerCase()

// ---- What Gmail calls: it finds these functions by their names -------------

/** The panel, when no email is open. */
function onHome() {
  const known = deposits()
  const states = lookUp(known)
  const list = section(say('Your deposits', 'Tus depósitos'))
  known.forEach((deposit, i) => list.addWidget(row(deposit.title, states[i] ? headline(states[i]) : say('Stellar did not answer', 'Stellar no respondió'))
    .setOnClickAction(action('onDeposit', { deposit: JSON.stringify(deposit) }))))
  list.addWidget(known.length ? refresh() : text(say('The ones that you open from an email will be here.', 'Aquí quedan los que abras desde un correo.')))
  return card('Postpaid', say('Escrow released by email', 'Depósitos en garantía que se liberan con un correo'))
    .addSection(section().addWidget(text(say('Open an email to deposit for the person who wrote it, or to approve a payment.', 'Abre un correo para depositar para quien lo escribió, o para aprobar un pago.')))
      .addWidget(link(say('New deposit', 'Nuevo depósito'), `${APP}/#/new`)))
    .addSection(list).build()
}

/** The panel, next to an open email. Gmail may only allow reading it after a click. */
function onMessage(event) {
  try {
    return aboutMessage(event)
  } catch (reason) {
    return card('Postpaid', say('Escrow released by email', 'Depósitos en garantía que se liberan con un correo'))
      .addSection(section().addWidget(text(say('Gmail lets Postpaid read this email when you press the button.', 'Gmail deja que Postpaid lea este correo cuando tocas el botón.')))
        .addWidget(button(say('Use this email', 'Usar este correo')).setOnClickAction(action('onRead')))).build()
  }
}
function onRead(event) { return show(aboutMessage(event)) }
/** Gmail keeps a panel as it was, so the person asks for the news. */
function onRefresh(event) {
  const { deposit } = event.parameters ?? {}
  const news = deposit ? aboutDeposit(JSON.parse(deposit), event) : onHome()
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(news)).build()
}
function onDeposit(event) { return show(aboutDeposit(JSON.parse(event.parameters.deposit), event)) }

/** The button in the window where an email is written. */
function onCompose() {
  return [requestFields(card(say('Ask for a deposit', 'Pedir un depósito')), button(say('Put it in the email', 'Ponerlo en el correo')).setOnClickAction(action('onInsert'))).build()]
}
function onInsert(event) {
  const body = CardService.newUpdateDraftBodyAction().addUpdateContent(requestHtml(event), CardService.ContentType.MUTABLE_HTML)
    .setUpdateType(CardService.UpdateDraftBodyType.IN_PLACE_INSERT)
  return CardService.newUpdateDraftActionResponseBuilder().setUpdateDraftBodyAction(body).build()
}
/** The same request, as an answer to the open email. */
function onAnswer(event) {
  const message = openMessage(event), options = { htmlBody: requestHtml(event) }
  // A plain reply to an email of my own would come back to me.
  const mine = addressIn(message.getFrom()) === myAddress()
  const draft = mine ? message.createDraftReplyAll('', options) : message.createDraftReply('', options)
  return CardService.newComposeActionResponseBuilder().setGmailDraft(draft).build()
}
/** The approval, ready to send. Gmail signs it when the person sends it, and that signature is the proof. */
function onApprove({ gmail, parameters: { name, subject, receiver } }) {
  // Without this, Gmail does not let an add-on write a draft either.
  GmailApp.setCurrentMessageAccessToken(gmail.accessToken)
  const draft = GmailApp.createDraft(MAILBOX, subject, say(`I approve “${name}”.`, `Apruebo “${name}”.`), receiver ? { cc: receiver } : {})
  return CardService.newComposeActionResponseBuilder().setGmailDraft(draft).build()
}

// ---- The open email -------------------------------------------------------

function openMessage({ gmail }) {
  GmailApp.setCurrentMessageAccessToken(gmail.accessToken)
  return GmailApp.getMessageById(gmail.messageId)
}
const addressIn = header => (/<([^>]+)>/.exec(header)?.[1] ?? header.split(',')[0]).trim().toLowerCase()

/** The link of an escrow in a text: its id, and the private part that only its people have. */
function linkIn(content) {
  const [, view, id, packed] = /postpaid-stellar\.vercel\.app\/#\/(escrow|approve|deposit)\/([0-9a-f]{64})\/([\w-]+)/.exec(content) ?? []
  return id && { view, id, packed }
}

function aboutMessage(event) {
  const message = openMessage(event)
  const found = linkIn(message.getBody()) ?? linkIn(message.getPlainBody())
  if (found) return aboutDeposit(found, event)
  const from = addressIn(message.getFrom())
  return aboutPerson(from === myAddress() ? addressIn(message.getTo()) : from)
}

/** For an email that is not about an escrow yet. */
function aboutPerson(person) {
  const pay = section(say('You pay', 'Tú pagas'))
    .addWidget(text(say(`Deposit now. ${person} gets the money when the approval email is sent.`, `Deposita ahora. ${person} recibe el dinero cuando se envíe el correo que aprueba.`)))
    .addWidget(link(say('Deposit for this person', 'Depositar para esta persona'), requestLink({ receiver: person })))
  return requestFields(card(person, say('Money in escrow, released by an email', 'Dinero en garantía, que se libera con un correo')).addSection(pay),
    button(say('Write the request', 'Escribir el pedido')).setComposeAction(action('onAnswer'), CardService.ComposedEmailType.REPLY_AS_DRAFT), say('You get paid', 'A ti te pagan')).build()
}

// ---- Asking for a deposit -------------------------------------------------

/** Opens the form with these answers. They go after the #, which browsers never send to a server. */
const requestLink = answers => `${APP}/#/new/for/${Object.entries(answers).filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`

const requestFields = (builder, send, title = '') => builder.addSection(section(title)
  .addWidget(text(say('Ask for the money to be in escrow before you start.', 'Pide que el dinero quede en garantía antes de empezar.')))
  .addWidget(CardService.newTextInput().setFieldName('job').setTitle(say('Name of the job', 'Nombre del trabajo')))
  .addWidget(CardService.newTextInput().setFieldName('amount').setTitle(say('Amount in USDC', 'Monto en USDC')))
  .addWidget(send))

const escapeHtml = value => value.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`)
function requestHtml({ formInput = {} }) {
  const job = (formInput.job ?? '').trim().slice(0, 60)
  const amount = /^\d+([.,]\d{1,7})?$/.test((formInput.amount ?? '').trim()) ? formInput.amount.trim().replace(',', '.') : ''
  const title = [amount && `${amount} USDC`, job && `“${job}”`].filter(Boolean).join(say(' for ', ' por '))
  const address = requestLink({ receiver: myAddress(), name: job, amount })
  return `<p>${escapeHtml(title ? say(`Can you put ${title} in escrow?`, `¿Puedes depositar en garantía ${title}?`) : say('Can you put the payment in escrow?', '¿Puedes depositar en garantía el pago?'))} ${
    say('You choose who approves it, and the money only moves after their email.', 'Tú eliges quién lo aprueba, y el dinero solo se mueve después de su correo.')}</p><p><a href="${escapeHtml(address)}">${
    say('Deposit in escrow with Postpaid', 'Depositar en garantía con Postpaid')}</a></p>`
}

// ---- One escrow -----------------------------------------------------------

function aboutDeposit({ view, id, packed }, { gmail }) {
  const details = unpack(packed)
  const [state] = details ? lookUp([{ id, packed }]) : []
  const me = myAddress()
  const theirs = details && details.receiver === me && details.approver !== me ? 'escrow' : view
  const page = link(say('Open in Postpaid', 'Abrir en Postpaid'), `${APP}/#/${theirs}/${id}/${packed}`, true)
  const problem = !details || state?.genuine === false
    ? say('This link is not about that escrow. Do not approve anything from here.', 'Este enlace no es de ese depósito. No apruebes nada desde aquí.')
    : !state?.genuine ? say('Postpaid could not be reached. Try again in a moment.', 'Postpaid no respondió. Prueba otra vez en un momento.') : ''
  if (problem) return card('Postpaid').addSection(section().addWidget(text(problem)).addWidget(page)).build()

  const { name, subjects, approver, receiver } = details
  remember({ view, id, packed, title: name })
  const people = section()
    .addWidget(row(approver === me ? say('You', 'Tú') : approver, say('Approves', 'Aprueba')))
    .addWidget(row(!receiver ? say('A Stellar wallet', 'Una billetera de Stellar') : receiver === me ? say('You', 'Tú') : receiver, say('Receives', 'Recibe')))
  const parts = section()
  state.milestones.forEach((milestone, i) => {
    const { amount, status, email_by } = milestone
    parts.addWidget(row(money(amount, state.token), `${statusName(status)}${status === 'open' ? say(`, until ${day(email_by)}`, `, hasta el ${day(email_by)}`) : ''}`, subjects[i]))
    const working = /queued|proving/.test(state.progress[i]?.state)
    if (working) parts.addWidget(text(say('Postpaid got the email and is proving it. It usually takes less than a minute.', 'Postpaid recibió el correo y lo está probando. Suele tardar menos de un minuto.')))
    // A subject with accents travels encoded, and Gmail could encode it in another way.
    else if (status === 'open' && approver === me && /^[\x20-\x7e]+$/.test(subjects[i]) && !subjects[i].includes('=?')) {
      const label = say(`Approve ${money(amount, state.token)}`, `Aprobar ${money(amount, state.token)}`)
      // Gmail only lets the panel write next to an open email. Without one, the page of the approver does it.
      parts.addWidget(!gmail?.accessToken ? link(label, `${APP}/#/approve/${id}/${packed}`)
        : button(label).setComposeAction(action('onApprove', { name, subject: subjects[i], receiver: receiver ?? '' }), CardService.ComposedEmailType.STANDALONE_AS_DRAFT))
    }
  })
  const open = state.milestones.some(({ status }) => status === 'open')
  const next = open && approver === me ? say('The email opens already written. Send it without changing the subject.', 'El correo se abre ya escrito. Envíalo sin cambiar el asunto.')
    : open && receiver === me && !state.wallet ? say('Choose where you want the money. It only takes your fingerprint.', 'Elige dónde quieres el dinero. Solo necesitas tu huella.')
      : open && view === 'approve' ? say(`Only an email from ${approver} approves it.`, `Solo lo aprueba un correo de ${approver}.`) : ''
  if (next) parts.addWidget(text(next))
  return card(name, headline(state)).addSection(parts).addSection(people).addSection(section().addWidget(CardService.newButtonSet().addButton(page).addButton(refresh({ deposit: JSON.stringify({ view, id, packed }) })))).build()
}

const statusName = status => ({
  open: say('Waiting for the email', 'Espera el correo'), late: say('The time to approve is over', 'Se acabó el tiempo para aprobar'),
  expired: say('Ready for a refund', 'Listo para reembolsar'), paid: say('Paid', 'Pagado'), refunded: say('Refunded', 'Reembolsado'),
})[status]
function headline({ milestones, token }) {
  const total = money(milestones.reduce((sum, { amount }) => sum + amount, 0), token)
  const paid = milestones.filter(({ status }) => status === 'paid').length
  return `${total} · ${milestones.length > 1 && paid && paid < milestones.length ? say(`${paid} of ${milestones.length} paid`, `${paid} de ${milestones.length} pagados`)
    : statusName((milestones.find(({ status }) => status === 'open') ?? milestones[milestones.length - 1]).status)}`
}
const money = (amount, token) => `${(amount / 1e7).toLocaleString(say('en', 'es'), { maximumFractionDigits: 7 })} ${TOKENS[token] ?? say('of an unknown token', 'de un token desconocido')}`
/** A deadline is the end of a day where the payer lives, and Gmail does not say where. Half a day before, it is still that day in UTC. */
const day = seconds => new Date((seconds - 43200) * 1000).toLocaleDateString(say('en', 'es'), { month: 'long', day: 'numeric', timeZone: 'UTC' })

/** The private part of a link: names, addresses and subjects. The same format as web/src/details.ts. */
function unpack(packed) {
  try {
    const bytes = Utilities.base64DecodeWebSafe(packed + '='.repeat((4 - packed.length % 4) % 4))
    const [name, , subjects, [approver], receiver] = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'))
    return { name: String(name), subjects: subjects.map(String), approver: String(approver).toLowerCase(), receiver: receiver?.[0].toLowerCase() }
  } catch (reason) {
    return undefined
  }
}

/** Asks for several escrows at once: Stellar says how they are, and the mailbox if their links are true. */
function lookUp(list) {
  if (!list.length) return []
  const answers = UrlFetchApp.fetchAll(list.flatMap(({ id, packed }) => [
    { url: `${SERVER}/escrows/${id}`, method: 'post', contentType: 'text/plain', payload: packed, muteHttpExceptions: true },
    { url: RPC, method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: { transaction: questionAbout(id) } }) },
  ]))
  return list.map((_, i) => {
    try {
      const [mailbox, stellar] = answers.slice(i * 2)
      const code = mailbox.getResponseCode()
      if (code !== 200) return { genuine: code === 422 ? false : undefined, milestones: [] }
      const { escrow: { token, milestones }, outcomes, wallet } = readValue(Utilities.base64Decode(JSON.parse(stellar.getContentText()).result.results[0].xdr))
      const now = Date.now() / 1000
      return {
        genuine: true, progress: JSON.parse(mailbox.getContentText()), token, wallet,
        milestones: milestones.map(({ amount, email_by, refund_from }, i) => ({
          amount, email_by, status: ['', 'paid', 'refunded'][outcomes[i].status] || (now >= refund_from ? 'expired' : now >= email_by ? 'late' : 'open'),
        })),
      }
    } catch (reason) {
      return undefined
    }
  }).map(state => state?.milestones.length || state?.genuine === false ? state : undefined)
}

// ---- Stellar, without its SDK ---------------------------------------------

function questionAbout(id) {
  const bytes = Utilities.base64Decode(QUESTION)
  for (let i = 0; i < 32; i++) bytes[ID_AT + i] = parseInt(id.substr(i * 2, 2), 16) << 24 >> 24
  return Utilities.base64Encode(bytes)
}
/** Reads the XDR of a value of a contract: only the kinds that an escrow has. */
function readValue(bytes) {
  let at = 0
  const number = () => { let all = 0; for (let i = 0; i < 4; i++) all = all * 256 + (bytes[at++] & 255); return all }
  const long = () => number() * 2 ** 32 + number()
  const take = length => { const part = bytes.slice(at, at + length); at += Math.ceil(length / 4) * 4; return part }
  const hex = length => take(length).map(byte => (byte & 255).toString(16).padStart(2, '0')).join('')
  const many = read => { number(); return Array.from({ length: number() }, read) }
  const value = () => {
    const kind = number()
    switch (kind) {
      case 1: return undefined
      case 3: return number()
      case 5: return long()
      case 10: return long() * 2 ** 64 + long()
      case 11: return hex(32)
      case 13: return hex(number())
      case 15: return String.fromCharCode(...take(number()))
      case 16: return many(value)
      case 17: return Object.fromEntries(many(() => [value(), value()]))
      case 18: return number() ? hex(32) : (number(), hex(32))
      default: throw new Error(`Unexpected value ${kind}`)
    }
  }
  return value()
}

// ---- What this person opened ----------------------------------------------

/** Only this person can read it. A property holds up to 9 KB. */
const deposits = () => JSON.parse(PropertiesService.getUserProperties().getProperty('deposits') ?? '[]')
function remember(deposit) {
  const list = [deposit, ...deposits().filter(({ id }) => id !== deposit.id)].slice(0, 6)
  while (list.length > 1 && JSON.stringify(list).length > 8500) list.pop()
  PropertiesService.getUserProperties().setProperty('deposits', JSON.stringify(list))
}

// ---- Cards ----------------------------------------------------------------

const card = (title, subtitle = '') => CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle(title).setSubtitle(subtitle))
const section = (title = '') => title ? CardService.newCardSection().setHeader(title) : CardService.newCardSection()
const text = words => CardService.newTextParagraph().setText(escapeHtml(words))
const row = (words, above, below = '') => {
  const widget = CardService.newDecoratedText().setTopLabel(above).setText(escapeHtml(words)).setWrapText(true)
  return below ? widget.setBottomLabel(below) : widget
}
const action = (name, parameters = {}) => CardService.newAction().setFunctionName(name).setParameters(parameters)
const button = (words, quiet = false) => {
  const widget = CardService.newTextButton().setText(words)
  return quiet ? widget : widget.setTextButtonStyle(CardService.TextButtonStyle.FILLED).setBackgroundColor('#174ebf')
}
const link = (words, url, quiet) => button(words, quiet).setOpenLink(CardService.newOpenLink().setUrl(url))
const refresh = parameters => button(say('Refresh', 'Actualizar'), true).setOnClickAction(action('onRefresh', parameters))
const show = next => CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().pushCard(next)).build()
