// Read-only look into ARM's own database for a finished rip's disc label.
// (ARM's job list API only shows unfinished jobs.)
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config'

const dbFile = () => process.env.ARM_DB_FILE ?? path.join(path.dirname(config.musicStaging), 'db', 'arm.db')

export type ArmDbJob = { label: string; title: string; year: string; videoType: string; imdbId: string; discType: string }

export function armJobForFolder(folder: string): ArmDbJob | null {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(dbFile(), { readOnly: true })
    const row = db
      .prepare(
        `SELECT label, title, title_manual, year, year_manual, video_type, imdb_id, disctype
         FROM job WHERE rtrim(path, '/') = ? ORDER BY job_id DESC LIMIT 1`,
      )
      .get(folder.replace(/\/$/, '')) as Record<string, string | null> | undefined
    if (!row) return null
    const v = (x: string | null | undefined) => (x && x !== 'None' ? x : '')
    return {
      label: v(row.label),
      title: v(row.title_manual) || v(row.title),
      year: v(row.year_manual) || v(row.year),
      videoType: v(row.video_type),
      imdbId: v(row.imdb_id),
      discType: v(row.disctype),
    }
  } catch {
    return null
  } finally {
    db?.close()
  }
}
