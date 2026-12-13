import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDir } from '../helpers'
import { buildZip } from '../iso'

const config = vi.hoisted(() => ({ stateDir: '', redumpPs2Url: 'http://redump.example/datfile/ps2/' }))
vi.mock('../../src/server/config', () => ({ config }))

const tmp = useTempDir()
const fetchMock = vi.fn()

// A cut-down redump datfile: a DVD game, a CD game (bin/cue) and one with an escaped name
const DAT = `<?xml version="1.0"?>
<datafile>
	<header>
		<name>Sony - PlayStation 2</name>
		<version>2026-06-15 03-41-38</version>
	</header>
	<game name="Ico (USA)">
		<category>Games</category>
		<rom name="Ico (USA).iso" size="4700000" crc="0" md5="AAAA" sha1="ABCDEF0123"/>
	</game>
	<game name="Tekken Tag Tournament (Europe) (v2.00)">
		<rom name="Tekken Tag Tournament (Europe) (v2.00).cue" size="121" crc="0" md5="1" sha1="2"/>
		<rom name="Tekken Tag Tournament (Europe) (v2.00).bin" size="699722352" crc="0" md5="3" sha1="4"/>
	</game>
	<game name="Ratchet &amp; Clank (USA)">
		<rom name="Ratchet &amp; Clank (USA).iso" size="4700000" crc="0" md5="bbbb" sha1="99"/>
	</game>
</datafile>`

let mod: typeof import('../../src/server/redump')
beforeEach(async () => {
  config.stateDir = tmp.path
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.resetModules() // forget the list loaded by the previous test
  mod = await import('../../src/server/redump')
})

const zipResponse = () => new Response(buildZip({ 'Sony - PlayStation 2 - Datfile (3).dat': DAT }))
const cacheFile = () => path.join(tmp.path, 'redump', 'ps2.dat')

describe('parseDat', () => {
  it('keeps DVD games and single-track CD games, with names unescaped and checksums in lower case', () => {
    const { version, entries } = mod.parseDat(DAT)
    expect(version).toBe('2026-06-15 03-41-38')
    expect(entries).toEqual([
      { name: 'Ico (USA)', media: 'dvd', size: 4700000, sha1: 'abcdef0123', md5: 'aaaa' },
      { name: 'Tekken Tag Tournament (Europe) (v2.00)', media: 'cd', size: 699722352, sha1: '4', md5: '3' },
      { name: 'Ratchet & Clank (USA)', media: 'dvd', size: 4700000, sha1: '99', md5: 'bbbb' },
    ])
  })
  it('leaves out CD games with audio tracks (several .bin files)', () => {
    const xml = '<game name="Dance"><rom name="Dance (Track 1).bin" size="2352" sha1="1"/><rom name="Dance (Track 2).bin" size="2352" sha1="2"/><rom name="Dance.cue" size="9" sha1="3"/></game>'
    expect(mod.parseDat(xml).entries).toEqual([])
  })
})

describe('unzipFile', () => {
  it('reads a deflated or stored file from a zip', () => {
    expect(mod.unzipFile(buildZip({ 'readme.txt': 'hi', 'list.dat': DAT }), '.dat').toString()).toBe(DAT)
    expect(mod.unzipFile(buildZip({ 'list.DAT': 'plain' }, true), '.dat').toString()).toBe('plain')
  })
  it('says what is wrong with a file it cannot read', () => {
    expect(() => mod.unzipFile(Buffer.from('not a zip at all, just some text here'), '.dat')).toThrow('Not a zip file.')
    expect(() => mod.unzipFile(buildZip({ 'readme.txt': 'hi' }), '.dat')).toThrow('No .dat file in the zip.')
  })
})

describe('ps2List', () => {
  it('downloads the list once, keeps it in STATE_DIR and uses that copy afterwards', async () => {
    fetchMock.mockResolvedValue(zipResponse())
    const list = await mod.ps2List()
    expect(fetchMock).toHaveBeenCalledWith(config.redumpPs2Url, expect.anything())
    expect(list.entries).toHaveLength(3)
    expect(await fs.readFile(cacheFile(), 'utf8')).toBe(DAT)
    await mod.ps2List()
    vi.resetModules()
    await (await import('../../src/server/redump')).ps2List() // after a restart too
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('accepts a plain .dat as well as a zip', async () => {
    fetchMock.mockResolvedValue(new Response(DAT))
    expect((await mod.ps2List()).entries).toHaveLength(3)
  })
  it('downloads it again once the copy is 30 days old, and keeps the old copy if that fails', async () => {
    await fs.mkdir(path.dirname(cacheFile()), { recursive: true })
    await fs.writeFile(cacheFile(), DAT.replace('Ico (USA)', 'Ico (Old)'))
    const old = new Date(Date.now() - 31 * 24 * 60 * 60_000)
    await fs.utimes(cacheFile(), old, old)
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect((await mod.ps2List()).entries[0].name).toBe('Ico (Old)')
    fetchMock.mockResolvedValueOnce(zipResponse())
    expect((await mod.ps2List()).entries[0].name).toBe('Ico (USA)')
  })
  it('throws, naming the address, when there is no copy and the download fails', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 503 }))
    await expect(mod.ps2List()).rejects.toThrow(`Couldn't download redump.org's PlayStation 2 list from ${config.redumpPs2Url} (HTTP 503).`)
    fetchMock.mockResolvedValue(new Response('<html>maintenance</html>'))
    await expect(mod.ps2List()).rejects.toThrow('the download has no PlayStation 2 discs in it')
  })
})

describe('matching', () => {
  it('finds discs of the same size, and the one whose checksum matches too', () => {
    const list = { ...mod.parseDat(DAT), fetchedAt: 0 }
    expect(mod.sameSize(list, 4700000).map((e) => e.name)).toEqual(['Ico (USA)', 'Ratchet & Clank (USA)'])
    expect(mod.exactMatch(list, 4700000, 'ABCDEF0123')?.name).toBe('Ico (USA)')
    expect(mod.exactMatch(list, 4700001, 'abcdef0123')).toBeNull()
    expect(mod.exactMatch(list, 4700000, 'ffff')).toBeNull()
  })
  it("matches a CD game by its number of sectors, never by checksum: redump's raw sectors are 2352 bytes, an ISO's 2048", () => {
    const list = { ...mod.parseDat(DAT), fetchedAt: 0 }
    const isoSize = (699722352 / 2352) * 2048
    expect(mod.sameSize(list, isoSize).map((e) => [e.name, e.media])).toEqual([['Tekken Tag Tournament (Europe) (v2.00)', 'cd']])
    expect(mod.sameSize(list, isoSize + 2048)).toEqual([])
    expect(mod.sameSize(list, 699722352)).toEqual([]) // the .bin's own size is not an ISO of it
    expect(mod.exactMatch(list, 699722352, '4')).toBeNull()
  })
})
