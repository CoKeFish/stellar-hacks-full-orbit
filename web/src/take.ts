import { samples } from './claims'
import { currentPage, hear, receipt, refresh, result, sent, settle, showReceipt } from './current'
import { pack } from './details'
import { emailDrop, get, message } from './dom'
import { t, translate } from './i18n'
import { nullifierOf, readEmail } from './mail'
import { handIn } from './mailbox'
import { purposeOf, reasonOf } from './match'
import { obstacle } from './money'
import type { Page } from './page'
import { proveEmail, setWorking, step, working } from './proving'
import { milestonesOf } from './record'
import { checkEmail, failureOf, feeAccount, getEscrow, sendEmail, Status, type Action } from './stellar'

// An email that someone brings to the page of an escrow, instead of sending it
// to the mailbox.
export const steps = get('#steps')

/** Takes the file of an email. The mailbox proves it, or this browser if the mailbox does not answer. */
export async function take(raw: Uint8Array) {
  const page = currentPage()
  if (!page?.details) return
  const { id } = page
  if (working()) return message(result, 'warning', t('Not done yet'), t('Wait until the other proof finishes.'))
  setWorking(id)
  result.hidden = true
  get('#proof-title').textContent = t('Checking the email…')
  get('#proof-note').textContent = ''
  get('#files-step').hidden = true
  step(steps, 0)
  refresh(id)
  get('#proof').scrollIntoView({ block: 'nearest' })
  try {
    const progress = await handIn(id, pack(page.details), raw)
    if (!progress) return await proveHere(page, raw)
    setWorking()
    page.progress ??= {}
    await hear(page, progress)
  } catch (reason) {
    setWorking()
    if (!refresh(id)) return
    message(
      result,
      'warning',
      t('Not done yet'),
      reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message)
        ? translate(reason.message)
        : t('Stellar Testnet did not answer. Nothing was spent: try again.'),
    )
  }
}

/** Proves an email and sends the proof without the mailbox. */
async function proveHere(page: Page, raw: Uint8Array) {
  const { id, record, details } = page
  let action: Action | undefined
  try {
    const email = await readEmail(raw)
    // The receiver may have changed the wallet since the page opened.
    page.record = (await getEscrow(id)) ?? record
    const purpose = await purposeOf(email, details!, page.record)
    const { signer, claimant: wallet } = purpose
    action = purpose.action
    const choosing = 'wallet' in action
    if (!wallet)
      throw new Error(
        page.record.wallet ? await obstacle(page.record.wallet, record.escrow.token) : t('The receiver has not chosen a wallet yet.'),
      )
    get('#proof-title').textContent = 'milestone' in action ? milestonesOf(page)[action.milestone].subject : t('Choosing your wallet')
    get('#last-step').textContent = choosing ? t('Save your wallet on Stellar') : t('Get paid')
    get('#proof-note').textContent = t('Keep this page open. The email does not leave this computer.')
    get('#files-step').hidden = false
    await checkEmail(id, action, { signer, nullifier: nullifierOf(email.signature), date: email.date }, samples.flight.claim.proof)
    const fees = feeAccount() // takes a few seconds the first time
    fees.catch(() => {})

    const { shown, proof } = await proveEmail(email, wallet, details!.code, steps)
    const transaction = await sendEmail(id, action, shown, proof, await fees)
    let words: [title: string, text: string] = [t('Wallet confirmed'), t('Now only the approval is missing.')]
    if ('milestone' in action) {
      settle(page, action.milestone, Status.Paid, transaction)
      words = sent(page, action.milestone)
    } else {
      page.record.wallet = wallet
      page.changing = page.wrote = false
      page.chosen = undefined
    }
    setWorking()
    // The person may have looked at another page of this escrow meanwhile.
    const onScreen = currentPage()
    if (onScreen?.id === id) onScreen.record = page.record
    if (!refresh(id)) return
    message(result, 'success', ...words)
    showReceipt(transaction)
    result.scrollIntoView({ block: 'nearest' })
    receipt.focus({ preventScroll: true })
  } catch (reason) {
    const known = reasonOf(failureOf(reason), !!action && 'wallet' in action)
    throw known ? new Error(known) : reason
  }
}

emailDrop(document.querySelectorAll<HTMLElement>('#collect .drop'), get<HTMLInputElement>('#received-file'), take)
