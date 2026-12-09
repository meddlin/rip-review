// Browser tests (test/e2e): Playwright drives Chromium through the built app. `npm run test:e2e` builds first.
// The app runs on a free port with its own temporary folders and a random password, so it never touches real
// settings or data, whatever is set in your shell.
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })

// The runner loads this file, then each worker loads it again. Workers inherit the runner's environment,
// so these are chosen once and everyone agrees on the address, folder and password.
process.env.E2E_PORT ||= String(await freePort())
process.env.E2E_DISCDB_PORT ||= String(await freePort())
process.env.E2E_ROOT ||= mkdtempSync(path.join(os.tmpdir(), 'rip-review-e2e-'))
process.env.E2E_PASSWORD ||= `e2e-${randomUUID()}`
const baseURL = `http://127.0.0.1:${process.env.E2E_PORT}`
const root = process.env.E2E_ROOT

export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '*.spec.ts',
  // One app and one database for every test, so they run one after another
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  timeout: 30_000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Starts the stand-in for TheDiscDB and draws the barcode pictures for the Scan tests
  globalSetup: './test/e2e/setup.ts',
  globalTeardown: './test/e2e/teardown.ts',
  webServer: {
    command: 'node .output/server/index.mjs',
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      PORT: process.env.E2E_PORT,
      HOST: '127.0.0.1',
      APP_PASSWORD: process.env.E2E_PASSWORD,
      SESSION_SECRET: randomUUID(),
      STATE_DIR: path.join(root, 'state'),
      MUSIC_STAGING: path.join(root, 'music'),
      COMPLETED_DIR: path.join(root, 'completed'),
      REJECTED_DIR: path.join(root, 'rejected'),
      BUSY_DIRS: path.join(root, 'raw'),
      MUSIC_FLAC_DIR: path.join(root, 'nas/music-flac'),
      MUSIC_MP3_DIR: path.join(root, 'nas/music'),
      MOVIES_DIR: path.join(root, 'nas/movies'),
      TV_DIR: path.join(root, 'nas/tv'),
      REQUIRE_NETWORK_MOUNT: 'false',
      SETTLE_MINUTES: '10',
      ARM_URL: 'http://127.0.0.1:9', // nothing listens there
      DISCDB_URL: `http://127.0.0.1:${process.env.E2E_DISCDB_PORT}/graphql/`, // test/fake-discdb.ts
      ARM_PUBLIC_PORT: '8080',
      PICARD_PUBLIC_PORT: '0',
      TMDB_API_KEY: '',
      MUSICBRAINZ_CONTACT: '',
    },
  },
})
