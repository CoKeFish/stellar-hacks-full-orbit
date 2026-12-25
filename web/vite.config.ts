import { defineConfig } from 'vite'
import { samples } from './samples.ts'

export default defineConfig({
  base: './',
  define: { __SAMPLES__: JSON.stringify(samples) },
  // The public site leaves the proofs to the mailbox, so it goes without the 244 MB of public/prover.
  build: { copyPublicDir: !process.env.VERCEL },
  // Fixtures, deployment and the email reader live outside this folder.
  server: { fs: { allow: ['..'] } },
  worker: { format: 'es' },
})
