// Saving titles with only some of their audio tracks (the review page's "Audio" list): the built app in its own
// process, with short videos made by ffmpeg, saved by the app's real ffmpeg. Run with `npm run test:integration`.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type App } from './app'

let app: App
const RIP = 'movies/Top Gun (1986)'
const ripId = Buffer.from(RIP).toString('base64url')
const libraryId = (name: string) => Buffer.from(`library/movies/${name}`).toString('base64url')

/** 6 s of video with an English main track, a German dub and an English commentary, subtitles and two chapters. */
function makeTitle(file: string) {
  const dir = path.dirname(file)
  mkdirSync(dir, { recursive: true })
  const subs = path.join(app.root, 'subs.srt')
  const chapters = path.join(app.root, 'chapters.txt')
  writeFileSync(subs, '1\n00:00:01,000 --> 00:00:02,000\nDanger zone\n')
  writeFileSync(chapters, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=3000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=3000\nEND=6000\ntitle=Two\n')
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=550:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=6',
    '-i', subs, '-f', 'ffmetadata', '-i', chapters,
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a', '-map', '4:s', '-map_chapters', '5',
    '-c:v', 'mpeg4', '-c:a', 'ac3', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Surround 5.1',
    '-metadata:s:a:1', 'language=ger', '-metadata:s:a:1', 'title=Surround 5.1',
    '-metadata:s:a:2', 'language=eng', '-metadata:s:a:2', 'title=Stereo',
    '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:a:2', '0',
    file,
  ])
}

/** What ffprobe sees in a saved file. */
function streams(file: string) {
  const j = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:stream_tags=language,title:stream_disposition=default', '-show_chapters', '-of', 'json', file], {
      encoding: 'utf8',
    }),
  )
  return {
    types: j.streams.map((s: any) => s.codec_type),
    audio: j.streams.filter((s: any) => s.codec_type === 'audio').map((s: any) => ({ language: s.tags?.language, title: s.tags?.title, default: s.disposition?.default })),
    chapters: j.chapters.map((c: any) => c.tags?.title),
  }
}

const input = (files: unknown[], over: Record<string, unknown> = {}) => ({
  id: ripId, label: 'TOP_GUN', type: 'movie', title: 'Top Gun', year: '1986', tmdbId: null, includeTmdbId: false, versionLabel: '', files, ...over,
})
type Plan = { plan: { moves: { rel: string; dest: string; audio?: number[] }[]; errors: string[] }; conflicts: string[]; problems: string[] }
type Task = { id: number; status: string; message: string }

