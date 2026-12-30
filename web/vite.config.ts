import { defineConfig } from 'vite'
import { samples } from './samples.ts'

export default defineConfig({
  base: './',
  define: { __SAMPLES__: JSON.stringify(samples) },
  // The public site goes without the 244 MB of public/prover: if the mailbox is down, it gets them from GitHub Pages.
  build: { copyPublicDir: !process.env.VERCEL },
  // Fixtures, deployment and the email reader live outside this folder.
  server: { fs: { allow: ['..'] } },
  worker: { format: 'es' },
})
