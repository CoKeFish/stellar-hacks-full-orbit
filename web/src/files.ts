import { serviceOf } from './compose'
import { get } from './dom'
import { localize } from './i18n'

// Emails come in as files, and each mail service hides its download elsewhere.

function fill(root: HTMLElement, template: string) {
  const copy = get<HTMLTemplateElement>(template).content.cloneNode(true) as DocumentFragment
  localize(copy)
  root.append(copy)
}
for (const root of document.querySelectorAll<HTMLElement>('.with-file')) fill(root, '#email-file')
for (const root of document.querySelectorAll<HTMLElement>('.file-help')) fill(root, '#file-help')

/** Explains the download for the mail service of an address, or for all of them. */
export function showFileHelp(root: HTMLElement, email?: string) {
  const service = serviceOf(email)
  for (const item of root.querySelectorAll<HTMLElement>('[data-service]')) item.hidden = !!service && item.dataset.service !== service
}
