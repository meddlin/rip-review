// The Tracker page's Scan barcodes mode in a real browser. The barcodes are drawn by test/e2e/barcodes.ts
// and read by the page's own reader (zxing-wasm); the app looks them up in a stand-in for TheDiscDB
// (test/fake-discdb.ts), which knows Heat (4K) and 24 (Season 1, DVD). The live camera is in camera.spec.ts.
// Run with `npm run test:e2e`.
import { expect, test } from '@playwright/test'
import { checkDigit } from '../../src/lib/barcode'
import { UNKNOWN_BARCODE } from '../fake-discdb'
import { photoOf, photoOfNothing } from './barcodes'
import { clearTracker, openScan, rows, scanResult as result, scanResults as results, seedTracker, signIn } from './helpers'

const HEAT = '786936889246'
const SEASON_1_OF_24 = '024543636960'

/** Make TheDiscDB's stand-in fail (answer 503) or slow; with no settings, back to normal. */
async function setDiscDb(settings: { failing?: boolean; delayMs?: number } = {}) {
  const res = await fetch(`http://127.0.0.1:${process.env.E2E_DISCDB_PORT}/control`, { method: 'POST', body: JSON.stringify(settings) })
  expect(res.ok).toBe(true)
}

/** A valid barcode the app hasn't looked up before (it remembers answers for an hour), and TheDiscDB doesn't know. */
function newBarcode() {
  const body = `5${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`
  return body + checkDigit(body)
}

test.beforeEach(async ({ page }) => {
  clearTracker()
  await setDiscDb()
  await signIn(page)
})

test('a photo of two cases: adds the one TheDiscDB knows, asks for the title of the other', async ({ page, baseURL }) => {
  // The barcode reader (and its WebAssembly) comes from the app itself, never from a CDN
  const elsewhere: string[] = []
  page.on('request', (r) => void (r.url().startsWith(`${baseURL}/`) || r.url().startsWith('data:') || r.url().startsWith('blob:') || elsewhere.push(r.url())))
  await openScan(page)
  await page.getByLabel('Choose photos').setInputFiles({ name: 'cases.png', mimeType: 'image/png', buffer: await photoOf([HEAT, UNKNOWN_BARCODE]) })

  await expect(result(page, HEAT)).toContainText('✓ Added Heat (1995) · 4K UHD')
  await expect(result(page, HEAT)).toContainText('TheDiscDB release: Ultimate Collector’s Edition 4K')
  await expect(result(page, UNKNOWN_BARCODE)).toContainText('Not in TheDiscDB. What is it?')
  await expect(page.getByText('Scanned 2: 1 added · 0 already on the list · 1 not found')).toBeVisible()
  // The list below updates as discs are added
  await expect.poll(() => rows(page)).toEqual(['Heat | To rip'])

  await page.getByLabel(`Title for barcode ${UNKNOWN_BARCODE}`).fill('Paddington 2 (2017)')
  await page.getByLabel(`Title for barcode ${UNKNOWN_BARCODE}`).press('Enter')
  await expect(result(page, UNKNOWN_BARCODE)).toContainText('✓ Added Paddington 2 (2017)')
  await expect.poll(() => rows(page)).toEqual(['Heat | To rip', 'Paddington 2 | To rip'])

  // Scanning the same photo again adds nothing more
  await page.getByLabel('Choose photos').setInputFiles({ name: 'again.png', mimeType: 'image/png', buffer: await photoOf([HEAT]) })
  await expect(page.getByText(`${HEAT} is already scanned (below).`)).toBeVisible()
  await expect(results(page)).toHaveCount(2)
  expect(elsewhere).toEqual([])
})

test('Undo takes a scanned disc off the list again', async ({ page }) => {
  await openScan(page)
  await page.getByLabel('Choose photos').setInputFiles({ name: 'heat.png', mimeType: 'image/png', buffer: await photoOf([HEAT]) })
  await expect(result(page, HEAT)).toContainText('✓ Added Heat (1995)')
  await expect.poll(() => rows(page)).toEqual(['Heat | To rip'])
  await page.getByRole('button', { name: 'Undo adding Heat (1995)' }).click()
  await expect(result(page, HEAT)).toContainText('Taken off the list again: Heat (1995)')
  await expect(page.locator('table.tracker')).toHaveCount(0)
})

