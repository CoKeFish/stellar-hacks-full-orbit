import { copyButton, get, message } from './dom'
import { t } from './i18n'
import { hasTestWallet, testWallet } from './stellar'

// For someone who will get paid: open a link, or get an address to share.
const address = get<HTMLInputElement>('#address')
const create = get<HTMLButtonElement>('#create-address')
const link = get<HTMLInputElement>('#link')

async function show() {
  address.value = (await testWallet()).address
  get('#no-address').hidden = true
  get('#with-address').hidden = false
}
export async function openReceive() {
  get('#receive-result').hidden = true
  if (hasTestWallet()) await show()
}

create.addEventListener('click', async () => {
  create.disabled = true
  get('#create-address span').textContent = t('Creating it…')
  get('#receive-result').hidden = true
  try {
    await show()
    get('#copy-address').focus()
  } catch {
    message(get('#receive-result'), 'warning', t('No address yet'), t('Stellar Testnet did not answer. Try again.'))
  }
  create.disabled = false
  get('#create-address span').textContent = t('Create a test address')
})
copyButton(get<HTMLButtonElement>('#copy-address'), () => address.value)

get('#open-link').addEventListener('submit', event => {
  event.preventDefault()
  const id = link.value.match(/[0-9a-f]{64}/)?.[0]
  get('#link-error').textContent = id ? '' : t('This is not a payment link. Ask the payer to copy it again.')
  if (id) location.hash = `#/p/${id}`
  else link.focus()
})
