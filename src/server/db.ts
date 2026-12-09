// The app's sqlite database, STATE_DIR/state.db: the save history (history.ts) and the ripping tracker (tracker.ts).
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config'

// Only ever adds tables, indexes and columns, so an older state.db is upgraded in place the first time it's opened.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS saves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    label TEXT,
    title TEXT NOT NULL,
    year TEXT NOT NULL DEFAULT '',
    tmdb_id TEXT,
    mb_albumid TEXT,
    nas_path TEXT NOT NULL,
    saved_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS saves_label ON saves(label)',
  `CREATE TABLE IF NOT EXISTS tracker (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    year TEXT NOT NULL DEFAULT '',
    edition TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    issue TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    upc TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
]

// Columns added to a table after it first shipped: a state.db made before then gets them when it's opened.
const ADDED_COLUMNS: { table: string; column: string; sql: string }[] = [{ table: 'tracker', column: 'upc', sql: "upc TEXT NOT NULL DEFAULT ''" }]

let db: DatabaseSync | null = null

export function stateDb() {
  if (db) return db
  mkdirSync(config.stateDir, { recursive: true })
  const opened = new DatabaseSync(path.join(config.stateDir, 'state.db'))
  // Wait rather than fail if another connection (a backup, the sqlite3 shell) briefly holds a lock
  opened.exec('PRAGMA busy_timeout = 5000')
  for (const sql of SCHEMA) opened.exec(sql)
  for (const { table, column, sql } of ADDED_COLUMNS) {
    const columns = opened.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (!columns.some((c) => c.name === column)) opened.exec(`ALTER TABLE ${table} ADD COLUMN ${sql}`)
  }
  db = opened
  return db
}
