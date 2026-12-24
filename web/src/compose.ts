type Draft = { to?: string, subject: string, body?: string }

/**
 * A link that opens an email already written, so nobody has to copy a subject.
 * On a computer, the big mail services open in the browser of their users.
 * @param from who will send it, if it is known
 */
export function composeLink({ to = '', subject, body = '' }: Draft, from = '') {
  const host = from.split('@').pop()!.toLowerCase()
  const query = (fields: { [name: string]: string }) => Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
  if (!matchMedia('(pointer: coarse)').matches) {
    if (/^(gmail|googlemail)\.com$/.test(host)) return `https://mail.google.com/mail/?${query({ view: 'cm', fs: '1', authuser: from, to, su: subject, body })}`
    if (/^(outlook|hotmail|live|msn)\.com$/.test(host)) return `https://outlook.live.com/mail/0/deeplink/compose?${query({ to, subject, body })}`
  }
  return `mailto:${encodeURIComponent(to).replace('%40', '@')}?${query({ subject, body })}`
}

/** Turns a link into one that writes an email. A web page opens apart, so this one stays. */
export function showCompose(link: HTMLAnchorElement, draft: Draft, from?: string) {
  link.href = composeLink(draft, from)
  if (link.protocol === 'mailto:') link.removeAttribute('target')
  else link.target = '_blank'
  link.rel = 'noopener noreferrer'
}
