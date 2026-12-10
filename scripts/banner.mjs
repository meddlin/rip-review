// Renders docs/banner/banner.html to the README banner (light and dark) and the repo's social preview.
// Run after changing the HTML: node scripts/banner.mjs (needs `npx playwright install chromium` once).
// The text uses the system font, so render on a Mac to keep the committed PNGs looking the same.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const DIR = path.resolve(import.meta.dirname, '../docs/banner')
const URL = pathToFileURL(path.join(DIR, 'banner.html')).href
const OUTPUTS = [
  // README: rounded card on a transparent background, at 2x for sharp text on high-density screens.
  { name: 'banner-light.png', colorScheme: 'light', scale: 2, fullBleed: false },
  { name: 'banner-dark.png', colorScheme: 'dark', scale: 2, fullBleed: false },
  // Settings → General → Social preview on GitHub: 1280×640, square corners.
  { name: 'social-preview.png', colorScheme: 'dark', scale: 1, fullBleed: true },
]

const browser = await chromium.launch()
try {
  for (const { name, colorScheme, scale, fullBleed } of OUTPUTS) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: scale, colorScheme })
    await page.goto(URL)
    if (fullBleed) await page.evaluate(() => document.documentElement.classList.add('full-bleed'))
    await page.locator('.canvas').screenshot({ path: path.join(DIR, name), omitBackground: !fullBleed })
    await page.close()
    console.log(`docs/banner/${name} (${1280 * scale}×${640 * scale})`)
  }
} finally {
  await browser.close()
}
