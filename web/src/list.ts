import { parseAmount, twoReadings } from './dom'
import { domainIn, MAX_PEOPLE } from './group'
import { t } from './i18n'
import { keysOf, type Key } from './mail'
import type { Currency } from './money'
import { isEmail, type Mailbox } from './people'

// Several people to pay, as someone copies them from a spreadsheet or writes
// them: one line for each, with a name, an email address, an amount and, if
// they want, what it is for.

export type Payee = Mailbox & { name: string; amount: bigint; job: string }
export const totalOf = (people: Payee[]) => people.reduce((sum, { amount }) => sum + amount, 0n)

/** The address says where the name ends and the amount starts, so any separator is good, also inside them. */
const LINE = /^(.*?)([^\s,;"<>]+@[^\s,;"<>]*)(.*)$/
const bare = (text = '') => text.replace(/^[\s,;"'<>]+|[\s,;"'<>]+$/g, '')
/** An amount, which can have a decimal comma, and then the job. */
const REST = {
  USDC: /^(?:\$\s*)?(\d(?:[\d.,]*\d)?)(?:\s*USDC?)?"?\s*(?:[\t,;](.*))?$/i,
  XLM: /^(\d(?:[\d.,]*\d)?)(?:\s*XLM)?"?\s*(?:[\t,;](.*))?$/i,
}

/** A spreadsheet often starts with the titles of its columns. Any other line without an address is a person who lacks it. */
const isTitles = (text: string) => text.split(/[,;\t]/).some(cell => /^(e-?mail|mail|correo)( address| electr[oó]nico)?$/i.test(bare(cell)))

/** Fails with every problem of the list, one on each line. */
export async function readList(text: string, currency: Currency): Promise<Payee[]> {
  const lines = text
    .split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), line: String(index + 1) }))
    .filter(({ text }) => text)
  if (lines.length && isTitles(lines[0].text)) lines.shift()
  if (lines.length < 2) throw new Error(t('Write at least two people, one on each line.'))
  if (lines.length > MAX_PEOPLE)
    throw new Error(
      t('One deposit pays up to {max} people, and this list has {count}. Make another one for the rest.', {
        max: String(MAX_PEOPLE),
        count: String(lines.length),
      }),
    )

  const problems: string[] = []
  const seen = new Map<string, string>()
  const people = lines.flatMap(({ text, line }) => {
    const [, name, address, after] = text.match(LINE) ?? []
    const email = address?.toLowerCase()
    const rest = bare(after)
    const [, digits = '', job] = rest.match(REST[currency]) ?? []
    const amount = parseAmount(digits)
    const readings = twoReadings(digits)
    const problem = !email
      ? t('Line {line}: the email address is missing.', { line })
      : !isEmail(email)
        ? t('Line {line}: “{email}” is not a whole email address.', { line, email })
        : seen.has(email)
          ? t('Line {line}: {email} is already on line {other}.', { line, email, other: seen.get(email)! })
          : !rest
            ? t('Line {line}: the amount is missing, after the email address.', { line })
            : readings
              ? t('Line {line}: “{amount}” could be {big} or {small}. Write it in one of those two ways.', {
                  line,
                  amount: digits,
                  ...readings,
                })
              : !amount
                ? t('Line {line}: “{amount}” is not an amount. Write it like 1250.5, without other signs.', {
                    line,
                    amount: digits || rest.slice(0, 40),
                  })
                : ''
    if (email) seen.set(email, seen.get(email) ?? line)
    if (problem) problems.push(problem)
    return problem ? [] : [{ name: bare(name).slice(0, 60) || email, email, amount, job: bare(job).slice(0, 60), line }]
  })

  // Many people share a mail service, and each one is asked once.
  const services = new Map<string, Promise<Key[]>>()
  const found = await Promise.all(
    people.map(async ({ line, ...person }) => {
      const domain = domainIn(person.email)
      if (!services.has(domain)) services.set(domain, keysOf(person.email))
      const keys = await services.get(domain)!
      if (!keys.length)
        problems.push(
          t('Line {line}: the mail service of {domain} does not publish the key that signs its emails, so it cannot be used here.', {
            line,
            domain,
          }),
        )
      return { ...person, keys }
    }),
  )
  const MANY = 5
  if (problems.length > MANY) problems.splice(MANY, problems.length, t('And {count} more.', { count: String(problems.length - MANY) }))
  if (problems.length) throw new Error(problems.join('\n'))
  return found
}
