// beets does the music filing: tags, cover art, genre, folder names, MP3 copy.
// The app always tells beets exactly which release to use, so it never prompts.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { config } from './config'
import { assertInside, run } from './util'

// Applied on top of the normal beets config for app imports: the user already chose the
// release, so treat it as a strong match and never ask.
const OVERLAY = `import:\n  timid: no\n  quiet: yes\n  quiet_fallback: skip\n  duplicate_action: skip\nmatch:\n  strong_rec_thresh: 1.0\n`

async function overlayPath() {
  const p = path.join(config.stateDir, 'beets-overlay.yaml')
  await fs.mkdir(config.stateDir, { recursive: true })
  await fs.writeFile(p, OVERLAY)
  return p
}

async function beet(args: string[], overlay = false) {
  const full = overlay ? ['-c', await overlayPath(), ...args] : args
  const r = await run(config.beet, full, { timeoutMs: 30 * 60_000 })
  return { ...r, output: (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '') }
}

export type LibraryAlbum = { id: string; albumartist: string; album: string; year: string; mbAlbumId: string; path: string }

const SEP = '\u001f'
async function listAlbums(query: string[]): Promise<LibraryAlbum[]> {
  const r = await beet(['ls', '-a', '-f', ['$id', '$albumartist', '$album', '$year', '$mb_albumid', '$path'].join(SEP), ...query])
  if (r.code !== 0) throw new Error(`beet ls failed: ${r.output.slice(-400)}`)
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id, albumartist, album, year, mbAlbumId, p] = line.split(SEP)
      // beets prints an unknown year as 0000
      return { id, albumartist, album, year: /^0+$/.test(year) ? '' : year, mbAlbumId, path: p }
    })
}

export const libraryAlbums = (search = '') => listAlbums(search.trim() ? search.trim().split(/\s+/) : [])
export const albumsByMbid = (mbid: string) => listAlbums([`mb_albumid:${mbid}`])
export async function albumById(id: string) {
  if (!/^\d+$/.test(id)) throw new Error('Bad album id')
  const [a] = await listAlbums([`id:${id}`])
  if (!a) throw new Error('Album not found in the beets library.')
  return a
}

/** Import one staging folder as the chosen MusicBrainz release (or as-is when mbid is null). */
export async function importAlbum(dir: string, mbid: string | null) {
  assertInside(config.musicStaging, dir)
  const args = mbid ? ['import', '-S', mbid, dir] : ['import', '-A', dir]
  const r = await beet(args, true)
  const left = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => /\.(flac|mp3|ogg|m4a|wav|opus)$/i.test(f))
  if (left.length) throw new Error(`beets did not import the album (it may already be in the library).\n${r.output.slice(-1500)}`)
  return r.output
}

/** Change fields of an album already in the library (beets rewrites tags and renames folders). */
export async function modifyAlbum(id: string, fields: Record<string, string>) {
  const allowed = ['albumartist', 'album', 'year', 'genre']
  const args = Object.entries(fields)
    .filter(([k]) => allowed.includes(k))
    .map(([k, v]) => `${k}=${v}`)
  if (!args.length) return ''
  const r = await beet(['modify', '-y', '-a', `id:${id}`, ...args])
  if (r.code !== 0) throw new Error(r.output.slice(-1500))
  return r.output
}

/** Re-tag an album already in the library with a different MusicBrainz release. */
export async function rematchAlbum(id: string, mbid: string) {
  const r = await beet(['import', '-L', '-S', mbid, `album_id:${id}`], true)
  if (r.code !== 0) throw new Error(r.output.slice(-1500))
  return r.output
}

/** Delete the MP3 copy of a FLAC album folder (and any artist folder left empty). */
export async function removeMp3Copy(flacAlbumPath: string) {
  const rel = path.relative(config.musicFlacDir, flacAlbumPath)
  if (!rel || rel.startsWith('..')) return
  const mp3Dir = path.join(config.musicMp3Dir, rel)
  assertInside(config.musicMp3Dir, mp3Dir)
  await fs.rm(mp3Dir, { recursive: true, force: true })
  try {
    await fs.rmdir(path.dirname(mp3Dir)) // only succeeds when empty
  } catch {}
}

/** Rebuild an album's MP3 copy: delete its MP3 folder, then convert again from the FLACs. */
export async function rebuildMp3(id: string) {
  await removeMp3Copy((await albumById(id)).path)
  return syncMp3([`id:${id}`])
}

/** Make MP3 copies of albums that don't have them yet (existing files are skipped). */
export async function syncMp3(query: string[] = []) {
  const r = await beet(['convert', '-y', '-a', ...query])
  if (r.code !== 0) throw new Error(`beet convert failed: ${r.output.slice(-1500)}`)
  return r.output
}
