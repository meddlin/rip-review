// Integration test harness: runs the built app (.output, from `npm run build`) as its own process with a
// temporary state folder and password, and talks to it over HTTP the way the browser does. Server functions
// are called with TanStack Start's own client (createClientRpc), carrying the session cookie and the
// Sec-Fetch-Site header a browser adds, so requests go through the real routing, CSRF check, auth middleware,
// serialization and sqlite.
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createClientRpc } from '@tanstack/react-start/client-rpc'
// Installed with @tanstack/react-start. createClientRpc reads the app's start options from this context,
// which only exists inside the app's own runtime, so the harness supplies an empty one.
import { runWithStartContext } from '@tanstack/start-storage-context'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SERVER_DIR = path.join(ROOT, '.output/server')
export const PASSWORD = 'integration-test-password'

// The browser calls server functions at a relative URL; the harness resolves it against the app's address
process.env.TSS_SERVER_FN_BASE ??= '/_serverFn/'

let ids: Record<string, string> | null = null

/** Server function ids by name. The build makes them up (hashes), so read them from the built server. */
function serverFnIds() {
  if (ids) return ids
  const found: Record<string, string> = {}
  let files: string[] = []
  try {
    files = readdirSync(path.join(SERVER_DIR, '_ssr')).filter((f) => f.endsWith('.mjs'))
  } catch {
    throw new Error('No built app in .output. Run `npm run build` first (`npm run test:integration` does).')
  }
  for (const f of files) {
    const src = readFileSync(path.join(SERVER_DIR, '_ssr', f), 'utf8')
    for (const m of src.matchAll(/id: "([0-9a-f]{64})",\s*name: "(\w+)",\s*filename: "src\/server\/fns\.ts"/g)) found[m[2]] = m[1]
  }
  if (!found.getSessionState) throw new Error('Could not find the server functions in .output. Rebuild, or TanStack Start changed its build output.')
  return (ids = found)
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })

type CallOptions = { method?: 'GET' | 'POST'; headers?: Record<string, string> }

/**
 * Start the app. With `dir`, its state (state.db) is kept in that folder and survives stop(), for restarting
 * on the same data; without, a temporary folder is made and removed on stop(). `discDbUrl` points it at a
 * stand-in for TheDiscDB (test/fake-discdb.ts); without, TheDiscDB calls go nowhere.
 */
export async function startApp({ dir, discDbUrl }: { dir?: string; discDbUrl?: string } = {}) {
  const fnIds = serverFnIds()
  const root = dir ?? mkdtempSync(path.join(os.tmpdir(), 'rip-review-it-'))
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  // A clean environment: nothing from the developer's shell (APP_PASSWORD, STATE_DIR...) leaks in, and every
  // folder the app knows about is inside the temporary folder
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    APP_PASSWORD: PASSWORD,
    SESSION_SECRET: 'integration-test-secret',
    STATE_DIR: path.join(root, 'state'),
    MUSIC_STAGING: path.join(root, 'music'),
    COMPLETED_DIR: path.join(root, 'completed'),
    REJECTED_DIR: path.join(root, 'rejected'),
    BUSY_DIRS: path.join(root, 'raw'),
    MUSIC_FLAC_DIR: path.join(root, 'nas/music-flac'),
    MUSIC_MP3_DIR: path.join(root, 'nas/music'),
    MOVIES_DIR: path.join(root, 'nas/movies'),
    TV_DIR: path.join(root, 'nas/tv'),
    REQUIRE_NETWORK_MOUNT: 'false',
    ARM_URL: 'http://127.0.0.1:9', // nothing listens there
    DISCDB_URL: discDbUrl ?? 'http://127.0.0.1:9/graphql/',
  }
  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'index.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))

  // Ready once this process (not something else on the port) serves its login page
  const deadline = Date.now() + 20_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The app exited during startup:\n${log}`)
    try {
      const res = await fetch(`${base}/login`)
      if ((await res.text()).includes('rip-review')) break
    } catch {}
    if (Date.now() > deadline) {
      child.kill('SIGKILL')
      throw new Error(`The app did not start within 20 s:\n${log}`)
    }
    await new Promise((r) => setTimeout(r, 100))
  }

  let cookie = ''
  /** fetch like the same-origin page would: session cookie, Sec-Fetch-Site, and cookies the response sets. */
  const send = async (url: string | URL, init: RequestInit = {}, extra: Record<string, string> = {}) => {
    const headers = new Headers(init.headers)
    headers.set('sec-fetch-site', 'same-origin')
    if (cookie) headers.set('cookie', cookie)
    for (const [k, v] of Object.entries(extra)) headers.set(k, v)
    const res = await fetch(new URL(url, base), { ...init, headers, redirect: 'manual' })
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';')[0]
      cookie = pair.endsWith('=') || /max-age=0/i.test(c) ? '' : pair
    }
    return res
  }

  /** Call a server function by its name in src/server/fns.ts. Throws the server's error, like the page does. */
  async function call<T = unknown>(name: string, data?: unknown, { method = 'POST', headers = {} }: CallOptions = {}): Promise<T> {
    const id = fnIds[name]
    if (!id) throw new Error(`No server function named ${name} in the build.`)
    const rpc = createClientRpc(id)
    const res = await runWithStartContext({ startOptions: {} } as never, () =>
      rpc({ method, data, fetch: (url: string, init: RequestInit) => send(url, init, headers) }),
    )
    if (res && typeof res === 'object' && 'error' in res) throw res.error
    return (res as { result: T }).result
  }

  return {
    url: base,
    /** The folder holding this app's state (state.db). */
    stateDir: env.STATE_DIR,
    root,
    call,
    async signIn(password = PASSWORD) {
      const { ok } = await call<{ ok: boolean }>('signIn', { password })
      return ok
    },
    signOut: () => call('signOut'),
    /** Forget the session cookie, as a new browser would. */
    forgetSession: () => void (cookie = ''),
    /** Load a page (server-rendered), without following redirects. */
    async page(pathname: string) {
      const res = await send(pathname, { headers: { accept: 'text/html' } })
      return { status: res.status, location: res.headers.get('location'), html: await res.text() }
    },
    /** The raw HTTP response for a request, for checks below the client (e.g. a cross-site request). */
    send,
    serverLog: () => log,
    async stop() {
      child.kill('SIGTERM')
      // The server waits for open connections to close; don't wait long for that
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      await exited
      clearTimeout(timer)
      if (!dir) rmSync(root, { recursive: true, force: true })
    },
  }
}

export type App = Awaited<ReturnType<typeof startApp>>
