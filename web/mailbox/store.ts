import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Delivery } from '../src/delivery'
import { isSimulated, type SignedEmail } from '../src/mail'

// What the mailbox remembers, one file for each thing. The private part of an
// escrow stays while there is something left to pay.

export const DATA = process.env.DATA_DIR ?? './data'
const ESCROWS = join(DATA, 'escrows')
const CHOICES = join(DATA, 'choices')
const LISTS = join(DATA, 'lists')
/** The emails that delivered something, with their files. Closed: they open with the link of their escrow. */
export const ORIGINALS = join(DATA, 'originals')
for (const folder of [ESCROWS, CHOICES, LISTS, ORIGINALS]) mkdirSync(folder, { recursive: true })

export type Job = {
  /** Held: an approval that arrived before the receiver had a wallet for the money. */
  state: 'queued' | 'proving' | 'held' | 'done' | 'failed'
  /** How many emails go before it. Counted when someone asks. */
  ahead?: number
  transaction?: string
  /** Never says who or what: anyone can ask for it. */
  problem?: string
}
/** The last email about the wallet, and the last one about each milestone. */
export type Progress = { [about: string]: Job }
/** A person who asked for the news with an email of their own, and what they already know. */
export type Reader = { to: string; language: string; told: string[]; letters: number[] }
export type Who = 'receiver' | 'approver'
export type Entry = {
  id: string
  progress: Progress
  /** The private part of the link. Forgotten when there is nothing left to pay. */
  packed?: string
  /** Who already got their link from here, and if the receiver knows how to deliver. */
  told?: (Who | 'deliver')[]
  /** When, and in which language. The second letter to someone is a reminder in the same thread. */
  letters?: { [who in Who]?: number[] }
  language?: string
  /** The headers of the emails that still wait. */
  emails: { [about: string]: string }
  /** The list that it belongs to, when several people get paid. */
  list?: string
  /** What the receiver delivered. Without the link nobody can read it, and here it is forgotten with the rest. */
  handed?: Delivery[]
  news?: Reader[]
}
/** Several payments with one approver. Kept while there is something left to pay. */
export type List = { id: string; packed: string; news?: Reader[] }
const readAll = <Kept extends { id: string }>(folder: string) =>
  new Map(
    readdirSync(folder)
      .filter(file => file.endsWith('.json'))
      .map(file => {
        const kept: Kept = JSON.parse(readFileSync(join(folder, file), 'utf8'))
        return [kept.id, kept]
      }),
  )
export const entries = readAll<Entry>(ESCROWS)
export const lists = readAll<List>(LISTS)
export const isList = (kept: Entry | List): kept is List => !('progress' in kept)
export function save(kept: Entry | List) {
  const path = join(isList(kept) ? LISTS : ESCROWS, `${kept.id}.json`)
  writeFileSync(path + '.new', JSON.stringify(kept), { mode: 0o600 })
  renameSync(path + '.new', path)
}
export const forgetFile = ({ id }: List) => unlinkSync(join(LISTS, `${id}.json`))
export const withoutAddresses = (reason: unknown) =>
  (reason instanceof Error ? reason.message : (JSON.stringify(reason) ?? '')).replace(/\S+@\S+/g, '(address)').slice(0, 200)
export const log = (entry: Entry | List, about: string, words: string) => console.log(`${entry.id.slice(0, 8)} ${about}: ${words}`)
export const keptFor = (entry: Entry) => (entry.list ? lists.get(entry.list) : entry)
export const textOf = (kept: Entry | List) => (isList(kept) ? kept.packed : `${kept.id}/${kept.packed}`)

export const originalOf = (fingerprint: string) => join(ORIGINALS, fingerprint)
export const sizeOf = (names: string[]) =>
  names.reduce((all, name) => all + (existsSync(originalOf(name)) ? statSync(originalOf(name)).size : 0), 0)

/**
 * The last email with which someone chose a wallet for the money of a payer. Only that payer finds it again:
 * anyone else could deposit a cent for an address just to see its wallet.
 */
const choiceOf = (address: string, payer: string) =>
  join(CHOICES, createHash('sha256').update(`${address.toLowerCase()} ${payer}`).digest('hex'))
export function lastChoice(address: string, payer: string): { sentAt: number; headers: string } | undefined {
  const path = choiceOf(address, payer)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}
export function keepChoice({ sender, sentAt, keyName }: SignedEmail, headers: string, payer: string) {
  // The simulated people of the demo are the same for everybody, so only the tests keep theirs.
  if ((isSimulated(keyName) && !process.env.KEEP_SIMULATED) || (lastChoice(sender, payer)?.sentAt ?? 0) >= sentAt) return
  writeFileSync(choiceOf(sender, payer), JSON.stringify({ sentAt, headers }), { mode: 0o600 })
}
