import { es, type Text } from './es'

// The page is written in English. The English text is the key of its Spanish
// translation, so the compiler finds any text that lacks one.
const STORE = 'postpaid:language'
let spanish = (localStorage.getItem(STORE) ?? navigator.language).startsWith('es')
export const locale = () => spanish ? 'es' : 'en'

type Names<T extends string> = T extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never

/** Text in the current language, with its {names} filled in. */
export function t<T extends Text>(text: T, ...[values]: [Names<T>] extends [never] ? [] : [Record<Names<T>, string>]) {
  const words: string = spanish ? es[text] : text
  return words.replace(/\{(\w+)\}/g, (_, name) => (values as Record<string, string>)[name])
}

/** Translates a message that arrives in English with its values inside. */
export function translate(message: string) {
  if (!spanish) return message
  for (const [english, words] of Object.entries(es)) {
    const parts = english.split(/\{\w+\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const values = message.match(new RegExp(`^${parts.join('(.+)')}$`))?.slice(1)
    if (!values) continue
    const names = [...english.matchAll(/\{(\w+)\}/g)].map(match => match[1])
    return words.replace(/\{(\w+)\}/g, (_, name) => values[names.indexOf(name)])
  }
  return message
}

/** The texts and attributes that came with the HTML. */
const fixed: { node: Node, text: Text }[] = []
const write = ({ node, text }: typeof fixed[number]) => {
  node.nodeValue = node.nodeValue!.replace(/\S(?:.*\S)?/s, () => t(text as never))
}

/** Translates the HTML inside `root`, now and whenever the language changes. */
export function localize(root: Document | DocumentFragment) {
  const nodes: Node[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) nodes.push(walker.currentNode)
  for (const element of root.querySelectorAll('[aria-label], [placeholder]')) {
    nodes.push(...['aria-label', 'placeholder'].flatMap(name => element.getAttributeNode(name) ?? []))
  }
  for (const node of nodes) {
    const text = node.nodeValue!.trim().replace(/\s+/g, ' ')
    if (!Object.hasOwn(es, text)) continue
    fixed.push({ node, text: text as Text })
    write(fixed.at(-1)!)
  }
}

export function switchLanguage() {
  spanish = !spanish
  localStorage.setItem(STORE, locale())
  fixed.forEach(write)
}
