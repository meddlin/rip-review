import { describe, expect, it } from 'vitest'
import {
  barcodeKey,
  checkDigit,
  barcodeVariants,
  cleanBarcode,
  optionalBarcode,
  releaseFormat,
  releaseSeason,
  rowsForBarcode,
  upcEToUpcA,
  type BarcodeMedia,
} from '../src/lib/barcode'
import { filterTracker, type TrackerItem } from '../src/lib/tracker'

describe('checkDigit', () => {
  it('computes the last digit of UPC-A, EAN-13 and EAN-8 barcodes', () => {
    expect(checkDigit('78693688924')).toBe('6')
    expect(checkDigit('505189200235')).toBe('6')
    expect(checkDigit('9638507')).toBe('4')
  })
})

describe('cleanBarcode', () => {
  it('accepts UPC-A, EAN-13 and EAN-8 with a correct check digit', () => {
    expect(cleanBarcode('786936889246')).toBe('786936889246') // Heat, 4K (UPC-A)
    expect(cleanBarcode('0786936889246')).toBe('786936889246') // the same as EAN-13: kept as the UPC-A printed on the case
    expect(cleanBarcode('5051892002356')).toBe('5051892002356') // a European EAN-13
    expect(cleanBarcode('96385074')).toBe('96385074') // EAN-8
  })

  it('drops spaces and dashes, as printed under the bars or typed', () => {
    expect(cleanBarcode(' 7 86936 88924 6 ')).toBe('786936889246')
    expect(cleanBarcode('786936-889246')).toBe('786936889246')
  })

  it('catches a misread digit with the check digit', () => {
    expect(() => cleanBarcode('786936889247')).toThrow("786936889247 isn't a valid barcode: its last digit doesn't check out.")
    expect(() => cleanBarcode('786936898246')).toThrow("isn't a valid barcode") // two digits swapped
  })

  it('explains what is wrong with other input', () => {
    expect(() => cleanBarcode('')).toThrow('Type or scan a barcode.')
    expect(() => cleanBarcode('  ')).toThrow('Type or scan a barcode.')
    expect(() => cleanBarcode('Heat')).toThrow('A barcode is only digits (got "Heat").')
    expect(() => cleanBarcode('12345')).toThrow('A disc barcode has 12 or 13 digits (got 5).')
    expect(() => cleanBarcode('12345678901234')).toThrow('(got 14)')
    expect(() => cleanBarcode(786936889246)).toThrow('Barcode must be text.')
    expect(() => cleanBarcode(null)).toThrow('Barcode must be text.')
  })

  it('optionalBarcode allows no barcode at all', () => {
    for (const blank of [undefined, null, '', '  ']) expect(optionalBarcode(blank)).toBe('')
    expect(optionalBarcode('786936889246')).toBe('786936889246')
    expect(() => optionalBarcode('123')).toThrow('12 or 13 digits')
  })
})

describe('UPC-A and EAN-13 are the same product', () => {
  it('gives a 12-digit UPC-A and its EAN-13 the same key', () => {
    expect(barcodeKey('786936889246')).toBe('0786936889246')
    expect(barcodeKey('0786936889246')).toBe('0786936889246')
    expect(barcodeKey('5051892002356')).toBe('5051892002356')
    expect(barcodeKey('96385074')).toBe('96385074')
  })

  it('looks a barcode up both ways', () => {
    expect(barcodeVariants('786936889246')).toEqual(['786936889246', '0786936889246'])
    expect(barcodeVariants('0786936889246')).toEqual(['0786936889246', '786936889246'])
    expect(barcodeVariants('5051892002356')).toEqual(['5051892002356'])
    expect(barcodeVariants('96385074')).toEqual(['96385074'])
  })
})

describe('upcEToUpcA', () => {
  // The sixth digit picks how the other five spread out over the UPC-A
  it('writes out each kind of UPC-E', () => {
    expect(upcEToUpcA('06543217')).toBe('065100004327') // 0-2 (Wikipedia's example: 654321)
    expect(upcEToUpcA('04252614')).toBe('042100005264') // 0-2
    expect(upcEToUpcA('01234531')).toBe('012300000451') // 3
    expect(upcEToUpcA('01234543')).toBe('012340000053') // 4
    expect(upcEToUpcA('01234558')).toBe('012345000058') // 5-9
    expect(upcEToUpcA('01234572')).toBe('012345000072') // 5-9
  })

  it('returns null for anything else', () => {
    expect(upcEToUpcA('06543218')).toBeNull() // wrong check digit
    expect(upcEToUpcA('26543217')).toBeNull() // the first digit must be 0 or 1
    expect(upcEToUpcA('0654321')).toBeNull()
  })

  it('gives codes cleanBarcode accepts', () => {
    for (const e of ['06543217', '04252614', '01234531', '01234543', '01234558']) expect(cleanBarcode(upcEToUpcA(e)!)).toHaveLength(12)
  })
})

describe('releaseSeason', () => {
  it('finds the season in a TV release name', () => {
    expect(releaseSeason('Season 1 Blu-ray')).toBe('Season 1')
    expect(releaseSeason('Season 1')).toBe('Season 1')
    expect(releaseSeason('season 10')).toBe('Season 10')
    expect(releaseSeason('Seasons 1-3')).toBe('Seasons 1-3')
    expect(releaseSeason('The Complete Seasons 1 & 2')).toBe('Seasons 1 & 2')
    expect(releaseSeason('The Complete Series')).toBe('Complete Series')
  })

  it('leaves anything else empty', () => {
    expect(releaseSeason('2022-4k')).toBe('')
    expect(releaseSeason('Ultimate Collector’s Edition 4K')).toBe('')
    expect(releaseSeason('')).toBe('')
  })
})

