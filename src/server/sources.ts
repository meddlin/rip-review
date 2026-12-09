// Where a video under review lives: a rip waiting in staging, or a movie folder already in
// the library (reviewed again to sort out its titles). Both are addressed by one id.
import path from 'node:path'
import { config } from './config'
import type { RipKind } from './staging'
import { assertInside, fromId, toId } from './util'

const LIBRARY = 'library/movies/'

export type VideoSource =
  | { origin: 'staging'; folder: string; kind: RipKind }
  | { origin: 'library'; folder: string; kind: 'movies'; name: string }

/** Review id for a movie folder already on the NAS. */
export const libraryMovieId = (name: string) => toId(LIBRARY + name)

export function videoSource(id: string): VideoSource {
  const rel = Buffer.from(id, 'base64url').toString('utf8')
  if (rel.startsWith(LIBRARY)) {
    const name = rel.slice(LIBRARY.length)
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) throw new Error('Invalid path')
    const folder = path.join(config.moviesDir, name)
    assertInside(config.moviesDir, folder)
    return { origin: 'library', folder, kind: 'movies', name }
  }
  const folder = fromId(config.completed, id)
  const kind = path.relative(config.completed, folder).split(path.sep)[0] as RipKind
  if (!['movies', 'tv', 'unidentified'].includes(kind)) throw new Error('Unknown rip')
  return { origin: 'staging', folder, kind }
}

/** A file inside a rip or library folder, by review id and its path in the folder (no ../ escapes). */
export function videoFile(id: string, rel: string): string {
  const { folder } = videoSource(id)
  const file = path.resolve(folder, rel)
  if (!file.startsWith(folder + path.sep)) throw new Error('Invalid path')
  return file
}
