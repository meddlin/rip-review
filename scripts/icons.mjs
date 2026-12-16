// Renders public/icon.svg to the PNG icons the home screen and the web app manifest use.
// Run after changing the SVG: node scripts/icons.mjs (needs `npx playwright install chromium` once).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const PUBLIC = path.resolve(import.meta.dirname, '../public')
const SIZES = { 'apple-touch-icon.png': 180, 'icon-192.png': 192, 'icon-512.png': 512 }

const svg = readFileSync(path.join(PUBLIC, 'icon.svg'), 'utf8')
const browser = await chromium.launch()
try {
  for (const [name, size] of Object.entries(SIZES)) {
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    // nosemgrep: javascript.lang.security.html-in-template-string -- our own icon.svg, rendered locally
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
    await page.screenshot({ path: path.join(PUBLIC, name), omitBackground: false })
    await page.close()
    console.log(`public/${name} (${size}×${size})`)
  }
} finally {
  await browser.close()
}
