import { promises as fs } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readIsoFile, readIsoRoot } from '../../src/server/iso9660'
import { useTempDir } from '../helpers'
import { buildIso, PS2_CNF } from '../iso'

const tmp = useTempDir()
const write = async (image: Buffer, name = 'disc.iso') => {
  const file = path.join(tmp.path, name)
  await fs.writeFile(file, image)
  return file
}

describe('readIsoRoot', () => {
  it('lists the root folder and the volume name', async () => {
    const file = await write(buildIso({ 'SYSTEM.CNF': PS2_CNF, 'SCUS_971.13': 'x'.repeat(5000) }, { volumeId: 'ICO' }))
    const root = await readIsoRoot(file)
    expect(root?.volumeId).toBe('ICO')
    expect(root?.entries.map((e) => [e.name, e.size, e.dir])).toEqual([
      ['SYSTEM.CNF', PS2_CNF.length, false],
      ['SCUS_971.13', 5000, false],
    ])
  })
  it('reads a listing that spans several sectors', async () => {
    const files = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`FILE${String(i).padStart(3, '0')}.BIN`, 'x']))
    const root = await readIsoRoot(await write(buildIso({ ...files, 'SYSTEM.CNF': PS2_CNF }, { rootSectors: 3 })))
    expect(root?.entries).toHaveLength(81)
    expect(root?.entries.at(-1)?.name).toBe('SYSTEM.CNF')
  })
  it('is null for a file that is not an ISO 9660 image', async () => {
    expect(await readIsoRoot(await write(Buffer.alloc(40 * 2048)))).toBeNull()
    expect(await readIsoRoot(await write(Buffer.from('short')))).toBeNull()
  })
})

describe('readIsoFile', () => {
  it('reads a file from the root folder, whatever the case of its name', async () => {
    const file = await write(buildIso({ 'SYSTEM.CNF': PS2_CNF }, { volumeId: 'ICO' }))
    const got = await readIsoFile(file, 'system.cnf')
    expect(got?.volumeId).toBe('ICO')
    expect(got?.data.toString('latin1')).toBe(PS2_CNF)
  })
  it('is null when the file is missing or too big to be a settings file', async () => {
    const file = await write(buildIso({ 'BIG.CNF': Buffer.alloc(100 * 1024) }))
    expect(await readIsoFile(file, 'SYSTEM.CNF')).toBeNull()
    expect(await readIsoFile(file, 'BIG.CNF')).toBeNull()
  })
})
