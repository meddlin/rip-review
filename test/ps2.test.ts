import { describe, expect, it } from 'vitest'
import { gameFileName, parseSystemCnf, regionOfSerial, serialFromBoot } from '../src/lib/ps2'
import { PS1_CNF, PS2_CNF } from './iso'

describe('parseSystemCnf', () => {
  it('reads a PlayStation 2 disc: boot file, serial, version and video mode', () => {
    expect(parseSystemCnf(PS2_CNF)).toEqual({ platform: 'ps2', boot: 'cdrom0:\\SCUS_971.13;1', serial: 'SCUS-97113', version: '1.00', videoMode: 'NTSC' })
  })
  it('reads a PlayStation disc from its BOOT line', () => {
    expect(parseSystemCnf(PS1_CNF)).toMatchObject({ platform: 'ps1', serial: 'SCUS-94426', version: '', videoMode: '' })
  })
  it('accepts lower case keys, extra spaces and Unix line ends', () => {
    expect(parseSystemCnf('  boot2=cdrom0:\\SLES_523.53;1\nvmode =PAL\n')).toMatchObject({ platform: 'ps2', serial: 'SLES-52353', videoMode: 'PAL' })
  })
  it('is null for a SYSTEM.CNF that boots nothing', () => {
    expect(parseSystemCnf('VER = 1.00\n')).toBeNull()
    expect(parseSystemCnf('')).toBeNull()
  })
})

describe('serialFromBoot', () => {
  it.each([
    ['cdrom0:\\SLUS_203.12;1', 'SLUS-20312'],
    ['cdrom:\\SCES_000.01;1', 'SCES-00001'],
    ['cdrom:SLPS_015.04;1', 'SLPS-01504'],
    ['cdrom0:\\slus_211.13;1', 'SLUS-21113'],
  ])('%s -> %s', (boot, serial) => expect(serialFromBoot(boot)).toBe(serial))
  it('is null for a boot file that is not a product code', () => {
    expect(serialFromBoot('cdrom0:\\MAIN.ELF;1')).toBeNull()
  })
})

describe('regionOfSerial', () => {
  it('goes by the prefix', () => {
    expect(regionOfSerial('SLUS-20312')).toBe('USA')
    expect(regionOfSerial('SCES-50001')).toBe('Europe')
    expect(regionOfSerial('SLPM-65001')).toBe('Japan / Asia')
    expect(regionOfSerial('SCKA-20001')).toBe('Korea')
    expect(regionOfSerial('ABCD-12345')).toBe('')
    expect(regionOfSerial(null)).toBe('')
  })
})

describe('gameFileName', () => {
  it("keeps redump's names as they are", () => {
    expect(gameFileName('Bouncer, The (Europe) (En,Fr,De,Es,It)')).toBe('Bouncer, The (Europe) (En,Fr,De,Es,It)')
  })
  it('drops characters a NAS refuses, and trailing dots', () => {
    expect(gameFileName('  Ratchet: Up Your Arsenal / Disc 1?  ')).toBe('Ratchet Up Your Arsenal Disc 1')
    expect(gameFileName('Okami...')).toBe('Okami')
    expect(gameFileName('.hack Infection')).toBe('hack Infection')
    expect(gameFileName(' / ')).toBe('')
  })
})
