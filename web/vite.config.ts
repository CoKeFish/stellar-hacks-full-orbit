import { defineConfig } from 'vite'
import { samples } from './samples.ts'

export default defineConfig({
  base: './',
  define: { __SAMPLES__: JSON.stringify(samples) },
  // Fixtures, deployment and the email reader live outside this folder.
  server: { fs: { allow: ['..'] } },
  worker: { format: 'es' },
})
