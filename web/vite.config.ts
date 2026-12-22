import { defineConfig } from 'vite'
import { samples } from './samples.ts'

export default defineConfig({
  base: './',
  define: { __SAMPLES__: JSON.stringify(samples) },
})
