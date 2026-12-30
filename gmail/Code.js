// Postpaid inside Gmail: a Google Workspace add-on in one file, to paste in
// script.google.com. Each person of an escrow does their part without leaving
// their inbox:
// - Whoever pays opens a deposit for the person who wrote the open email.
// - Whoever receives puts a request for a deposit in the email they are writing.
// - Whoever approves sees the money and gets the approval email already written.
// - Next to an email from someone, their payments, what they delivered and how
//   each one is going. Whoever pays can remind the person who has to act.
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
  const list = section(say('Your deposits', 'Tus depósitos'))
  rowsFor(known).forEach(widget => list.addWidget(widget))
  list.addWidget(known.length ? refresh() : text(say('The ones that you open from an email will be here.', 'Aquí quedan los que abras desde un correo.')))
  // Whoever pays gets no email from Postpaid, so they bring the link of their page once.
  const add = section().addWidget(CardService.newTextInput().setFieldName('link').setTitle(say('Link of your deposit or follow-up', 'Enlace de tu depósito o seguimiento')))
    .addWidget(button(say('Keep it here', 'Tenerlo aquí'), true).setOnClickAction(action('onAdd')))
  return card('Postpaid', say('Escrow released by email', 'Depósitos en garantía que se liberan con un correo'))
    .addSection(section().addWidget(text(say('Open an email to deposit for the person who wrote it, or to approve a payment.', 'Abre un correo para depositar para quien lo escribió, o para aprobar un pago.')))
      .addWidget(link(say('New deposit', 'Nuevo depósito'), `${APP}/#/new`)))
    .addSection(list).addSection(add).build()
}
function onAdd(event) {
  const found = linkIn(event.formInput?.link ?? '')
  return show(found ? about(found, event) : card('Postpaid').addSection(section().addWidget(text(say('That is not a whole link of Postpaid. Copy it from the address bar of its page.', 'Ese no es un enlace completo de Postpaid. Cópialo de la barra de direcciones de su página.')))).build())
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
  const news = deposit ? about(JSON.parse(deposit), event) : onHome()
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(news)).build()
}
/** Postpaid writes again to whoever has to do something, in the thread that they already have. */
function onRemind(event) {
  const { deposit, who } = event.parameters
  const { book } = read(JSON.parse(deposit))
  const [answer] = UrlFetchApp.fetchAll([{ url: `${SERVER}/groups/reminders`, method: 'post', contentType: 'text/plain', payload: `${who}\n${book}`, muteHttpExceptions: true }])
  const words = answer.getResponseCode() === 202 ? say('Reminder sent', 'Recordatorio enviado') : say('Postpaid could not write to them now', 'Postpaid no pudo escribirle ahora')
  return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(words))
    .setNavigation(CardService.newNavigation().updateCard(about(JSON.parse(deposit), event))).build()
}
function onDeposit(event) { return show(about(JSON.parse(event.parameters.deposit), event)) }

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
/** How the receiver delivers: an email of theirs, with what they did and their files. */
function onDeliver({ gmail, parameters: { name, part } }) {
  GmailApp.setCurrentMessageAccessToken(gmail.accessToken)
  const subject = `${say('Delivered', 'Entregado')}: ${name}${part ? say(`, milestone ${part}`, `, hito ${part}`) : ''}`
  return CardService.newComposeActionResponseBuilder().setGmailDraft(GmailApp.createDraft(MAILBOX, subject, say(`“${name}” is done.`, `“${name}” está listo.`))).build()
}

// ---- The open email -------------------------------------------------------

function openMessage({ gmail }) {
  GmailApp.setCurrentMessageAccessToken(gmail.accessToken)
  return GmailApp.getMessageById(gmail.messageId)
}
const addressIn = header => (/<([^>]+)>/.exec(header)?.[1] ?? header.split(',')[0]).trim().toLowerCase()

/** The link of an escrow in a text, or of a list of them: its id, and the private part that only its people have. */
function linkIn(content) {
  const [, view, id, packed] = /postpaid-stellar\.vercel\.app\/#\/(escrow|approve|deposit)\/([0-9a-f]{64})\/([\w-]+)/.exec(content) ?? []
  if (id) return { view, id, packed }
  const [, page, group, list] = /postpaid-stellar\.vercel\.app\/#\/(follow-up|approvals)\/([0-9a-f]{16})\/([\w-]+\.[\w-]+)/.exec(content) ?? []
  return group && unpackList(list)?.people[0]?.id.startsWith(group) ? (rememberList(page, group, list), { view: page, group }) : undefined
}
/** One escrow, or a list when nobody in it is chosen. */
const about = (deposit, event) => deposit.group && deposit.index === undefined ? aboutList(deposit) : aboutDeposit(deposit, event)

