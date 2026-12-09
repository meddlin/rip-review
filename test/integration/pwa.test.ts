// Adding the app to a home screen (public/manifest.webmanifest, the icons, the tags in src/routes/__root.tsx):
// the built app in its own process. Run with `npm run test:integration` (it builds the app first).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type App } from './app'

let app: App

describe('home screen app', () => {
  beforeAll(async () => {
    app = await startApp()
    app.forgetSession()
  })
  afterAll(() => app?.stop())

  // The home screen reads these before anyone has signed in
  it('serves the manifest and its icons without a session', async () => {
    const res = await app.send('/manifest.webmanifest')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/manifest+json')
    const manifest = await res.json()
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone', short_name: 'Rip Review' })
    for (const icon of manifest.icons) {
      const img = await app.send(icon.src)
      expect(img.status, icon.src).toBe(200)
      expect(img.headers.get('content-type'), icon.src).toBe(icon.type)
    }
  })

  it('links the manifest, the icons and the iOS tags from every page', async () => {
    const html = await (await app.send('/login')).text()
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"/>')
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>')
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes"/>')
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Rip Review"/>')
    expect(html.match(/<meta name="theme-color"/g)).toHaveLength(2)
    expect((await app.send('/apple-touch-icon.png')).headers.get('content-type')).toBe('image/png')
  })
})
