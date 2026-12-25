import { readFileSync } from 'node:fs'
import { wtns } from 'snarkjs'

// Runs apart from the mailbox, which can answer meanwhile and gets the memory back.
const [input, circuit, output] = process.argv.slice(2)
await wtns.calculate(JSON.parse(readFileSync(input, 'utf8')), circuit, output)
process.exit(0)
