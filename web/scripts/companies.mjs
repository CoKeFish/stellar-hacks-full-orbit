// How many companies can approve with only an address? It asks the public DNS
// for their keys, with the same code as the app. Node 22.18 or newer:
//   node scripts/companies.mjs
import { publishedModuli } from '../../circuits/lib/email.ts'

globalThis.localStorage ??= { getItem: () => null }
const { keysOf } = await import('../src/mail.ts')

const COMPANIES = {
  'Agencies and studios':
    'pentagram.com wolffolins.com ideo.com huge.com akqa.com instrument.com basicagency.com metalab.com work.co ueno.co clay.global ramotion.com fantasy.co frogdesign.com designit.com thoughtbot.com toptal.com',
  'Publishers': 'penguinrandomhouse.com harpercollins.com oreilly.com springer.com elsevier.com wiley.com planeta.es anagrama-ed.es',
  'Software': 'stellar.org circle.com basecamp.com github.com gitlab.com stripe.com shopify.com automattic.com mozilla.org canonical.com',
  'Latin America': 'rappi.com mercadolibre.com globant.com bancolombia.com.co platzi.com uniandes.edu.co',
}

async function dns(name) {
  const answer = await fetch(`https://dns.google/resolve?type=TXT&name=${name}`)
  const { Answer = [] } = await answer.json()
  return Answer.filter(({ type }) => type === 16).map(({ data }) => data.replace(/^"|"$|"\s*"/g, ''))
}
async function check(domain) {
  const [keys, google] = await Promise.all([keysOf(`someone@${domain}`), publishedModuli(`google._domainkey.${domain}`, dns)])
  if (keys.length) return 'works'
  const short = google.length > 0 && google.every(modulus => modulus.toString(2).length < 2048)
  return short ? 'short Google key' : 'needs a past email'
}

const count = {}
for (const [kind, domains] of Object.entries(COMPANIES)) {
  console.log(`\n${kind}`)
  const found = await Promise.all(domains.split(' ').map(async domain => [domain, await check(domain)]))
  for (const [domain, answer] of found) {
    count[answer] = (count[answer] ?? 0) + 1
    console.log(`  ${domain.padEnd(26)}${answer}`)
  }
}
console.log('\n', count)
