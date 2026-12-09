import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const config = vi.hoisted(() => ({ completed: '/home/arm/media/completed', moviesDir: '/mnt/nas/movies' }))
vi.mock('../../src/server/config', () => ({ config }))

import { libraryMovieId, videoFile, videoSource } from '../../src/server/sources'
import { toId } from '../../src/server/util'

beforeEach(() => {
  config.completed = '/home/arm/media/completed'
  config.moviesDir = '/mnt/nas/movies'
})

describe('videoSource', () => {
  it('finds a rip in staging', () => {
    expect(videoSource(toId('movies/HEAT_1995'))).toEqual({ origin: 'staging', folder: path.join(config.completed, 'movies/HEAT_1995'), kind: 'movies' })
    expect(videoSource(toId('unidentified/DISC')).kind).toBe('unidentified')
  })
  it('finds a movie folder in the library', () => {
    expect(videoSource(libraryMovieId('The Blues Brothers'))).toEqual({
      origin: 'library',
      folder: '/mnt/nas/movies/The Blues Brothers',
      kind: 'movies',
      name: 'The Blues Brothers',
    })
  })
  it('refuses anything outside staging or the movies library', () => {
    expect(() => videoSource(toId('other/x'))).toThrow('Unknown rip')
    expect(() => videoSource(toId('../../etc'))).toThrow()
    for (const name of ['', '.', '..', '../tv', 'a/b', 'a\\b']) expect(() => videoSource(libraryMovieId(name))).toThrow('Invalid path')
  })
})

describe('videoFile', () => {
  it('finds a file inside a rip or library folder', () => {
    expect(videoFile(toId('movies/TOP_GUN'), 'extras/Top Gun_t02.mkv')).toBe(path.join(config.completed, 'movies/TOP_GUN/extras/Top Gun_t02.mkv'))
    expect(videoFile(libraryMovieId('Heat (1995)'), 'title_t00.mkv')).toBe('/mnt/nas/movies/Heat (1995)/title_t00.mkv')
  })
  it('refuses paths that leave the folder', () => {
    for (const rel of ['', '.', '../HEAT/x.mkv', '/etc/passwd', 'extras/../../x.mkv']) expect(() => videoFile(toId('movies/TOP_GUN'), rel)).toThrow('Invalid path')
  })
})