function aboutMessage(event) {
  const message = openMessage(event)
  const found = linkIn(message.getBody()) ?? linkIn(message.getPlainBody())
  if (found) return about(found, event)
  const from = addressIn(message.getFrom())
  return aboutPerson(from === myAddress() ? addressIn(message.getTo()) : from)
}

/** For an email that has no link: what this person is waiting for, and a way to start something new. */
function aboutPerson(person) {
  const theirs = deposits().flatMap(known => {
    const { details, list } = read(known)
    if (list && list.approver !== person) return list.people.flatMap(({ receiver }, index) => receiver === person ? [{ ...known, index }] : [])
    return list || [details?.receiver, details?.approver].includes(person) ? [known] : []
  })
  const payments = section(say('Their payments', 'Sus pagos'))
  rowsFor(theirs).forEach(widget => payments.addWidget(widget))
  const pay = section(say('You pay', 'Tú pagas'))
    .addWidget(text(say(`Deposit now. ${person} gets the money when the approval email is sent.`, `Deposita ahora. ${person} recibe el dinero cuando se envíe el correo que aprueba.`)))
    .addWidget(link(say('Deposit for this person', 'Depositar para esta persona'), requestLink({ receiver: person })))
  const start = card(person, say('Money in escrow, released by an email', 'Dinero en garantía, que se libera con un correo'))
  if (theirs.length) start.addSection(payments)
  return requestFields(start.addSection(pay),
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

/**
 * What a link says. The one of a list is long, so it is kept apart and people go by their number.
 * The book is how the mailbox reads a link: one escrow, or a whole list.
 */
function read(deposit) {
  const { view, id, packed, group, index } = deposit
  if (!group) return { ...deposit, details: unpack(packed), book: `${id}/${packed}`, path: `${view}/${id}/${packed}` }
  const link = listLink(group)
  const list = unpackList(link)
  return { ...deposit, list, details: list?.people[index], id: list?.people[index]?.id, book: link, path: `${view}/${group}/${link}` }
}
const problemWith = state => state?.genuine === false
  ? say('This link is not about that escrow. Do not approve anything from here.', 'Este enlace no es de ese depósito. No apruebes nada desde aquí.')
  : !state?.genuine ? say('Postpaid could not be reached. Try again in a moment.', 'Postpaid no respondió. Prueba otra vez en un momento.') : ''
const open = path => link(say('Open in Postpaid', 'Abrir en Postpaid'), `${APP}/#/${path}`, true)

/** Some escrows in one line each. A list only says how many people it has. */
function rowsFor(known) {
  const found = known.map(read)
  const states = lookUp(found.filter(({ details }) => details))
  return found.map(({ view, id, packed, group, index, list, details, title }) => {
    const state = details && states.shift()
    const above = details ? state?.genuine ? headline(state) : say('Stellar did not answer', 'Stellar no respondió') : list ? say(`${list.people.length} people`, `${list.people.length} personas`) : ''
    return row(details?.name ?? title, above).setOnClickAction(action('onDeposit', { deposit: JSON.stringify(group ? { view, group, index } : { view, id, packed, title }) }))
  })
}

const ORDER = ['expired', 'delivered', 'open', 'late', 'paid', 'refunded']
/** Everyone in a list, first the ones who wait for something. */
function aboutList({ view, group }) {
  const { list, path } = read({ view, group })
  if (!list) return card('Postpaid').addSection(section().addWidget(text(problemWith({ genuine: false })))).build()
  const people = list.people.map((_, index) => read({ view, group, index }))
  const states = lookUp(people)
  const problem = problemWith(states.find(state => state?.genuine === false) ?? states.find(Boolean))
  if (problem) return card(list.name).addSection(section().addWidget(text(problem)).addWidget(open(path))).build()
  const nextOf = state => state ? ORDER.find(wanted => state.milestones.some(({ status, delivered }) => (delivered ? 'delivered' : status) === wanted)) : 'open'
  const everyone = section()
  if (list.approver === myAddress()) everyone.addWidget(text(say('You approve each one with its own email.', 'Tú apruebas cada uno con su propio correo.')))
  people.map(({ index, details }) => ({ index, details, state: states[index] })).sort((a, b) => ORDER.indexOf(nextOf(a.state)) - ORDER.indexOf(nextOf(b.state)) || a.index - b.index)
    .forEach(({ index, details, state }) => everyone.addWidget(row(details.person, state ? headline(state) : say('Stellar did not answer', 'Stellar no respondió'), details.name)
      .setOnClickAction(action('onDeposit', { deposit: JSON.stringify({ view, group, index }) }))))
  const paid = states.filter(state => state?.milestones.every(({ status }) => status === 'paid')).length
  return card(list.name, say(`${paid} of ${people.length} people paid`, `${paid} de ${people.length} personas con su pago`)).addSection(everyone)
    .addSection(section().addWidget(CardService.newButtonSet().addButton(open(path)).addButton(refresh({ deposit: JSON.stringify({ view, group }) })))).build()
}

function aboutDeposit(deposit, { gmail }) {
  const { view, id, packed, group, index, details, book, path } = read(deposit)
  const [state] = details ? lookUp([{ id, index, book }]) : [{ genuine: false }]
  const me = myAddress()
  const page = open(!group && details?.receiver === me && details.approver !== me ? `escrow/${id}/${packed}` : path)
  const problem = problemWith(state)
  if (problem) return card('Postpaid').addSection(section().addWidget(text(problem)).addWidget(page)).build()

  const { name, subjects, approver, receiver } = details
  if (!group) remember({ view, id, packed, title: name })
  const people = section()
    .addWidget(row(approver === me ? say('You', 'Tú') : approver, say('Approves', 'Aprueba')))
    .addWidget(row(!receiver ? say('A Stellar wallet', 'Una billetera de Stellar') : receiver === me ? say('You', 'Tú') : receiver, say('Receives', 'Recibe')))
  const parts = section()
  state.milestones.forEach((milestone, i) => {
    const { amount, status, email_by, delivered } = milestone
    parts.addWidget(row(money(amount, state.token), `${statusName(delivered ? 'delivered' : status)}${status === 'open' ? say(`, until ${day(email_by)}`, `, hasta el ${day(email_by)}`) : ''}`, subjects[i]))
    const working = /queued|proving/.test(state.progress[i]?.state)
    if (working) parts.addWidget(text(say('Postpaid got the email and is proving it. It usually takes less than a minute.', 'Postpaid recibió el correo y lo está probando. Suele tardar menos de un minuto.')))
    // A subject with accents travels encoded, and Gmail could encode it in another way.
    else if (status === 'open' && approver === me && /^[\x20-\x7e]+$/.test(subjects[i]) && !subjects[i].includes('=?')) {
      const label = say(`Approve ${money(amount, state.token)}`, `Aprobar ${money(amount, state.token)}`)
      // Gmail only lets the panel write next to an open email. Without one, the page of the approver does it.
      parts.addWidget(!gmail?.accessToken ? link(label, `${APP}/#/${group ? path : `approve/${id}/${packed}`}`)
        : button(label).setComposeAction(action('onApprove', { name, subject: subjects[i], receiver: receiver ?? '' }), CardService.ComposedEmailType.STANDALONE_AS_DRAFT))
    }
  })
  const isOpen = state.milestones.some(({ status }) => status === 'open')
  const next = isOpen && approver === me ? say('The email opens already written. Send it without changing the subject.', 'El correo se abre ya escrito. Envíalo sin cambiar el asunto.')
    : isOpen && receiver === me && !state.wallet ? say('Choose where you want the money. It only takes your fingerprint.', 'Elige dónde quieres el dinero. Solo necesitas tu huella.')
      : isOpen && receiver && !state.wallet && /deposit|follow-up/.test(view) ? say(`${receiver} has to choose a wallet.`, `${receiver} tiene que elegir su billetera.`)
        : isOpen && view !== 'escrow' ? say(`Only an email from ${approver} approves it.`, `Solo lo aprueba un correo de ${approver}.`) : ''
  if (next) parts.addWidget(text(next))
  const same = JSON.stringify(group ? { view, group, index } : { view, id, packed })
  // Whoever pays reminds the person who has to act, and whoever delivered the one who approves. Once a day.
  const isPaying = /deposit|follow-up/.test(view) && receiver !== me, isWaiting = state.milestones.some(({ delivered }) => delivered) && receiver === me
  const who = receiver && !state.wallet ? 'receiver' : 'approver'
  if (isOpen && (isPaying || isWaiting && who === 'approver') && { receiver, approver }[who] !== me && canRemind(state.letters[who])) {
    parts.addWidget(button(say('Remind them', 'Recordárselo'), true).setOnClickAction(action('onRemind', { deposit: same, who: who === 'approver' ? who : String(index ?? 0) })))
  }
  if (isOpen && receiver === me && state.wallet && gmail?.accessToken) {
    if (!isWaiting) parts.addWidget(text(say('When you finish, say what you did and attach your files.', 'Cuando termines, cuenta qué hiciste y adjunta tus archivos.')))
    const part = subjects.length > 1 ? String(state.milestones.findIndex(({ status }) => status === 'open') + 1) : ''
    parts.addWidget(button(isWaiting ? say('Deliver something else', 'Entregar algo más') : say('Deliver the job', 'Entregar el trabajo'), isWaiting).setComposeAction(action('onDeliver', { name, part }), CardService.ComposedEmailType.STANDALONE_AS_DRAFT))
  }
  const built = card(name, headline(state)).addSection(parts)
  const delivered = state.milestones.some(({ delivered }) => delivered) ? deliveredIn(book, index, state, receiver) : undefined
  return (delivered ? built.addSection(delivered) : built).addSection(people).addSection(section().addWidget(CardService.newButtonSet().addButton(page).addButton(refresh({ deposit: same })))).build()
}
/** Not before they got their link, and once a day. */
const canRemind = letters => letters.length === 1 || letters.length > 1 && Date.now() - letters[letters.length - 1] > 86400000

/** What the receiver delivered and nobody approved yet. Postpaid only keeps emails of their own. */
function deliveredIn(book, index, { milestones }, receiver) {
  const [answer] = UrlFetchApp.fetchAll([{ url: `${SERVER}/groups/deliveries`, method: 'post', contentType: 'text/plain', payload: book, muteHttpExceptions: true }])
  const all = answer.getResponseCode() === 200 ? JSON.parse(answer.getContentText()).people[index ?? 0] : []
  const found = section(say('Delivered', 'Entregado'))
  if (!all.length) return found.addWidget(text(say('Open it in Postpaid to see it.', 'Ábrelo en Postpaid para verlo.')))
  milestones.forEach(({ delivered }, i) => {
    const last = delivered && all.filter(({ milestone }) => milestone === i).pop()
    if (!last) return
    const { content: { note, files }, at } = last
    const [place] = note.match(/https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]]/) ?? []
    const moment = new Date(at * 1000).toLocaleDateString(say('en', 'es'), { month: 'long', day: 'numeric' })
    found.addWidget(row(note || files.map(({ name }) => name).join(', '), `${milestones.length > 1 ? say(`Milestone ${i + 1}, `, `Hito ${i + 1}, `) : ''}${moment}`, say(`Signed by ${receiver}`, `Lo firmó ${receiver}`)))
    if (note && files.length) found.addWidget(row(files.map(({ name }) => name).join(', '), say('Files', 'Archivos')))
    if (place) found.addWidget(link(say('Open what they delivered', 'Abrir lo que entregó'), place, true))
  })
  return found
}

