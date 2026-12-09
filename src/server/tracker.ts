// The ripping tracker's rows in sqlite (state.db). Everything coming from the browser is checked by
// cleanTrackerInput before it's written, and a disc can only be on the list once.
import { barcodeKey, cleanBarcode, rowsForBarcode, SCAN_STATUSES, type ScanResult, type ScanStatus } from '../lib/barcode'
import { cleanTrackerInput, displayName, sameDisc, STATUS_LABEL, type TrackerInput, type TrackerItem } from '../lib/tracker'
import { stateDb } from './db'
import { findByBarcode } from './discdb'

type Row = Omit<TrackerItem, 'createdAt' | 'updatedAt'> & { created_at: string; updated_at: string }

const toItem = ({ created_at, updated_at, ...rest }: Row): TrackerItem => ({ ...rest, createdAt: created_at, updatedAt: updated_at })

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"
const MAX_BATCH = 1000

export function listTracker(): TrackerItem[] {
  return (stateDb().prepare('SELECT * FROM tracker ORDER BY id').all() as unknown as Row[]).map(toItem)
}

function itemId(id: unknown) {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new Error('Unknown title.')
  return id
}

function getItem(id: number) {
  const row = stateDb().prepare('SELECT * FROM tracker WHERE id = ?').get(id) as unknown as Row | undefined
  if (!row) throw new Error('That title is no longer on the list (it may have been deleted in another tab).')
  return toItem(row)
}

const onList = (item: TrackerItem) => `${displayName(item)} is already on the list (${STATUS_LABEL[item.status]})`

/**
 * Add titles to the list, all or nothing: one invalid row adds none. A title that's already on the
 * list (or twice in the batch) is skipped and reported, not added again.
 */
export function addTrackerItems(inputs: unknown): { added: TrackerItem[]; skipped: { name: string; reason: string }[] } {
  if (!Array.isArray(inputs) || inputs.length === 0) throw new Error('Nothing to add.')
  if (inputs.length > MAX_BATCH) throw new Error(`Add at most ${MAX_BATCH} titles at a time.`)
  const rows = inputs.map((raw, i) => {
    try {
      return cleanTrackerInput(raw)
    } catch (e) {
      if (inputs.length === 1) throw e
      const title = typeof (raw as { title?: unknown })?.title === 'string' ? (raw as { title: string }).title.trim() : ''
      throw new Error(`${title ? `"${title}"` : `Row ${i + 1}`}: ${(e as Error).message}`)
    }
  })
  const db = stateDb()
  const added: TrackerItem[] = []
  const skipped: { name: string; reason: string }[] = []
  const insert = db.prepare(
    'INSERT INTO tracker (kind, title, year, edition, format, status, issue, notes, upc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *',
  )
  // The duplicate check and the inserts happen under one write lock
  db.exec('BEGIN IMMEDIATE')
  try {
    const known = listTracker()
    for (const r of rows) {
      const dup = known.find((k) => sameDisc(k, r))
      if (dup) {
        skipped.push({ name: displayName(r), reason: onList(dup) })
        continue
      }
      const item = toItem(insert.get(r.kind, r.title, r.year, r.edition, r.format, r.status, r.issue, r.notes, r.upc) as unknown as Row)
      added.push(item)
      known.push(item)
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return { added, skipped }
}

/** Change some fields of one row. Unchanged rows keep their "last changed" time. */
export function updateTrackerItem(id: unknown, changes: unknown): TrackerItem {
  const current = getItem(itemId(id))
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Nothing to change.')
  const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = current
  const next: TrackerInput = cleanTrackerInput({ ...fields, ...changes })
  if ((Object.keys(next) as (keyof TrackerInput)[]).every((k) => next[k] === fields[k])) return current
  const dup = listTracker().find((k) => k.id !== current.id && sameDisc(k, next))
  if (dup) throw new Error(`${onList(dup)}.`)
  const row = stateDb()
    .prepare(
      `UPDATE tracker SET kind = ?, title = ?, year = ?, edition = ?, format = ?, status = ?, issue = ?, notes = ?, upc = ?, updated_at = ${NOW}
       WHERE id = ? RETURNING *`,
    )
    .get(next.kind, next.title, next.year, next.edition, next.format, next.status, next.issue, next.notes, next.upc, current.id) as unknown as Row | undefined
  if (!row) throw new Error('That title is no longer on the list (it may have been deleted in another tab).')
  return toItem(row)
}

/** Remove one row. Removing a row that's already gone is not an error. */
export function deleteTrackerItem(id: unknown): { deleted: boolean } {
  const { changes } = stateDb().prepare('DELETE FROM tracker WHERE id = ?').run(itemId(id))
  return { deleted: Number(changes) > 0 }
}

/**
 * Add the disc with this barcode, as scanned on the Tracker page: look it up in TheDiscDB and add each title
 * it finds with `status`. Nothing is looked up when a row already has the barcode. Throws for an invalid
 * barcode or status, and when TheDiscDB can't be reached.
 */
export async function addByBarcode(rawCode: unknown, rawStatus: unknown): Promise<ScanResult> {
  const code = cleanBarcode(rawCode)
  const status = rawStatus ?? 'to_rip'
  if (!(SCAN_STATUSES as readonly unknown[]).includes(status)) throw new Error(`Unknown status: ${JSON.stringify(status)}`)
  const onList = listTracker().filter((i) => i.upc && barcodeKey(i.upc) === barcodeKey(code))
  if (onList.length) return { code, state: 'on_list', items: onList }
  const rows = rowsForBarcode(code, await findByBarcode(code))
  if (!rows.length) return { code, state: 'not_found' }
  const { added, skipped } = addTrackerItems(rows.map(({ release: _r, ...row }) => ({ ...row, status: status as ScanStatus, upc: code })))
  const release = [...new Set(rows.map((r) => r.release).filter(Boolean))].join(', ')
  return { code, state: 'added', release, added, skipped }
}
