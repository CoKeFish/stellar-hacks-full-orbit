import { defineConfig } from 'vite'

// One file for the mailbox and one for the part that runs apart from it.
export default defineConfig({
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist-mailbox',
    emptyOutDir: true,
    copyPublicDir: false,
    rollupOptions: { input: { main: 'mailbox/main.ts', witness: 'mailbox/witness.ts' } },
  },
  ssr: { noExternal: true },
})