const statusName = status => ({
  open: say('Waiting for the email', 'Espera el correo'), delivered: say('Delivered, to approve', 'Entregado, falta aprobar'), late: say('The time to approve is over', 'Se acabó el tiempo para aprobar'),
  expired: say('Ready for a refund', 'Listo para reembolsar'), paid: say('Paid', 'Pagado'), refunded: say('Refunded', 'Reembolsado'),
})[status]
function headline({ milestones, token }) {
  const total = money(milestones.reduce((sum, { amount }) => sum + amount, 0), token)
  const paid = milestones.filter(({ status }) => status === 'paid').length
  return `${total} · ${milestones.some(({ delivered }) => delivered) ? statusName('delivered') : milestones.length > 1 && paid && paid < milestones.length ? say(`${paid} of ${milestones.length} paid`, `${paid} de ${milestones.length} pagados`)
    : statusName((milestones.find(({ status }) => status === 'open') ?? milestones[milestones.length - 1]).status)}`
}
const money = (amount, token) => `${(amount / 1e7).toLocaleString(say('en', 'es'), { maximumFractionDigits: 7 })} ${TOKENS[token] ?? say('of an unknown token', 'de un token desconocido')}`
/** A deadline is the end of a day where the payer lives, and Gmail does not say where. Half a day before, it is still that day in UTC. */
const day = seconds => new Date((seconds - 43200) * 1000).toLocaleDateString(say('en', 'es'), { month: 'long', day: 'numeric', timeZone: 'UTC' })

