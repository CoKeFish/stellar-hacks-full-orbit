import { escrowLink, get } from './dom'
import { t } from './i18n'

// For someone who will get paid: everything happens in the link of the escrow.
const link = get<HTMLInputElement>('#link')
get('#open-link').addEventListener('submit', event => {
  event.preventDefault()
  const [, id, details] = link.value.match(/([0-9a-f]{64})\/([\w-]+)/) ?? []
  get('#link-error').textContent = id ? '' : t('This is not the whole link of an escrow. Ask the payer to copy it again.')
  if (id) location.hash = escrowLink(id, details)
  else link.focus()
})