async function finished(taskId: number) {
  for (let i = 0; i < 200; i++) {
    const t = (await app.call<Task[]>('getTasks', undefined, { method: 'GET' })).find((x) => x.id === taskId)
    if (t && (t.status === 'done' || t.status === 'failed')) return t
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Task ${taskId} did not finish`)
}

describe('saving with only some audio tracks', () => {
  beforeAll(async () => {
    app = await startApp()
    mkdirSync(path.join(app.root, 'nas/movies'), { recursive: true })
    mkdirSync(path.join(app.root, 'nas/tv'), { recursive: true })
    // A 4K disc's second copy of the movie, the one its "Commentary" menu plays
    const main = path.join(app.root, 'completed', RIP, 'Top-Gun (1986).mkv')
    makeTitle(main)
    mkdirSync(path.join(app.root, 'completed', RIP, 'extras'))
    cpSync(main, path.join(app.root, 'completed', RIP, 'extras/Top Gun_t02.mkv'))
    expect(await app.signIn()).toBe(true)
  }, 30_000)
  afterAll(() => app?.stop())

  it('shows the tracks kept in the plan, and checks them against the file', async () => {
    const p = await app.call<Plan>('previewVideoSave', input([
      { rel: 'Top-Gun (1986).mkv', role: 'main', audio: [0, 1, 2] }, // every track: moved as it is
      { rel: 'extras/Top Gun_t02.mkv', role: 'extra', extraFolder: 'extras', name: 'Commentary', audio: [2] },
    ]))
    expect(p.plan.errors).toEqual([])
    expect(p.plan.moves).toEqual([
      { rel: 'Top-Gun (1986).mkv', dest: 'Top Gun (1986)/Top Gun (1986).mkv' },
      { rel: 'extras/Top Gun_t02.mkv', dest: 'Top Gun (1986)/extras/Commentary.mkv', audio: [2] },
    ])
    const bad = await app.call<Plan>('previewVideoSave', input([
      { rel: 'Top-Gun (1986).mkv', role: 'main', audio: [] },
      { rel: 'extras/Top Gun_t02.mkv', role: 'extra', audio: [2, 11] },
    ]))
    expect(bad.plan.errors).toEqual(['Keep at least one audio track in Top-Gun (1986).mkv.', 'extras/Top Gun_t02.mkv has no audio track 12.'])
  })

  it('saves the commentary copy as a bonus feature with just the commentary track', async () => {
    const { taskId } = await app.call<{ taskId: number }>('saveVideo', input([
      { rel: 'Top-Gun (1986).mkv', role: 'main', audio: [0] }, // and the movie without its German dub
      { rel: 'extras/Top Gun_t02.mkv', role: 'extra', extraFolder: 'extras', name: 'Commentary', audio: [2] },
    ]))
    const task = await finished(taskId)
    expect(task).toMatchObject({ status: 'done', message: expect.stringContaining('Saved 2 file(s)') })

    const folder = path.join(app.root, 'nas/movies/Top Gun (1986)')
    expect(streams(path.join(folder, 'extras/Commentary.mkv'))).toEqual({
      types: ['video', 'audio', 'subtitle'],
      audio: [{ language: 'eng', title: 'Stereo', default: 1 }],
      chapters: ['One', 'Two'],
    })
    expect(streams(path.join(folder, 'Top Gun (1986).mkv')).audio).toEqual([{ language: 'eng', title: 'Surround 5.1', default: 1 }])
    // No half-written or hidden files, and the rip has left staging
    expect(readdirSync(folder).sort()).toEqual(['Top Gun (1986).mkv', 'extras'])
    expect(readdirSync(path.join(folder, 'extras'))).toEqual(['Commentary.mkv'])
    expect(existsSync(path.join(app.root, 'completed', RIP))).toBe(false)
  }, 30_000)

  it('saves a commentary found in the movie as its own bonus feature, and the movie without it', async () => {
    const rip = 'movies/Ronin (1998)'
    const id = Buffer.from(rip).toString('base64url')
    makeTitle(path.join(app.root, 'completed', rip, 'title_t00.mkv'))
    // The check listens to every track (these test tones are nothing like a commentary)
    const check = await app.call<{ tracks: { track: number; verdict: string; commentary: boolean }[] }>('checkAudio', { id, rel: 'title_t00.mkv' }, { method: 'GET' })
    expect(check.tracks.map((t) => [t.track, t.commentary])).toEqual([[0, false], [1, false], [2, false]])
    expect(check.tracks[0].verdict).toBe('main')

    const files = [{ rel: 'title_t00.mkv', role: 'main', commentary: [2] }]
    const p = await app.call<Plan>('previewVideoSave', input(files, { id, title: 'Ronin', year: '1998' }))
    expect(p.plan.errors).toEqual([])
    expect(p.plan.moves).toEqual([
      { rel: 'title_t00.mkv', dest: 'Ronin (1998)/Ronin (1998).mkv', audio: [0, 1] },
      { rel: 'title_t00.mkv', dest: 'Ronin (1998)/extras/Ronin (1998) - Commentary.mkv', audio: [2], copy: true },
    ])
    const { taskId } = await app.call<{ taskId: number }>('saveVideo', input(files, { id, title: 'Ronin', year: '1998' }))
    expect(await finished(taskId)).toMatchObject({ status: 'done', message: expect.stringContaining('Saved 2 file(s)') })

    const folder = path.join(app.root, 'nas/movies/Ronin (1998)')
    expect(streams(path.join(folder, 'Ronin (1998).mkv')).audio).toEqual([
      { language: 'eng', title: 'Surround 5.1', default: 1 },
      { language: 'ger', title: 'Surround 5.1', default: 0 },
    ])
    expect(streams(path.join(folder, 'extras/Ronin (1998) - Commentary.mkv'))).toEqual({
      types: ['video', 'audio', 'subtitle'],
      audio: [{ language: 'eng', title: 'Stereo', default: 1 }],
      chapters: ['One', 'Two'],
    })
    expect(readdirSync(path.join(folder, 'extras'))).toEqual(['Ronin (1998) - Commentary.mkv'])
    expect(existsSync(path.join(app.root, 'completed', rip))).toBe(false)
  }, 30_000)

  it('takes the commentary back off the NAS when its title can\'t be saved, so saving again works', async () => {
    const rip = 'tv/Avatar (2005)'
    const id = Buffer.from(rip).toString('base64url')
    makeTitle(path.join(app.root, 'completed', rip, 'title_t00.mkv'))
    // The season folder can't be written to: the episode fails after its commentary was copied
    const season = path.join(app.root, 'nas/tv/Avatar (2005)/Season 01')
    mkdirSync(season, { recursive: true })
    chmodSync(season, 0o555)
    try {
      const files = [{ rel: 'title_t00.mkv', role: 'episode', order: 0, audio: [0, 2], commentary: [2] }]
      const { taskId } = await app.call<{ taskId: number }>('saveVideo', input(files, { id, type: 'tv', title: 'Avatar', year: '2005', season: 1, firstEpisode: 1 }))
      expect(await finished(taskId)).toMatchObject({ status: 'failed' })
      expect(readdirSync(path.join(app.root, 'nas/tv/Avatar (2005)/extras'))).toEqual([])
      expect(existsSync(path.join(app.root, 'completed', rip, 'title_t00.mkv'))).toBe(true)
    } finally {
      chmodSync(season, 0o755)
    }
  }, 30_000)

  it('rewrites a movie already in the library in place, then renames it', async () => {
    makeTitle(path.join(app.root, 'nas/movies/Heat (1995)/Heat_t00.mkv'))
    // It's rewritten in place, so a commentary can't be split off it
    const split = await app.call<Plan>('previewVideoSave', {
      ...input([{ rel: 'Heat_t00.mkv', role: 'main', commentary: [2] }]),
      id: libraryId('Heat (1995)'), label: '', title: 'Heat', year: '1995',
    })
    expect(split.plan.errors).toEqual([expect.stringContaining('only works for a new rip')])
    const { taskId } = await app.call<{ taskId: number }>('saveVideo', {
      ...input([{ rel: 'Heat_t00.mkv', role: 'main', audio: [1] }]),
      id: libraryId('Heat (1995)'), label: '', title: 'Heat', year: '1995',
    })
    const task = await finished(taskId)
    expect(task).toMatchObject({ status: 'done', message: expect.stringContaining('1 rewritten with fewer audio tracks') })
    const folder = path.join(app.root, 'nas/movies/Heat (1995)')
    expect(readdirSync(folder)).toEqual(['Heat (1995).mkv'])
    expect(streams(path.join(folder, 'Heat (1995).mkv'))).toMatchObject({ types: ['video', 'audio', 'subtitle'], audio: [{ language: 'ger', default: 1 }] })
  }, 30_000)
})