const bytesIn = packed => Utilities.base64DecodeWebSafe(packed + '='.repeat((4 - packed.length % 4) % 4))
const valuesIn = packed => JSON.parse(Utilities.newBlob(bytesIn(packed)).getDataAsString('UTF-8'))
/** The private part of a link: names, addresses and subjects. The same format as web/src/details.ts. */
function unpack(packed) {
  try {
    const [name, , subjects, [approver], receiver] = valuesIn(packed)
    return { name: String(name), subjects: subjects.map(String), approver: String(approver).toLowerCase(), receiver: receiver?.[0].toLowerCase() }
  } catch (reason) {
    return undefined
  }
}

/** The private part of the link of a list. The same format as web/src/group.ts. */
function unpackList(packed) {
  try {
    const [ids, rest] = packed.split('.')
    const all = bytesIn(ids).map(byte => (byte & 255).toString(16).padStart(2, '0')).join('')
    const [name, , reference, [approver], milestones, people] = valuesIn(rest)
    if (!people.length || all.length !== people.length * 64) return undefined
    return {
      name: String(name), approver: String(approver).toLowerCase(),
      people: people.map(([person, email, job], i) => ({
        id: all.slice(i * 64, (i + 1) * 64), person: String(person), name: String(job || name), approver: String(approver).toLowerCase(), receiver: String(email).toLowerCase(),
        subjects: milestones === 1 ? [`${reference}-${i + 1}`] : Array.from({ length: milestones }, (_, part) => `${reference}-${i + 1}-${part + 1}`),
      })),
    }
  } catch (reason) {
    return undefined
  }
}

