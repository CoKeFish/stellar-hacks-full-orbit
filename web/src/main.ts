import { checkRecord, contract, explorer, payout, readEmail, samples, verifyProof, type Claim, type EmailPreview } from './claims'

function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`Missing element ${selector}`)
  return element
}

const verify = get<HTMLButtonElement>('#verify')
const transaction = get<HTMLAnchorElement>('#transaction')
const reset = get<HTMLButtonElement>('#reset')
const result = get('.result')
const file = get<HTMLInputElement>('#file')
const error = get('#file-error')
const picker = get<HTMLDialogElement>('#picker')
const choose = get<HTMLButtonElement>('#choose')
let current: Claim | undefined
let pending: AbortController | undefined

for (const link of document.querySelectorAll<HTMLAnchorElement>('.contract-link')) {
  link.href = `${explorer}/contract/${contract}`
}

function download(link: HTMLAnchorElement, sample: Claim) {
  link.href = 'data:message/rfc822;charset=utf-8,' + encodeURIComponent(sample.raw)
  link.download = sample.kind + '.eml'
}

// Keep the signed date in a single piece on narrow screens.
function showSubject(target: HTMLElement, subject: string) {
  const date = subject.match(/\d{4}-\d{2}-\d{2}/)
  if (!date || date.index === undefined) {
    target.textContent = subject
    return
  }
  const time = document.createElement('time')
  time.dateTime = time.textContent = date[0]
  target.replaceChildren(subject.slice(0, date.index), time, subject.slice(date.index + date[0].length))
}

function showDetail(open: boolean) {
  pending?.abort()
  result.hidden = transaction.hidden = true
  error.textContent = ''
  get('.letter').setAttribute('aria-labelledby', open ? 'subject' : 'start-title')
  get('#start').hidden = open
  get('#detail').hidden = get('#more').hidden = get('.separator').hidden = !open
  get('#example-notice').hidden = true
}

function select(email: EmailPreview) {
  showDetail(true)
  get('#sender').textContent = email.sender
  get('#email').textContent = email.email
  showSubject(get('#subject span'), email.subject)
  get<HTMLDetailsElement>('#original details').open = false

  // Local header previews never inherit a claim or transaction.
  current = 'claim' in email ? email : undefined
  verify.hidden = get('.original').hidden = !current
  get('#preview').hidden = !!current
  if (!current) {
    get('#preview').textContent = 'Preview only. No saved proof matches this email. The sender and subject are unverified.'
    get('#subject').focus()
    return
  }

  const sample = current
  get('#example-notice').hidden = false
  get('#subject').focus({ preventScroll: true })
  const [headers, body] = sample.raw.split('\r\n\r\n')
  get('#from').textContent = `${sample.sender} <${sample.email}>`
  get('#to').textContent = headers.match(/^To: (.+)$/m)?.[1] ?? ''
  showSubject(get('#full-subject'), sample.subject)
  get('#headers').textContent = headers
  get('#body').textContent = body
  download(get('#download'), sample)

  transaction.href = `${explorer}/tx/${sample.transaction}`
  verify.disabled = false
  get('#verify span').textContent = 'Verify claim'
}

function message(state: 'checking' | 'success' | 'warning', title: string, text: string) {
  result.dataset.state = state
  get('#result-title').textContent = title
  get('#result-description').textContent = text
  result.querySelector('use')!.setAttribute('href', state === 'warning' ? '#alert' : '#check')
  result.hidden = false
}

// The action can move below the fold on a short phone after a status change.
function revealAction(action: HTMLElement) {
  if (document.activeElement !== document.body) return
  action.focus({ preventScroll: true })
  if (action.getBoundingClientRect().bottom > window.innerHeight - 12) {
    action.scrollIntoView({ block: 'nearest' })
  }
}

function retry(title: string, description: string) {
  message('warning', title, description)
  get('#verify span').textContent = 'Try again'
  verify.disabled = false
  revealAction(verify)
}

async function runVerification() {
  if (!current) return
  const sample = current
  const request = new AbortController()
  pending = request
  verify.disabled = true
  get('#verify span').textContent = 'Checking proof…'
  result.hidden = true
  try {
    const valid = await verifyProof(sample)
    if (request.signal.aborted) return
    if (!valid) {
      retry('Proof did not match', 'Check the subject or open an original sample email.')
      return
    }
  } catch {
    if (!request.signal.aborted) retry('Could not check the proof', 'Check your connection and try again.')
    return
  }

  get('#verify span').textContent = 'Checking Stellar…'
  message('checking', 'Proof verified locally', 'Looking up the original claim on Stellar Testnet.')
  try {
    const matched = await checkRecord(sample, request.signal)
    if (request.signal.aborted) return
    if (!matched) {
      retry('Transaction mismatch', 'The proof is valid, but the testnet record does not match this claim.')
      return
    }
    message('success', 'Claim paid on Stellar Testnet',
      `The holder received ${payout} test XLM in transaction ${sample.transaction.slice(0, 8)}…${sample.transaction.slice(-8)}.`)
    verify.hidden = true
    transaction.hidden = false
    revealAction(transaction)
  } catch {
    if (!request.signal.aborted) {
      retry('Proof verified locally', 'Stellar Testnet is unavailable. Try again to confirm the transaction.')
    }
  }
}

verify.addEventListener('click', runVerification)
reset.addEventListener('click', () => {
  showDetail(false)
  current = undefined
  for (const id of ['#sender', '#email', '#subject span']) get(id).textContent = ''
  get('#examples').focus()
})

for (const sample of Object.values(samples)) {
  const button = document.createElement('button')
  const sender = document.createElement('strong')
  sender.textContent = sample.sender
  const subject = document.createElement('span')
  showSubject(subject, sample.subject)
  button.append(sender, subject)
  button.addEventListener('click', () => {
    picker.close()
    select(sample)
  })
  get('#sample-list').append(button)
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-dialog]')) {
  const dialog = get<HTMLDialogElement>('#' + button.dataset.dialog)
  button.addEventListener('click', () => {
    error.textContent = ''
    dialog.showModal()
  })
  dialog.querySelector('.close')!.addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', event => {
    // Keyboard and file input clicks have synthetic coordinates (0, 0).
    if (event.target !== dialog || event.detail === 0) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  })
}

async function openFile(files: FileList | null) {
  if (!files?.length || choose.disabled) return
  if (files.length !== 1) {
    error.textContent = 'Choose one .eml file at a time.'
    return
  }
  choose.disabled = true
  error.textContent = ''
  try {
    const email = await readEmail(files[0])
    if (!get('#start').hidden) select(email)
  } catch (reason) {
    error.textContent = reason instanceof Error ? reason.message : 'Could not open this email.'
  } finally {
    choose.disabled = false
    file.value = ''
  }
}

choose.addEventListener('click', () => file.click())
file.addEventListener('change', () => openFile(file.files))
choose.addEventListener('dragover', event => {
  event.preventDefault()
  choose.classList.add('dragging')
})
choose.addEventListener('dragleave', () => choose.classList.remove('dragging'))
choose.addEventListener('drop', event => {
  event.preventDefault()
  choose.classList.remove('dragging')
  if (event.dataTransfer) openFile(event.dataTransfer.files)
})
