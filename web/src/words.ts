import type { Text } from './es'

// Texts for code that does not know who will read them: the pages of the app
// and the mailbox, which has no page. They are written in English with their
// values inside, and `translate` puts them in the language of the reader.

export type Names<T extends string> = T extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never
export type Values<T extends string> = [Names<T>] extends [never] ? [] : [Record<Names<T>, string>]

export const fill = (words: string, values: { [name: string]: string } = {}) => words.replace(/\{(\w+)\}/g, (_, name) => values[name])
/** Stellar or the DNS did not answer. The problem is of the moment: trying again can work. */
export class NoAnswer extends Error {}

export const say = <T extends Text>(text: T, ...[values]: Values<T>) => fill(text, values)

/** The word joiner keeps both ends on one line. */
export const shortKey = (key: string) => `${key.slice(0, 5)}…\u2060${key.slice(-5)}`