/** Asks for several escrows at once: Stellar says how they are, and the mailbox if their links are true. */
function lookUp(list) {
  if (!list.length) return []
  // The people of a list share one link.
  const books = [...new Set(list.map(({ book }) => book))]
  const answers = UrlFetchApp.fetchAll([
    ...books.map(book => ({ url: `${SERVER}/groups`, method: 'post', contentType: 'text/plain', payload: book, muteHttpExceptions: true })),
    ...list.map(({ id }) => ({ url: RPC, method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: { transaction: questionAbout(id) } }) })),
  ])
  return list.map(({ book, index = 0 }, i) => {
    try {
      const mailbox = answers[books.indexOf(book)], stellar = answers[books.length + i]
      const code = mailbox.getResponseCode()
      if (code !== 200) return { genuine: code === 422 ? false : undefined, milestones: [] }
      const { escrow: { token, milestones }, outcomes, wallet } = readValue(Utilities.base64Decode(JSON.parse(stellar.getContentText()).result.results[0].xdr))
      const now = Date.now() / 1000
      const { people, approver } = JSON.parse(mailbox.getContentText())
      const { progress, letters, handed } = people[index]
      return {
        genuine: true, progress, letters: { receiver: letters, approver }, token, wallet,
        milestones: milestones.map(({ amount, email_by, refund_from }, i) => {
          const status = ['', 'paid', 'refunded'][outcomes[i].status] || (now >= refund_from ? 'expired' : now >= email_by ? 'late' : 'open')
          return { amount, email_by, status, delivered: status === 'open' && handed.some(({ milestone }) => milestone === i) }
        }),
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
const kept = () => PropertiesService.getUserProperties()
const deposits = () => JSON.parse(kept().getProperty('deposits') ?? '[]')
function remember(deposit) {
  const is = other => (other.group ?? other.id) === (deposit.group ?? deposit.id)
  const before = deposits().filter(other => !is(other))
  const list = [deposit, ...before].slice(0, 6)
  while (list.length > 1 && JSON.stringify(list).length > 8500) list.pop()
  kept().setProperty('deposits', JSON.stringify(list))
  for (const { group } of before.slice(list.length - 1)) if (group) PIECES.forEach(piece => kept().deleteProperty(`${group}:${piece}`))
}
/** The link of a list can be longer than a property. */
const PIECES = [0, 1]
const PIECE = 8000
const listLink = group => PIECES.map(piece => kept().getProperty(`${group}:${piece}`) ?? '').join('')
function rememberList(view, group, packed) {
  PIECES.forEach(piece => kept().setProperty(`${group}:${piece}`, packed.slice(piece * PIECE, (piece + 1) * PIECE)))
  remember({ view, group, title: unpackList(packed).name })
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
