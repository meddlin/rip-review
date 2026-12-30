// Saving a second version of a movie, and a movie split over two discs, next to a copy already on the NAS:
// the built app in its own process, with files on disk. Run with `npm run test:integration`.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type App } from './app'

let app: App
let bin = ''
const PATH = process.env.PATH
const LOTR = 'The Lord of the Rings - The Fellowship of the Ring (2001)'
const HEAT = 'Heat (1995) [tmdbid-949]'
type Plan = { plan: { errors: string[]; renames: { from: string; to: string }[] }; conflicts: string[]; problems: string[] }
type Task = { id: number; status: string; message: string }

const write = (rel: string) => {
  const file = path.join(app.root, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, rel) // each file holds its own first path, to tell them apart after renames
}
const movie = (folder: string) => path.join(app.root, 'nas/movies', folder)
const rip = (name: string, over: Record<string, unknown>) => {
  write(`completed/movies/${name}/title_t00.mkv`)
  return {
    id: Buffer.from(`movies/${name}`).toString('base64url'), label: name, type: 'movie', tmdbId: null, includeTmdbId: true,
    files: [{ rel: 'title_t00.mkv', role: 'main' }], ...over,
  }
}
async function finished(taskId: number) {
  for (let i = 0; i < 200; i++) {
    const t = (await app.call<Task[]>('getTasks', undefined, { method: 'GET' })).find((x) => x.id === taskId)
    if (t && (t.status === 'done' || t.status === 'failed')) return t
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Task ${taskId} did not finish`)
}

/** macOS has its own rsync, without the app's --info=progress2: use a stand-in that moves the file. */
function rsyncOnMac() {
  if (spawnSync('rsync', ['--info=help']).status === 0) return
  bin = mkdtempSync(path.join(os.tmpdir(), 'rip-review-bin-'))
  writeFileSync(path.join(bin, 'rsync'), '#!/bin/sh\n# rsync -t --info=progress2 --remove-source-files SRC DEST\ncp -p "$4" "$5" && rm "$4"\n', { mode: 0o755 })
  process.env.PATH = `${bin}${path.delimiter}${PATH}`
}

describe('versions of a movie', () => {
  beforeAll(async () => {
    rsyncOnMac()
    app = await startApp()
    mkdirSync(path.join(app.root, 'nas/tv'), { recursive: true })
    expect(await app.signIn()).toBe(true)
  })
  afterAll(async () => {
    await app?.stop()
    process.env.PATH = PATH
    if (bin) rmSync(bin, { recursive: true })
  })

  it('saves both discs of a split movie, queued one after the other, and labels the copy already there', async () => {
    write(`nas/movies/${LOTR}/${LOTR}.mkv`)
    write(`nas/movies/${LOTR}/${LOTR}.en.srt`)
    const lotr = { title: 'The Lord of the Rings: The Fellowship of the Ring', year: '2001', tmdbId: '120', versionLabel: 'Extended Version' }
    const disc1 = rip('LOTR_P1', { ...lotr, part: 1 })
    const disc2 = rip('LOTR_P2', { ...lotr, part: 2 })
    // Nothing is saved until the unlabelled copy gets a label
    await expect(app.call('saveVideo', disc1)).rejects.toThrow('Give the copy already on the NAS a version label too')
    expect(readdirSync(movie(LOTR)).sort()).toEqual([`${LOTR}.en.srt`, `${LOTR}.mkv`])

    const ids = await Promise.all([disc1, disc2].map((d) => app.call<{ taskId: number }>('saveVideo', { ...d, existingLabel: 'Theatrical' })))
    for (const { taskId } of ids) expect(await finished(taskId)).toMatchObject({ status: 'done' })
    expect(readdirSync(movie(LOTR)).sort()).toEqual([
      `${LOTR} - Extended Version - part1.mkv`,
      `${LOTR} - Extended Version - part2.mkv`,
      `${LOTR} - Theatrical.en.srt`,
      `${LOTR} - Theatrical.mkv`,
    ])
    expect(readFileSync(path.join(movie(LOTR), `${LOTR} - Theatrical.mkv`), 'utf8')).toBe(`nas/movies/${LOTR}/${LOTR}.mkv`)
    expect(readFileSync(path.join(movie(LOTR), `${LOTR} - Extended Version - part2.mkv`), 'utf8')).toContain('LOTR_P2')
  })

  it('names versions after a folder with a [tmdbid-…] tag, with the copies already there', async () => {
    write(`nas/movies/${HEAT}/Heat (1995).mkv`)
    write(`nas/movies/${HEAT}/Heat (1995) - 1080p.mkv`)
    const heat = rip('HEAT', { title: 'Heat', year: '1995', tmdbId: '949' })
    // The same version again, under its name from before
    const again = await app.call<Plan>('previewVideoSave', { ...heat, versionLabel: '1080p' })
    expect(again.conflicts).toEqual([`${HEAT}/${HEAT} - 1080p.mkv`])
    const { taskId } = await app.call<{ taskId: number }>('saveVideo', { ...heat, versionLabel: '4K' })
    expect(await finished(taskId)).toMatchObject({ status: 'done' })
    expect(readdirSync(movie(HEAT)).sort()).toEqual([`${HEAT} - 1080p.mkv`, `${HEAT} - 4K.mkv`, `${HEAT}.mkv`])
  })

  it('keeps versions named after the folder when it is renamed on the Library page', async () => {
    await app.call('renameMovie', { name: HEAT, title: 'Heat', year: '1995', tmdbId: null, includeTmdbId: false })
    expect(readdirSync(movie('Heat (1995)')).sort()).toEqual(['Heat (1995) - 1080p.mkv', 'Heat (1995) - 4K.mkv', 'Heat (1995).mkv'])
    await app.call('renameMovie', { name: 'Heat (1995)', title: 'Heat', year: '1995', tmdbId: '949', includeTmdbId: true })
    expect(readdirSync(movie(HEAT)).sort()).toEqual([`${HEAT} - 1080p.mkv`, `${HEAT} - 4K.mkv`, `${HEAT}.mkv`])
  })
})
