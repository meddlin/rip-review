// Remove the temporary folder the browser tests' app kept its state in (see playwright.config.ts).
import { rmSync } from 'node:fs'

export default function teardown() {
  if (process.env.E2E_ROOT) rmSync(process.env.E2E_ROOT, { recursive: true, force: true })
}
