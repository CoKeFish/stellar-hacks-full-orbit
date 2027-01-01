import { get } from './dom'
import { t, translate } from './i18n'

type Asks<Found> = {
  /** What it says while it looks. */
  searching: () => string
  /** Fails with the words for the person. */
  find: (text: string) => Promise<Found>
  describe: (found: Found) => Promise<[state: string, text: string]>
  /** The note changed. */
  changed: () => void
}

/** A field that names a person, and who that is once it is known. */
export function personField<Found>(id: string, { searching, find, describe, changed }: Asks<Found>) {
  const input = get<HTMLInputElement>(id)
  const note = get(`${id}-note`)
  const error = get(`${id}-error`)
  let last: { text: string; found?: Found; problem?: string; search: Promise<void> } | undefined
  let typing: ReturnType<typeof setTimeout>

  /** Looks for the person, once for each text. */
  function lookUp() {
    clearTimeout(typing)
    const text = input.value.trim()
    if (last?.text === text && !last.problem) return last.search
    const mine: typeof last = (last = { text, search: Promise.resolve() })
    const show = (state: string, words: string) => {
      if (last !== mine) return
      note.dataset.state = state
      note.textContent = words
      changed()
    }
    if (!text) return mine.search
    if (/[@*]/.test(text)) show('', searching())
    return (mine.search = (async () => {
      try {
        const found = await find(text)
        mine.found = found
        show(...(await describe(found)))
      } catch (reason) {
        mine.found = undefined
        mine.problem =
          reason instanceof Error && !/HostError|HTTP|fetch/i.test(reason.message)
            ? translate(reason.message)
            : t('Stellar Testnet did not answer. Try again.')
        show('', '')
        if (last === mine) error.textContent = mine.problem
      }
    })())
  }
  function clear() {
    last = undefined
    clearTimeout(typing)
    note.textContent = error.textContent = ''
  }
  input.addEventListener('input', () => {
    clear()
    typing = setTimeout(lookUp, 700)
  })
  input.addEventListener('change', lookUp)
  return {
    input,
    note,
    error,
    lookUp,
    clear,
    set(text: string) {
      input.value = text
      clear()
      return lookUp()
    },
    found: () => last?.found,
    problem: () => last?.problem,
  }
}
