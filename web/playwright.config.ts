import { defineConfig } from '@playwright/test'

// Not 127.0.0.1: browsers only allow passkeys on a name.
const baseURL = 'http://localhost:4273'
export default defineConfig({
  testDir: 'tests',
  // The mailbox proves one email at a time: more people at once would only wait in line.
  workers: process.env.LIVE_TESTNET ? 2 : undefined,
  use: { baseURL },
  webServer: {
    command: 'npm run build && npm run preview -- --host localhost --port 4273 --strictPort',
    url: baseURL,
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
})
