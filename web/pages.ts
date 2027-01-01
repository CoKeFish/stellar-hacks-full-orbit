import { readFileSync } from 'node:fs'

/** index.html has the frame, and a comment such as `pages/home.html` where each page of src/pages goes. */
export const wholePage = (frame: string) =>
  frame.replace(/^( *)<!-- (pages\/\w+\.html) -->\n/gm, (_, indent: string, file: string) =>
    readFileSync(new URL(`./src/${file}`, import.meta.url), 'utf8').replace(/^(?=.)/gm, indent),
  )
