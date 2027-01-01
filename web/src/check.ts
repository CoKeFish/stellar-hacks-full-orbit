import { get } from './dom'
import { t, translate } from './i18n'

// On the home: whether someone can approve with only their address. For some
// companies it is not enough, and it is better to know it before a deposit.
const form = get<HTMLFormElement>('#check-form')
const field = get<HTMLInputElement>('#check-email')
const note = get('#check-note')
const say = (state: string, words: string) => {
  note.dataset.state = state
  note.textContent = words
}

type Answer = [state: string, words: string]
/** What the payer would find out in the form of the deposit. */
async function check(email: string): Promise<Answer> {
  const [{ adviceFor, isEmail }, { isSimulated, keysOf }] = await Promise.all([import('./people'), import('./mail')])
  if (!isEmail(email)) return ['warning', t('Write an email address.')]
  const [key] = await keysOf(email)
  const domain = email.split('@').pop()!
  if (!key)
    return [
      'warning',
      await adviceFor(
        email,
        t('The address of someone at {domain} is not enough. To deposit, you also need an email that this person sent you.', { domain }),
      ),
    ]
  return isSimulated(key.name)
    ? ['', t('Simulated sender')]
    : ['success', t('This address is enough: {domain} publishes a key that Postpaid can check.', { domain })]
}

let asked = 0
form.addEventListener('submit', async event => {
  event.preventDefault()
  const turn = ++asked
  say('', t('Checking…'))
  const answer = await check(field.value.trim().toLowerCase()).catch((reason: Error): Answer => ['warning', translate(reason.message)])
  if (turn === asked) say(...answer)
})
/** What it said is about another address, or in another language. */
const forget = () => {
  asked++
  say('', '')
}
field.addEventListener('input', forget)
get('#language').addEventListener('click', forget)
