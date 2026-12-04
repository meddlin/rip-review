// A small sqlite log of what was saved, used to spot discs ripped twice.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config'

export type SaveRecord = {
  id: number
  kind: 'movie' | 'tv' | 'music'
  label: string | null
  title: string
  year: string
  tmdb_id: string | null
  mb_albumid: string | null
  nas_path: string
  saved_at: string
}

let db: DatabaseSync | null = null

function open() {
  if (db) return db
  mkdirSync(config.stateDir, { recursive: true })
  db = new DatabaseSync(path.join(config.stateDir, 'state.db'))
  db.exec(`CREATE TABLE IF NOT EXISTS saves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    label TEXT,
    title TEXT NOT NULL,
    year TEXT NOT NULL DEFAULT '',
    tmdb_id TEXT,
    mb_albumid TEXT,
    nas_path TEXT NOT NULL,
    saved_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS saves_label ON saves(label)')
  return db
}

export function recordSave(r: Omit<SaveRecord, 'id' | 'saved_at'>) {
  open()
    .prepare('INSERT INTO saves (kind, label, title, year, tmdb_id, mb_albumid, nas_path) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(r.kind, r.label, r.title, r.year, r.tmdb_id, r.mb_albumid, r.nas_path)
}

export function savesForLabel(label: string): SaveRecord[] {
  if (!label) return []
  return open().prepare('SELECT * FROM saves WHERE label = ? ORDER BY saved_at DESC').all(label) as unknown as SaveRecord[]
}

export function recentSaves(limit = 50): SaveRecord[] {
  return open().prepare('SELECT * FROM saves ORDER BY id DESC LIMIT ?').all(limit) as unknown as SaveRecord[]
}
