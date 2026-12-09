// Scan barcodes with a live camera, in a real browser. Chromium's fake camera plays a video of the barcode of
// 24, Season 1 (drawn by test/e2e/setup.ts); the stand-in for TheDiscDB (test/fake-discdb.ts) knows it.
// The page runs on 127.0.0.1, which browsers treat like HTTPS, so it's allowed the camera feed.
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { clearTracker, openScan, rows, scanResult as result, scanResults as results, signIn } from './helpers'

const SEASON_1_OF_24 = '024543636960'

test.beforeEach(async ({ page }) => {
  clearTracker()
  await signIn(page)
})

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${path.join(process.env.E2E_ROOT ?? '', 'fixtures', 'camera-24-season-1.y4m')}`,
    ],
  },
  permissions: ['camera'],
})

test('reads a barcode held up to the camera once, and stops when asked', async ({ page }) => {
  await openScan(page)
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByLabel('Camera')).toBeVisible()
  await expect(result(page, SEASON_1_OF_24)).toContainText('✓ Added 24 (2001) · Season 1 · DVD')
  await expect(page.locator('.camera-flash')).toHaveText(`✓ ${SEASON_1_OF_24}`)
  // The camera keeps seeing the same case: it's added once
  await page.waitForTimeout(1000)
  await expect(results(page)).toHaveCount(1)
  await expect.poll(() => rows(page)).toEqual(['24 | To rip'])

  await page.getByRole('button', { name: 'Stop camera' }).click()
  await expect(page.getByLabel('Camera')).toBeHidden()
  expect(await page.evaluate(() => (document.querySelector('video')?.srcObject as MediaStream | null) ?? null)).toBeNull()
})

test('leaving Scan mode turns the camera off', async ({ page }) => {
  await openScan(page)
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByLabel('Camera')).toBeVisible()
  const track = await page.evaluateHandle(() => (document.querySelector('video')!.srcObject as MediaStream).getVideoTracks()[0])
  await page.getByRole('button', { name: 'One title' }).click()
  await expect.poll(() => track.evaluate((t) => t.readyState)).toBe('ended')
})
