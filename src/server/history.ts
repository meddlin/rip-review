// A small sqlite log of what was saved, used to spot discs ripped twice.
import { stateDb } from './db'

export type SaveRecord = {
  id: number
  kind: 'movie' | 'tv' | 'music' | 'game'
  label: string | null
  title: string
  year: string
  tmdb_id: string | null
  mb_albumid: string | null
  nas_path: string
  saved_at: string
}

export function recordSave(r: Omit<SaveRecord, 'id' | 'saved_at'>) {
  stateDb()
    .prepare('INSERT INTO saves (kind, label, title, year, tmdb_id, mb_albumid, nas_path) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(r.kind, r.label, r.title, r.year, r.tmdb_id, r.mb_albumid, r.nas_path)
}

export function savesForLabel(label: string): SaveRecord[] {
  if (!label) return []
  return stateDb().prepare('SELECT * FROM saves WHERE label = ? ORDER BY saved_at DESC').all(label) as unknown as SaveRecord[]
}

export function recentSaves(limit = 50): SaveRecord[] {
  return stateDb().prepare('SELECT * FROM saves ORDER BY id DESC LIMIT ?').all(limit) as unknown as SaveRecord[]
}
