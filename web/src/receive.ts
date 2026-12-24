import { samples } from './claims'
import { copyButton, emailDrop, get, message, shortKey } from './dom'
import { t, translate } from './i18n'
import { decodeWords, keyHash, keysOf, LINK_SUBJECT, linkedWallet, nullifierOf, readEmail, SIMULATED, simulateEmail } from './mail'
import { proveEmail, setWorking, step, working } from './proving'
import { checkLink, Failure, failureOf, feeAccount, hasTestWallet, isAccount, isAddress, linkWallet, testWallet } from './stellar'

// For someone who will get paid: choose the wallet of an email address, once.
const wallet = get<HTMLInputElement>('#wallet')
const choose = get('#choose')
const steps = get('#linking ol')
const result = get('#receive-result')
const next = get<HTMLAnchorElement>('#linked')
const link = get<HTMLInputElement>('#link')
/** The payment that brought them here, to go back to it. */
let payment = ''

const subject = () => LINK_SUBJECT + wallet.value.trim()
function update() {
  const ready = isAddress(wallet.value.trim())
  get('#link-subject').textContent = ready ? subject() : `${LINK_SUBJECT}____`
  get<HTMLButtonElement>('#copy-subject').disabled = !ready
  const write = get<HTMLAnchorElement>('#write')
  write.hidden = !ready
  write.href = `mailto:?subject=${encodeURIComponent(subject())}`
}

export async function openReceive(id = '') {
  payment = /^[0-9a-f]{64}$/.test(id) ? id : ''
  if (!working()) result.hidden = next.hidden = true
  if (hasTestWallet() && !wallet.value) wallet.value = (await testWallet()).address
  update()
}
wallet.addEventListener('input', () => {
  get('#wallet-error').textContent = ''
  update()
})

const useTest = get<HTMLButtonElement>('#use-test-wallet')
async function fillTest() {
  useTest.disabled = true
  get('#wallet-error').textContent = ''
  try {
    wallet.value = (await testWallet()).address
    update()
  } catch {
    get('#wallet-error').textContent = t('Could not create a test address. Check your connection and try again.')
  }
  useTest.disabled = false
}
useTest.addEventListener('click', fillTest)
copyButton(get<HTMLButtonElement>('#copy-subject'), subject)

function show(busy: boolean) {
  setWorking(busy ? 'link' : undefined)
  choose.hidden = busy
  get('#linking').hidden = !busy
}

async function choice(raw: Uint8Array) {
  if (working()) return message(result, 'warning', t('Not linked yet'), t('Wait until the other proof finishes.'))
  result.hidden = next.hidden = true
  step(steps, 0)
  show(true)
  try {
    const signed = await readEmail(raw)
    const { sender, keyName } = signed
    // The email decides, not the form: whoever got it can finish this for its owner.
    const chosen = linkedWallet(signed.subject)
    if (!chosen || !isAddress(chosen)) throw new Error(t('Its subject is “{actual}”. It has to be exactly the one in step 2.', { actual: decodeWords(signed.subject) }))
    const key_hash = keyHash(signed.modulus)
    // Payers only have the address, so its key must be one that they can find.
    if (!(await keysOf(sender)).some(({ hash }) => hash === key_hash)) {
      throw new Error(t('{signer} signed this email, and payers cannot find that key from {email} alone. Give them your Stellar address instead.', { signer: keyName.split('._domainkey.')[1], email: sender }))
    }
    if (!(await isAccount(chosen))) throw new Error(t('{wallet} has no account on Testnet. It needs one before it can get paid.', { wallet: shortKey(chosen) }))
    const link = { email: sender, key_hash, wallet: chosen }
    await checkLink(link, { nullifier: nullifierOf(signed.signature), date: signed.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})
    const { shown, proof } = await proveEmail(signed, chosen, steps)
    await linkWallet(link, shown, proof, await fees)
    show(false)
    message(result, 'success', t('{email} can get paid', { email: sender.toLowerCase() }),
      t('What people send to this email goes to {wallet}. To change it, send another email.', { wallet: shortKey(chosen) }))
    next.hidden = !payment
    next.href = `#/p/${payment}`
    result.scrollIntoView({ block: 'nearest' })
  } catch (reason) {
    show(false)
    const failure = failureOf(reason)
    message(result, 'warning', t('Not linked yet'),
      failure === Failure.EmailTooEarly ? t('A more recent email already chose the wallet of this address.')
        : failure === Failure.EmailTooLate ? t('The date of this email is in the future. Check the clock of the computer that sent it.')
          : reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message) ? translate(reason.message)
            : t('Stellar Testnet did not answer. Nothing was spent: try again.'))
  }
}
emailDrop(get<HTMLButtonElement>('#choice'), get<HTMLInputElement>('#choice-file'), choice)
get('#simulate-choice').addEventListener('click', async () => {
  if (!isAddress(wallet.value.trim())) await fillTest()
  if (isAddress(wallet.value.trim())) choice(await simulateEmail(subject(), 0n, SIMULATED.receiver))
})

get('#open-link').addEventListener('submit', event => {
  event.preventDefault()
  const id = link.value.match(/[0-9a-f]{64}/)?.[0]
  get('#link-error').textContent = id ? '' : t('This is not a payment link. Ask the payer to copy it again.')
  if (id) location.hash = `#/p/${id}`
  else link.focus()
})
