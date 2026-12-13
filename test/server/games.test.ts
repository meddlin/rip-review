import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { backdate, makeFiles, useTempDir } from '../helpers'
import { buildIso, PS1_CNF, PS2_CNF } from '../iso'

const config = vi.hoisted(() => ({ completed: '', gamesDir: '', settleMinutes: 10 }))
vi.mock('../../src/server/config', () => ({ config }))

import { findGameIso, gameDest, gameDisc, gameSource, hashIso, knownSha1, listGameRips } from '../../src/server/games'

const tmp = useTempDir()
const decode = (id: string) => Buffer.from(id, 'base64url').toString('utf8')

beforeEach(() => {
  config.completed = path.join(tmp.path, 'completed')
  config.gamesDir = path.join(tmp.path, 'nas', 'games')
})

async function putIso(rel: string, image: Buffer) {
  const file = path.join(config.completed, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, image)
  return file
}

describe('gameDisc', () => {
  it("reads a PS2 image's SYSTEM.CNF and volume name", async () => {
    const file = await putIso('unidentified/ICO/ICO.iso', buildIso({ 'SYSTEM.CNF': PS2_CNF }, { volumeId: 'ICO' }))
    expect(await gameDisc(file)).toMatchObject({ platform: 'ps2', serial: 'SCUS-97113', volumeId: 'ICO' })
  })
  it('is null for a data disc that is not a game, and for a file that is no ISO at all', async () => {
    expect(await gameDisc(await putIso('unidentified/PHOTOS/PHOTOS.iso', buildIso({ 'README.TXT': 'hi' })))).toBeNull()
    expect(await gameDisc(await putIso('unidentified/JUNK/JUNK.iso', Buffer.from('junk')))).toBeNull()
    expect(await gameDisc(path.join(tmp.path, 'missing.iso'))).toBeNull()
  })
  it('reads the file again once it has changed', async () => {
    const file = await putIso('unidentified/ICO/ICO.iso', Buffer.from('still being written'))
    expect(await gameDisc(file)).toBeNull()
    await fs.writeFile(file, buildIso({ 'SYSTEM.CNF': PS2_CNF }))
    const later = new Date(Date.now() + 5000)
    await fs.utimes(file, later, later)
    expect(await gameDisc(file)).toMatchObject({ platform: 'ps2' })
  })
})

describe('listGameRips', () => {
  it('lists folders holding a PlayStation image, and leaves video rips and other data discs alone', async () => {
    await putIso('unidentified/ICO/ICO.iso', buildIso({ 'SYSTEM.CNF': PS2_CNF }, { volumeId: 'ICO' }))
    await putIso('unidentified/CRASH/CRASH.iso', buildIso({ 'SYSTEM.CNF': PS1_CNF }))
    await putIso('unidentified/PHOTOS/PHOTOS.iso', buildIso({ 'README.TXT': 'hi' }))
    await makeFiles(config.completed, { 'movies/Heat (1995)/title_t00.mkv': 'x', 'unidentified/ICO/ICO.log': 'log' })
    await backdate(path.join(config.completed, 'unidentified/ICO'), 60)

    const games = await listGameRips()
    expect(games.map((g) => [decode(g.id), g.platform, g.serial, g.iso, g.settled])).toEqual([
      ['unidentified/CRASH', 'ps1', 'SCUS-94426', 'CRASH.iso', false],
      ['unidentified/ICO', 'ps2', 'SCUS-97113', 'ICO.iso', true],
    ])
    expect(games[1]).toMatchObject({ kind: 'unidentified', name: 'ICO', fileCount: 2 })
    expect(games[1].isoSize).toBe((await fs.stat(path.join(config.completed, 'unidentified/ICO/ICO.iso'))).size)
  })
  it('returns nothing when staging is empty', async () => {
    expect(await listGameRips()).toEqual([])
  })
})

describe('findGameIso and gameSource', () => {
  it('picks the game image among the files in a folder', async () => {
    await putIso('unidentified/MIX/a-notes.iso', buildIso({ 'README.TXT': 'hi' }))
    await putIso('unidentified/MIX/b-game.iso', buildIso({ 'SYSTEM.CNF': PS2_CNF }))
    expect((await findGameIso(path.join(config.completed, 'unidentified/MIX')))?.iso).toBe('b-game.iso')
  })
  it('accepts only a folder directly under a kind, holding a game', async () => {
    await putIso('unidentified/ICO/ICO.iso', buildIso({ 'SYSTEM.CNF': PS2_CNF }))
    await makeFiles(config.completed, { 'movies/Heat (1995)/title_t00.mkv': 'x' })
    const toId = (rel: string) => Buffer.from(rel).toString('base64url')
    expect(await gameSource(toId('unidentified/ICO'))).toMatchObject({ kind: 'unidentified', iso: path.join(config.completed, 'unidentified/ICO/ICO.iso') })
    await expect(gameSource(toId('movies/Heat (1995)'))).rejects.toThrow('no longer in staging')
    await expect(gameSource(toId('unidentified'))).rejects.toThrow('Unknown rip')
    await expect(gameSource(toId('../outside'))).rejects.toThrow('Invalid path')
  })
})

describe('hashIso', () => {
  it("computes the image's SHA-1 and remembers it until the file changes", async () => {
    const image = buildIso({ 'SYSTEM.CNF': PS2_CNF }, { padTo: 9 * 1024 * 1024 })
    const file = await putIso('unidentified/ICO/ICO.iso', image)
    expect(await knownSha1(file)).toBeNull()
    const progress = vi.fn()
    const sha1 = await hashIso(file, progress)
    expect(sha1).toBe(createHash('sha1').update(image).digest('hex'))
    expect(await knownSha1(file)).toBe(sha1)
    await fs.appendFile(file, 'more')
    expect(await knownSha1(file)).toBeNull()
  })
})

describe('gameDest', () => {
  it('files a game as GAMES_DIR/ps2/<name>.iso, with the name made safe', () => {
    expect(gameDest('ps2', 'Ico (USA)')).toEqual({ root: path.join(config.gamesDir, 'ps2'), dest: path.join(config.gamesDir, 'ps2', 'Ico (USA).iso'), rel: 'ps2/Ico (USA).iso' })
    expect(gameDest('ps2', '../../etc/passwd').rel).toBe('ps2/etc passwd.iso')
    expect(() => gameDest('ps2', '  ')).toThrow('Enter a name for the game.')
  })
})