test('adds with the status picked, and says when a disc is already on the list', async ({ page }) => {
  await page.goto('/tracker')
  seedTracker([{ title: 'Heat', year: '1995', status: 'done' }])
  await openScan(page)
  await page.getByLabel('Add as').selectOption({ label: 'Want to buy' })
  await page.getByLabel('Choose photos').setInputFiles({ name: 'cases.png', mimeType: 'image/png', buffer: await photoOf([HEAT, SEASON_1_OF_24]) })
  await expect(result(page, HEAT)).toContainText('Heat (1995) is already on the list (Ripped)')
  await expect(result(page, SEASON_1_OF_24)).toContainText('✓ Added 24 (2001) · Season 1 · DVD')
  await expect.poll(() => rows(page)).toEqual(['24 | Want to buy', 'Heat | Ripped'])
})

test('a photo without a readable barcode says how to take a better one', async ({ page }) => {
  await openScan(page)
  await page.getByLabel('Take a photo').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: photoOfNothing() })
  await expect(page.getByRole('alert')).toHaveText(/^No barcode found in that photo\. Get close enough/)
})

test('a typed barcode (or one from a USB scanner, which types it) is checked, then looked up', async ({ page }) => {
  await openScan(page)
  const box = page.getByLabel('Or type the barcode')
  await box.fill('786936889247')
  await box.press('Enter')
  await expect(page.getByRole('alert')).toContainText("786936889247 isn't a valid barcode")
  await expect(box).toHaveValue('786936889247') // kept, to fix the misread digit

  await box.fill('7 86936 88924 6')
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect(result(page, HEAT)).toContainText('✓ Added Heat (1995)')
  await expect(box).toHaveValue('')
})

test('takes the next barcode while the last one is still being looked up, as a USB scanner sends them', async ({ page }) => {
  await openScan(page)
  await setDiscDb({ delayMs: 1500 })
  const [first, second] = [newBarcode(), newBarcode()]
  const box = page.getByLabel('Or type the barcode')
  await box.pressSequentially(first)
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await box.pressSequentially(second)
  await box.press('Enter')
  await expect(result(page, first)).toContainText('Looking up…')
  await expect(result(page, second)).toContainText('Looking up…')
  await expect(result(page, first)).toContainText('Not in TheDiscDB')
  await expect(result(page, second)).toContainText('Not in TheDiscDB')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('when TheDiscDB is down, says so and offers to try again', async ({ page }) => {
  await openScan(page)
  await setDiscDb({ failing: true })
  const code = newBarcode()
  const box = page.getByLabel('Or type the barcode')
  await box.fill(code)
  await box.press('Enter')
  await expect(result(page, code)).toContainText("Couldn't look it up: TheDiscDB error 503")
  await setDiscDb()
  await result(page, code).getByRole('button', { name: 'Try again' }).click()
  await expect(result(page, code)).toContainText('Not in TheDiscDB. What is it?')
})

test('over plain http:// (no camera feed), offers photos and says how to get live scanning', async ({ page }) => {
  // What the page sees when it's opened at http://<host>:8090 rather than over HTTPS
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }))
  await openScan(page)
  await expect(page.getByLabel('Take a photo')).toBeAttached()
  await expect(page.getByText('For live scanning (point the camera at one case after another), open this page over HTTPS.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start camera' })).toHaveCount(0)
})

test('fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openScan(page)
  await page.getByLabel('Choose photos').setInputFiles({ name: 'cases.png', mimeType: 'image/png', buffer: await photoOf([HEAT, UNKNOWN_BARCODE]) })
  await expect(result(page, UNKNOWN_BARCODE)).toContainText('Not in TheDiscDB')
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }))
  expect(widths.page).toBeLessThanOrEqual(widths.viewport)
})
