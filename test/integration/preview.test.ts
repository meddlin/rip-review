// Watching a title in the browser (/api/preview): the built app in its own process, with a short video made
// by ffmpeg. Run with `npm run test:integration` (it builds the app first).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type App } from './app'

let app: App
const id = Buffer.from('movies/TOP_GUN_1986').toString('base64url')
const preview = (query: string) => app.send(`/api/preview?id=${id}&${query}`)

describe('/api/preview', () => {
  beforeAll(async () => {
    app = await startApp()
    const dir = path.join(app.root, 'completed/movies/TOP_GUN_1986')
    mkdirSync(dir, { recursive: true })
    // 20 s of video with two audio tracks, the second one a commentary
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=20', '-f', 'lavfi', '-i', 'sine=duration=20', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=20',
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'mpeg4', '-c:a', 'ac3', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'title=Commentary',
      path.join(dir, 'title_t00.mkv'),
    ])
    app.forgetSession()
  }, 30_000)
  afterAll(() => app?.stop())

  it('needs a session', async () => {
    expect((await preview('f=title_t00.mkv&info')).status).toBe(401)
    expect((await preview('f=title_t00.mkv')).status).toBe(401)
  })

  it('lists the length and audio tracks', async () => {
    expect(await app.signIn()).toBe(true)
    const res = await preview('f=title_t00.mkv&info')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      duration: expect.closeTo(20, 1),
      hdr: false,
      audio: [
        { index: 0, label: 'English · Dolby Digital mono' },
        { index: 1, label: 'Commentary · Dolby Digital mono' },
      ],
    })
  })

  it('streams an MP4 from the requested point', async () => {
    const res = await preview('f=title_t00.mkv&t=15&a=1')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/mp4')
    const body = Buffer.from(await res.arrayBuffer())
    expect(body.subarray(4, 8).toString()).toBe('ftyp')
    expect(body.includes(Buffer.from('avc1'))).toBe(true) // H.264
    expect(body.includes(Buffer.from('mp4a'))).toBe(true) // AAC
  })

  it('refuses files outside the rip and reports missing ones', async () => {
    expect((await preview('f=../../../state/state.db')).status).toBe(400)
    expect((await preview('f=nope.mkv')).status).toBe(404)
  })
})
