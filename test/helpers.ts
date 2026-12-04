// Shared helpers for tests that touch the file system or stub fetch.
import { mkdtempSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach } from 'vitest'

/** A fresh empty folder for every test in the file, deleted afterwards. Read `.path` inside tests and hooks. */
export function useTempDir() {
  const dir = { path: '' }
  beforeEach(() => {
    // Synchronous, so it's ready before any other beforeEach in the file runs
    dir.path = mkdtempSync(path.join(os.tmpdir(), 'rip-review-test-'))
  })
  afterEach(async () => {
    await fs.rm(dir.path, { recursive: true, force: true })
  })
  return dir
}

/** Create files below root, making folders as needed. A list makes empty files; an object maps path -> contents. */
export async function makeFiles(root: string, files: string[] | Record<string, string>) {
  const entries = Array.isArray(files) ? files.map((f) => [f, ''] as const) : Object.entries(files)
  for (const [rel, contents] of entries) {
    const p = path.join(root, rel)
    await fs.mkdir(path.dirname(p), { recursive: true })
    await fs.writeFile(p, contents)
  }
}

/** Set the modification time of a file or folder (and everything in it) to `minutes` ago. */
export async function backdate(target: string, minutes: number) {
  const when = new Date(Date.now() - minutes * 60_000)
  if ((await fs.stat(target)).isDirectory()) {
    for (const name of await fs.readdir(target)) await backdate(path.join(target, name), minutes)
  }
  await fs.utimes(target, when, when)
}

/** A JSON HTTP response, for a stubbed fetch. */
export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
