// Helpers for the browser tests: signing in through the login page, and setting up the tracker's rows
// directly in the app's database (the app reads it on every request and keeps no copy in memory).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, type Page } from '@playwright/test'
import type { TrackerItem } from '../../src/lib/tracker'

const DB = path.join(process.env.E2E_ROOT ?? '', 'state', 'state.db')
// The app's MOVIES_DIR and TV_DIR are nas/movies and nas/tv in here (playwright.config.ts)
const NAS = path.join(process.env.E2E_ROOT ?? '', 'nas')

function withDb(fn: (db: DatabaseSync) => void) {
  // The app makes state.db on its first request that needs it, with every table
  if (!existsSync(DB)) return false
  const db = new DatabaseSync(DB)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    fn(db)
  } finally {
    db.close()
  }
  return true
}

/** Empty the list. */
export function clearTracker() {
  withDb((db) => db.exec('DELETE FROM tracker'))
}

type Seed = Partial<Omit<TrackerItem, 'id' | 'createdAt'>> & { title: string }

/** Put rows on the list without going through the page (for tests about something else). Needs the app to have made state.db. */
export function seedTracker(rows: Seed[]) {
  const made = withDb((db) => {
    const insert = db.prepare(
      `INSERT INTO tracker (kind, title, year, edition, format, status, issue, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`,
    )
    for (const r of rows) {
      insert.run(r.kind ?? 'movie', r.title, r.year ?? '', r.edition ?? '', r.format ?? '', r.status ?? 'to_rip', r.issue ?? '', r.notes ?? '', r.updatedAt ?? null)
    }
  })
  if (!made) throw new Error('state.db does not exist yet: open the Tracker page before seeding.')
}

/** Put (empty) files in the app's NAS library folders, e.g. "movies/Heat (1995)/Heat (1995).mkv". */
export function libraryFiles(files: string[]) {
  for (const f of files) {
    const p = path.join(NAS, f)
    mkdirSync(path.dirname(p), { recursive: true })
    writeFileSync(p, '')
  }
}

/** Remove the NAS library folders, so the app finds them unreachable (as when the NAS isn't mounted). */
export function clearLibrary() {
  rmSync(NAS, { recursive: true, force: true })
}

/** Sign in through the login page, which lands on the queue. */
export async function signIn(page: Page, password = process.env.E2E_PASSWORD ?? '') {
  await page.goto('/login')
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/')
}

/** The Tracker page's table rows, as "title | status", in order. Read once: check it with expect.poll, which retries. */
export async function rows(page: Page) {
  return page.locator('table.tracker tbody tr').evaluateAll((trs) =>
    trs.map((tr) => `${tr.querySelector('strong')?.textContent ?? '(editing)'} | ${tr.querySelector('select')?.selectedOptions[0]?.textContent ?? ''}`),
  )
}

/** Open the Tracker page in Scan barcodes mode. */
export async function openScan(page: Page) {
  await page.goto('/tracker')
  await page.getByRole('button', { name: 'Scan barcodes' }).click()
}

/** What the Scan mode lists for each barcode scanned, newest first. */
export const scanResults = (page: Page) => page.getByRole('list', { name: 'Scanned barcodes' }).getByRole('listitem')

/** What the Scan mode lists for one barcode. */
export const scanResult = (page: Page, code: string) => scanResults(page).filter({ hasText: code })
