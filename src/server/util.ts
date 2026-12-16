import { execFile, spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export type ExecResult = { code: number; stdout: string; stderr: string }

/** Run a program (no shell) and collect its output. Never throws on a non-zero exit. */
export function run(cmd: string, args: string[], opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: opts.timeoutMs ?? 10 * 60_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, ...opts.env } },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr) || (err && !stderr ? String(err.message) : '') })
      },
    )
  })
}

/** Spawn a program and stream its output line by line ('\r' and '\n' both end a line). */
export function runStreaming(cmd: string, args: string[], onLine: (line: string) => void): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let buf = ''
    child.stdout.on('data', (d: Buffer) => {
      const s = d.toString()
      stdout += s
      buf += s
      const parts = buf.split(/[\r\n]/)
      buf = parts.pop() ?? ''
      for (const p of parts) if (p.trim()) onLine(p)
    })
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (e) => resolve({ code: 127, stdout, stderr: stderr + e.message }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

/** Run a program (no shell) and collect its raw stdout. Never throws. */
export function runBuffer(cmd: string, args: string[], timeoutMs = 120_000): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: 127, stdout: Buffer.alloc(0), stderr: stderr + e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr })
    })
  })
}

export const toId = (rel: string) => Buffer.from(rel, 'utf8').toString('base64url')

/** Decode an id back to a path and make sure it stays inside root (no ../ escapes). */
export function fromId(root: string, id: string): string {
  const rel = Buffer.from(id, 'base64url').toString('utf8')
  const full = path.resolve(root, rel)
  const base = path.resolve(root)
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('Invalid path')
  return full
}

/** Throw unless target is inside root. */
export function assertInside(root: string, target: string) {
  const base = path.resolve(root)
  const full = path.resolve(target)
  if (full === base || !full.startsWith(base + path.sep)) throw new Error(`Refusing to touch ${target}: outside ${root}`)
}

export async function exists(p: string) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walkFiles(p)))
    else if (e.isFile()) out.push(p)
  }
  return out
}

export async function dirSize(dir: string) {
  let total = 0
  for (const f of await walkFiles(dir)) {
    try {
      total += (await fs.stat(f)).size
    } catch {}
  }
  return total
}

/** Remove empty folders below root, deepest first. */
export async function removeEmptyDirs(root: string, keepRoot = true) {
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(path.join(root, e.name), false)
  if (!keepRoot) {
    try {
      await fs.rmdir(root)
    } catch {}
  }
}

export function naturalKey(text: string): (string | number)[] {
  return text.split(/(\d+)/).map((t) => (/^\d+$/.test(t) ? Number(t) : t.toLowerCase()))
}

export function naturalCompare(a: string, b: string) {
  const ka = naturalKey(a)
  const kb = naturalKey(b)
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const x = ka[i]
    const y = kb[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    return String(x) < String(y) ? -1 : 1
  }
  return 0
}

export { cleanName, pad } from '../lib/media'
