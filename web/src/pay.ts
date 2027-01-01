import { sync } from './account'
import { depositLink, followUpLink, forget, forgetDraft, message, parseAmount, remember, type Remembered } from './dom'
import { approves, busy, chosen, currency, form, name, people, receiver, result, token, total } from './form'
import { offerMoney } from './funds'
import { idOf, unpackGroup } from './group'
import { t, translate } from './i18n'
import { emailBy, reference, refundFrom, rows, subjectOf } from './milestones'
import { stock, type Currency } from './money'
import { orderForMany, orderForOne } from './order'
import { getEscrow, type Wallet } from './stellar'

// The deposit itself: one signature of the payer moves the money into escrow.

/** What the payer signs, or nothing if an answer is missing. */
function orderOf() {
  const [from, one, list] = [approves(), receiver.found(), people.found()]
  if (!from) return undefined
  const terms = {
    name: name.value.trim(),
    token: token(),
    approver: from,
    dates: rows().map(row => ({ email_by: BigInt(emailBy(row)), refund_from: BigInt(refundFrom(row)) })),
  }
  return form.many
    ? list && orderForMany(terms, list, reference())
    : one &&
        orderForOne(
          terms,
          one,
          rows().map(row => ({ amount: parseAmount(row.amount.value), subject: subjectOf(row) })),
        )
}

/** Why it did not work, for the payer. */
function explain(reason: unknown, canceled: boolean, refused: boolean, wallet?: Wallet) {
  // How the contract of a token says that there is not enough of it, or none at all.
  const poor = /balance|trustline|#1[03]\)/i.test(String(reason))
  if (poor && wallet && !wallet.contract && currency.value !== 'XLM') offerMoney(() => stock(wallet, currency.value as Currency, total()))
  message(
    result,
    'warning',
    t('The deposit was not made'),
    poor
      ? t('The wallet does not have enough {currency}. Lower the amount and try again.', { currency: currency.value })
      : canceled
        ? t('It was not confirmed. No money moved. Try again.')
        : refused
          ? translate((reason as Error).message)
          : t('Stellar Testnet did not accept it. No money moved. Try again.'),
  )
}

/**
 * Deposits what the form says, and opens the page of the deposit.
 * @param waiting what the button says while the payer confirms
 * @param empty leaves the form as new
 */
export async function pay(connect: () => Promise<Wallet>, waiting: string, empty: () => void) {
  const order = orderOf()
  if (!order) return
  // The payer can open another form meanwhile.
  const { many, demo } = form
  const self = chosen('me').checked
  result.hidden = true
  let ids: string[] = []
  let entry: Remembered | undefined
  let wallet: Wallet | undefined
  const finish = () => {
    sync()
    location.hash = (many ? followUpLink : depositLink)(entry!.id, entry!.details)
    empty()
  }
  try {
    busy(t('Opening the wallet…'))
    wallet = await connect()
    busy(waiting)
    const transaction = await order.send(wallet, accepted => {
      // Before the money moves: only this browser has the code that the receivers need.
      // And after a reload nobody finds the form ready to pay again.
      ids = accepted
      forgetDraft()
      const details = order.packed(ids)
      remember(
        (entry = {
          id: many ? idOf(unpackGroup(details)!) : ids[0],
          title: order.title,
          details,
          receipts: {},
          mine: true,
          demo,
          self,
          ...(many && { group: true }),
        }),
      )
    })
    remember({ ...entry!, receipts: { deposit: transaction } })
    finish()
  } catch (reason) {
    // The payer said no in Varial, or did not put the finger. Without test money it did not even start.
    const canceled = /NotAllowedError|ceremony|not allowed/i.test(String(reason))
    const refused = canceled || (reason instanceof Error && /^(Varial|There was no test)/.test(reason.message))
    if (entry && refused) forget(entry.id)
    // The answer can get lost after the money moved.
    if (entry && !refused && (await getEscrow(ids[0]).catch(() => undefined))) finish()
    else explain(reason, canceled, refused, wallet)
  }
  busy()
}
