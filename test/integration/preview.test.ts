// Watching a title in the browser (/api/preview): the built app in its own process, with a short video made
// by ffmpeg. Run with `npm run test:integration` (it builds the app first).
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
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

  describe('as HLS, for Safari', () => {
    const player = 'a1b2c3d4e5f6a7b8c9d0e1f2'
    const hls = `f=title_t00.mkv&a=1&hls=${player}`
    /** Where a segment's timestamps start, and its streams, by ffprobe. */
    const probe = (ts: Buffer) => {
      const file = path.join(app.root, 'segment.ts')
      writeFileSync(file, ts)
      const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=start_time:stream=codec_name', '-of', 'json', file]).toString()
      const j = JSON.parse(out)
      return { start: Number(j.format.start_time), codecs: j.streams.map((s: { codec_name: string }) => s.codec_name).sort() }
    }
    const segment = async (n: number) => {
      const res = await preview(`${hls}&seg=${n}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('video/mp2t')
      return Buffer.from(await res.arrayBuffer())
    }

    it('lists the whole title in a playlist', async () => {
      const res = await preview(hls)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
      const lines = (await res.text()).split('\n')
      expect(lines).toContain('#EXT-X-PLAYLIST-TYPE:VOD')
      expect(lines).toContain('#EXT-X-ENDLIST')
      // 20 s: 6 + 6 + 6 + 2, at addresses next to the playlist's
      const segments = lines.filter((l) => l.startsWith('?'))
      expect(segments).toHaveLength(4)
      expect(segments[2]).toBe(`?id=${id}&f=title_t00.mkv&a=1&hls=${player}&seg=2`)
      expect(lines.filter((l) => l.startsWith('#EXTINF')).map((l) => Number(l.slice(8, -1)))).toEqual([6, 6, 6, expect.closeTo(2, 1)])
    })

    it('makes segments as they are asked for, from wherever the viewer is', async () => {
      const first = await segment(0)
      expect(first[0]).toBe(0x47) // MPEG-TS sync byte, every 188 bytes
      expect(first[188]).toBe(0x47)
      expect(probe(first)).toEqual({ start: expect.closeTo(1.4, 0), codecs: ['aac', 'h264'] })
      // A jump ahead restarts ffmpeg there; the segment keeps its place in the whole title
      expect(probe(await segment(3)).start).toBeCloseTo(18 + 1.4, 0)
      // Going back: made again
      expect(probe(await segment(1)).start).toBeCloseTo(6 + 1.4, 0)
      expect(probe(await segment(2)).start).toBeCloseTo(12 + 1.4, 0)
    }, 30_000)

    it('stops when the player closes, and starts again if asked', async () => {
      expect((await app.send(`/api/preview?hls=${player}`, { method: 'DELETE' })).status).toBe(204)
      expect(probe(await segment(1)).start).toBeCloseTo(6 + 1.4, 0)
    }, 30_000)

    it('has no segments past the end', async () => {
      expect((await preview(`${hls}&seg=9`)).status).toBe(404)
    }, 30_000)

    it('refuses an id that is not a player id, and requests without a session', async () => {
      expect((await preview('f=title_t00.mkv&hls=../../x')).status).toBe(400)
      expect((await preview('f=title_t00.mkv&hls=../../x&seg=0')).status).toBe(400)
      expect((await app.send('/api/preview?hls=../../x', { method: 'DELETE' })).status).toBe(400)
      app.forgetSession()
      expect((await preview(hls)).status).toBe(401)
      expect((await preview(`${hls}&seg=0`)).status).toBe(401)
      expect((await app.send(`/api/preview?hls=${player}`, { method: 'DELETE' })).status).toBe(401)
      expect(await app.signIn()).toBe(true)
    })
  })

  it('refuses files outside the rip and reports missing ones', async () => {
    expect((await preview('f=../../../state/state.db')).status).toBe(400)
    expect((await preview('f=nope.mkv')).status).toBe(404)
  })
})
