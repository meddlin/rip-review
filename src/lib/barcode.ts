// Disc barcodes (UPC and EAN, the numbers under the bars on the back of the case) for the tracker's Scan
// mode, and turning a TheDiscDB release found by its barcode into a tracker row. Pure: no I/O.
import type { DdbMedia, DdbRelease } from './discdb'
import type { TrackerInput, TrackerItem } from './tracker'

/** The check digit (the last one) of a GTIN, i.e. UPC-A, EAN-13 or EAN-8, from the digits before it. */
export function checkDigit(body: string) {
  let sum = 0
  // Weights 3, 1, 3, 1... counted from the right of the body
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1)
  return String((10 - (sum % 10)) % 10)
}

/**
 * A UPC-E barcode (8 digits, the short form on small packages) written out as the 12-digit UPC-A it stands
 * for. Returns null for anything that isn't a valid UPC-E.
 */
export function upcEToUpcA(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null
  const [ns, d1, d2, d3, d4, d5, d6, check] = upce
  let body: string
  if (d6 <= '2') body = `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}`
  else if (d6 === '3') body = `${ns}${d1}${d2}${d3}00000${d4}${d5}`
  else if (d6 === '4') body = `${ns}${d1}${d2}${d3}${d4}00000${d5}`
  else body = `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}`
  return checkDigit(body) === check ? body + check : null
}

/**
 * Check a barcode typed in or read by the camera and return its digits. Spaces and dashes are dropped.
 * Accepts UPC-A (12 digits), EAN-13 (13) and EAN-8 (8), with a correct check digit. An EAN-13 starting
 * with 0 is a UPC-A (readers often report one that way), so it comes back as the 12 digits printed on the
 * case. Throws an Error with a message for the user.
 */
export function cleanBarcode(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Barcode must be text.')
  const code = raw.replace(/[\s-]/g, '')
  if (!code) throw new Error('Type or scan a barcode.')
  if (!/^\d+$/.test(code)) throw new Error(`A barcode is only digits (got "${raw.trim().slice(0, 30)}").`)
  if (![8, 12, 13].includes(code.length)) throw new Error(`A disc barcode has 12 or 13 digits (got ${code.length}).`)
  if (checkDigit(code.slice(0, -1)) !== code.slice(-1)) throw new Error(`${code} isn't a valid barcode: its last digit doesn't check out. Check for a misread digit.`)
  return code.length === 13 && code.startsWith('0') ? code.slice(1) : code
}

/** A row's barcode: empty, or a valid barcode as cleanBarcode returns it. */
export function optionalBarcode(raw: unknown): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return ''
  return cleanBarcode(raw)
}

/**
 * One product's barcode as 13 digits. A 12-digit UPC-A is the same product as the EAN-13 with a 0 in front
 * (scanners and databases write it either way), so both give the same key.
 */
export function barcodeKey(code: string) {
  return code.length === 12 ? `0${code}` : code
}

/** The ways a barcode may be written in a catalogue: a UPC-A also as its EAN-13, and the other way round. */
export function barcodeVariants(code: string): string[] {
  if (code.length === 12) return [code, `0${code}`]
  if (code.length === 13 && code.startsWith('0')) return [code, code.slice(1)]
  return [code]
}

/**
 * The season or set a TV release covers, from its name in TheDiscDB: "Season 1 Blu-ray" -> "Season 1",
 * "seasons 1-3" -> "Seasons 1-3", "The Complete Series" -> "Complete Series". Anything else -> "".
 */
export function releaseSeason(releaseTitle: string): string {
  const s = releaseTitle.match(/\b(seasons?)\s*(\d{1,3}(?:\s*(?:-|–|—|&|,|and|to|through)\s*\d{1,3})*)/i)
  if (s) return `${s[1][0].toUpperCase()}${s[1].slice(1).toLowerCase()} ${s[2].replace(/\s+/g, ' ').trim()}`
  if (/\bcomplete\s+series\b/i.test(releaseTitle)) return 'Complete Series'
  return ''
}

/** DVD, Blu-ray or 4K UHD from a release's discs (and its name, since some 4K releases list their discs as Blu-ray). */
export function releaseFormat(release: Pick<DdbRelease, 'title'> & { discs: { format: string }[] }): TrackerInput['format'] {
  const formats = release.discs.map((d) => d.format.toLowerCase().replace(/[^a-z0-9]/g, ''))
  if (formats.some((f) => f.includes('uhd') || f.includes('4k')) || /\b(?:4k|uhd)\b/i.test(release.title)) return 'uhd'
  if (formats.some((f) => f.includes('bluray') || f === 'bd')) return 'bluray'
  if (formats.some((f) => f.includes('dvd'))) return 'dvd'
  return ''
}

export type BarcodeMedia = Pick<DdbMedia, 'title' | 'year' | 'type'> & { releases: (Pick<DdbRelease, 'title' | 'year' | 'upc'> & { discs: { format: string }[] })[] }

/**
 * What a barcode found in TheDiscDB adds to the tracker: one row per title with a release carrying that
 * barcode (a box set of several movies is listed under each of them). Seasons of a show are told apart by
 * the release's name; a movie's edition is left out, so a second copy of a movie counts as already listed.
 */
export function rowsForBarcode(code: string, media: BarcodeMedia[]): (Pick<TrackerInput, 'kind' | 'title' | 'year' | 'edition' | 'format'> & { release: string })[] {
  const key = barcodeKey(code)
  const out: (Pick<TrackerInput, 'kind' | 'title' | 'year' | 'edition' | 'format'> & { release: string })[] = []
  for (const m of media) {
    const release = m.releases.find((r) => r.upc && barcodeKey(r.upc.replace(/[\s-]/g, '')) === key)
    if (!release || !m.title?.trim()) continue
    const kind = /series|show|tv/i.test(m.type ?? '') ? 'tv' : 'movie'
    const year = m.year && m.year >= 1870 && m.year <= 2100 ? String(m.year) : ''
    out.push({
      kind,
      title: m.title.trim(),
      year,
      edition: kind === 'tv' ? releaseSeason(release.title ?? '') : '',
      format: releaseFormat({ title: release.title ?? '', discs: release.discs ?? [] }),
      release: release.title ?? '',
    })
  }
  return out
}

/**
 * What scanning one barcode did:
 * - added: found in TheDiscDB and put on the list (`added`), with titles already on it in `skipped`
 * - on_list: a row already has this barcode, so nothing was looked up
 * - not_found: TheDiscDB doesn't know it; the page asks for the title
 */
export type ScanResult =
  | { code: string; state: 'added'; release: string; added: TrackerItem[]; skipped: { name: string; reason: string }[] }
  | { code: string; state: 'on_list'; items: TrackerItem[] }
  | { code: string; state: 'not_found' }

/** Statuses a scanned disc can be added with: Needs attention needs a reason typed in, so it isn't offered. */
export const SCAN_STATUSES = ['to_rip', 'wanted', 'done'] as const
export type ScanStatus = (typeof SCAN_STATUSES)[number]