describe('releaseFormat', () => {
  const r = (title: string, ...formats: string[]) => ({ title, discs: formats.map((format) => ({ format })) })
  it('takes the best format on the discs', () => {
    expect(releaseFormat(r('Ultimate Collector’s Edition 4K', 'Blu-Ray', 'UHD', 'Blu-Ray'))).toBe('uhd')
    expect(releaseFormat(r('Heat Blu-Ray', 'Blu-ray'))).toBe('bluray')
    expect(releaseFormat(r('Season 1', 'DVD', 'DVD'))).toBe('dvd')
    expect(releaseFormat(r('Combo', 'DVD', 'BD'))).toBe('bluray')
  })

  it('trusts the release name for 4K releases whose discs say Blu-ray', () => {
    expect(releaseFormat(r('2022-4k', 'Blu-Ray', 'Blu-Ray'))).toBe('uhd')
    expect(releaseFormat(r('4K UHD + Blu-ray', 'Blu-Ray'))).toBe('uhd')
  })

  it('leaves it unset when nothing says', () => {
    expect(releaseFormat(r('Something'))).toBe('')
    expect(releaseFormat(r('Something', 'HD DVD?'))).toBe('dvd') // still a DVD of some kind
    expect(releaseFormat(r('Something', 'LaserDisc'))).toBe('')
  })
})

describe('rowsForBarcode', () => {
  // Shaped like TheDiscDB's answers (see the real ones in src/server/discdb.ts findByBarcode)
  const heat: BarcodeMedia = {
    title: 'Heat',
    year: 1995,
    type: 'Movie',
    releases: [
      { title: 'Ultimate Collector’s Edition 4K', year: 2022, upc: '786936889246', discs: [{ format: 'Blu-Ray' }, { format: 'UHD' }] },
      { title: 'Heat Blu-Ray', year: 2009, upc: '883929073337', discs: [{ format: 'Blu-ray' }] },
    ],
  }
  const show: BarcodeMedia = { title: '24', year: 2001, type: 'Series', releases: [{ title: 'Season 1', year: 2002, upc: '024543636960', discs: [{ format: 'DVD' }] }] }

  it('makes a row from the release with that barcode', () => {
    expect(rowsForBarcode('786936889246', [heat])).toEqual([{ kind: 'movie', title: 'Heat', year: '1995', edition: '', format: 'uhd', release: 'Ultimate Collector’s Edition 4K' }])
    expect(rowsForBarcode('883929073337', [heat])).toEqual([{ kind: 'movie', title: 'Heat', year: '1995', edition: '', format: 'bluray', release: 'Heat Blu-Ray' }])
  })

  it('matches a UPC-A scanned as EAN-13, and the other way round', () => {
    expect(rowsForBarcode('0786936889246', [heat])).toHaveLength(1)
    expect(rowsForBarcode('786936889246', [{ ...heat, releases: [{ ...heat.releases[0], upc: '0786936889246' }] }])).toHaveLength(1)
  })

  it('names the season of a TV release', () => {
    expect(rowsForBarcode('024543636960', [show])).toEqual([{ kind: 'tv', title: '24', year: '2001', edition: 'Season 1', format: 'dvd', release: 'Season 1' }])
  })

  it('makes one row per title for a box set listed under several', () => {
    const set = (title: string, year: number): BarcodeMedia => ({ title, year, type: 'Movie', releases: [{ title: 'Trilogy', year: 2010, upc: '025192093821', discs: [{ format: 'Blu-ray' }] }] })
    expect(rowsForBarcode('025192093821', [set('Back to the Future', 1985), set('Back to the Future Part II', 1989)]).map((r) => r.title)).toEqual([
      'Back to the Future',
      'Back to the Future Part II',
    ])
  })

  it('skips titles without that barcode, and odd data', () => {
    expect(rowsForBarcode('024543636960', [heat])).toEqual([])
    expect(rowsForBarcode('786936889246', [{ ...heat, title: '  ' }])).toEqual([])
    const noYear = rowsForBarcode('786936889246', [{ ...heat, year: null }])
    expect(noYear[0].year).toBe('')
    const noDiscs = rowsForBarcode('786936889246', [{ ...heat, releases: [{ title: 'X', year: null, upc: '786936889246', discs: [] }] }])
    expect(noDiscs[0].format).toBe('')
  })
})

describe('finding a row by its barcode', () => {
  const row = (over: Partial<TrackerItem>): TrackerItem => ({
    id: 1, kind: 'movie', title: 'Heat', year: '1995', edition: '', format: '', status: 'to_rip', issue: '', notes: '', upc: '',
    createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...over,
  })
  it('searches barcodes along with titles and notes', () => {
    const items = [row({ id: 1, upc: '786936889246' }), row({ id: 2, title: 'Paddington 2' })]
    expect(filterTracker(items, { status: 'all', kind: 'all', q: '786936889246' }).map((i) => i.id)).toEqual([1])
  })
})
