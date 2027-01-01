import { defineConfig } from 'vite'
import { wholePage } from './pages.ts'
import { samples } from './samples.ts'
import vercel from './vercel.json' with { type: 'json' }

export default defineConfig({
  base: './',
  plugins: [{ name: 'pages', transformIndexHtml: { order: 'pre', handler: wholePage } }],
  define: { __SAMPLES__: JSON.stringify(samples) },
  // The public site goes without the 244 MB of public/prover: if the mailbox is down, it gets them from GitHub Pages.
  build: { copyPublicDir: !process.env.VERCEL },
  // Fixtures, deployment and the email reader live outside this folder.
  server: { fs: { allow: ['..'] } },
  // The tests open the site with the policy of the public one, and can use a mailbox in this computer.
  preview: {
    headers: Object.fromEntries(
      vercel.headers[0].headers.map(({ key, value }) => [key, value.replace('https:;', 'https: http://localhost:* http://127.0.0.1:*;')]),
    ),
  },
  worker: { format: 'es' },
})
