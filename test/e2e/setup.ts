// Before the browser tests: start the stand-in for TheDiscDB the app is pointed at (DISCDB_URL in
// playwright.config.ts), and draw the barcode pictures the Scan tests use. Returns the teardown.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { startFakeDiscDb } from '../fake-discdb'
import { cameraOn } from './barcodes'

export default async function setup() {
  const fake = await startFakeDiscDb(Number(process.env.E2E_DISCDB_PORT))
  // The fake camera's video has to exist before Chromium starts, so it's made here rather than in a test
  const dir = path.join(process.env.E2E_ROOT ?? '', 'fixtures')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'camera-24-season-1.y4m'), await cameraOn('024543636960'))
  return () => fake.stop()
}
