// Watching a title in Safari (iPad, iPhone, Mac). Safari's player won't play the live MP4 stream in
// preview.ts: it first asks for two bytes of a file of known length, and a stream being transcoded has no
// length. It plays HLS instead: a playlist of short segments. The playlist lists the whole title from the
// start, so Safari seeks and scrubs by itself, and each segment is transcoded when Safari asks for it.
//
// Each open player has one ffmpeg writing segments into a temporary folder, from wherever the viewer is.
// A request for a segment ffmpeg will reach soon waits for it; a jump anywhere else restarts ffmpeg there.
// ffmpeg is paused once it's a minute ahead of the player, and the folder is removed when the player
// closes or goes quiet.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFile, rm, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { previewFilters } from './preview'

/** Segment length, seconds (what Apple recommends). */
export const SEGMENT = 6
/** A request for a segment up to this many past the newest one made waits for ffmpeg to get there. */
const LOOKAHEAD = 3
/** ffmpeg pauses once it's this many segments past the newest one asked for. */
const AHEAD = 10
/** Segments this far behind the newest one asked for are deleted. */
const KEEP_BEHIND = 5
/** A player with no requests for this long is closed. A paused one that comes back starts a new ffmpeg. */
const IDLE_MS = 2 * 60_000
/** Longest a request waits for its segment. */
const WAIT_MS = 60_000
/** Players at once; a new one closes the one used least recently. */
const MAX_PLAYERS = 2

const ROOT = path.join(os.tmpdir(), 'rip-review-hls')

/** Player ids come from the browser and become folder names. */
export const isPlayerId = (id: string) => /^[A-Za-z0-9_-]{8,64}$/.test(id)

/** How many segments a title of `duration` seconds has. A last sliver under a quarter second joins the one before. */
export function segmentCount(duration: number) {
  return Math.max(1, Math.ceil((duration - 0.25) / SEGMENT))
}

/** The whole title as an HLS VOD playlist, `segmentUrl(n)` being the address of segment n. */
export function hlsPlaylist(duration: number, segmentUrl: (n: number) => string) {
  const count = segmentCount(duration)
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${SEGMENT}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS']
  for (let n = 0; n < count; n++) {
    const length = n < count - 1 ? SEGMENT : Math.max(0.1, duration - n * SEGMENT)
    lines.push(`#EXTINF:${length.toFixed(3)},`, segmentUrl(n))
  }
  lines.push('#EXT-X-ENDLIST', '')
  return lines.join('\n')
}

/**
 * ffmpeg arguments for segments `first` onwards of `file` into `dir` (as <n>.ts). Every segment starts on a
 * keyframe at a multiple of SEGMENT seconds, and its timestamps are those of the whole title, so segments
 * from different runs fit together.
 */
export function hlsArgs(file: string, { first, audio, hdr, dir }: { first: number; audio: number; hdr: boolean; dir: string }): string[] {
  const start = String(first * SEGMENT)
  return [
    '-v', 'error', '-nostdin',
    '-ss', start,
    '-i', file,
    '-map', '0:v:0', '-map', `0:a:${audio}?`,
    '-sn', '-dn',
    '-vf', previewFilters(hdr),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
    '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT})`,
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-output_ts_offset', start,
    '-f', 'hls', '-hls_time', String(SEGMENT), '-hls_list_size', '0',
    '-hls_flags', 'temp_file', // written as <n>.ts.tmp and renamed, so <n>.ts is always whole
    '-start_number', String(first),
    '-hls_segment_filename', path.join(dir, '%d.ts'),
    path.join(dir, 'index.m3u8'),
  ]
}

type Source = { file: string; audio: number }
/** What a player needs to know about the title (previewInfo). */
type Title = { duration: number | null; hdr: boolean }

type Player = Source & Title & {
  dir: string
  child: ChildProcess | null
  /** Bumped each time ffmpeg is (re)started. Each run writes into its own folder inside `dir`. */
  run: number
  runDir: string
  /** The newest segment this run has finished (first - 1 before it has made any). */
  made: number
  /** The newest segment asked for. */
  wanted: number
  paused: boolean
  used: number
  timer: NodeJS.Timeout
}

const players = new Map<string, Player>()
const opening = new Map<string, Promise<Player>>()
let opened = 0
let clearing: Promise<void> | null = null

const segmentFile = (p: Player, n: number) => path.join(p.runDir, `${n}.ts`)

/**
 * Segment `n` of `src` for player `id` (as MPEG-TS), once ffmpeg has made it. null if it can't be made (past
 * the end, ffmpeg failed, or the request went away). `title` is asked only when a player starts.
 */
export async function hlsSegment(id: string, src: Source, n: number, title: () => Promise<Title>, signal?: AbortSignal): Promise<Buffer | null> {
  const p = await player(id, src, title)
  if (p.duration !== null && n >= segmentCount(p.duration)) return null
  p.used = Date.now()
  p.wanted = n
  if (existsSync(segmentFile(p, n))) return read(segmentFile(p, n))
  // Coming up soon: wait for it. Anywhere else (a jump, or a segment already deleted): start again there.
  if (p.child && n > p.made && n <= p.made + LOOKAHEAD) resume(p)
  else restart(p, n)
  const run = p.run
  const file = segmentFile(p, n)
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    if (existsSync(file)) return read(file)
    // Gone, finished without it, or restarted elsewhere by a later request
    if (signal?.aborted || players.get(id) !== p || p.run !== run || !p.child || Date.now() > deadline) return existsSync(file) ? read(file) : null
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** Close player `id`: stop its ffmpeg and delete its segments. */
export function hlsClose(id: string) {
  const p = players.get(id)
  if (!p) return
  players.delete(id)
  clearInterval(p.timer)
  p.child?.kill('SIGKILL')
  p.child = null
  void rm(p.dir, { recursive: true, force: true })
}

async function read(file: string) {
  try {
    return await readFile(file)
  } catch {
    return null // deleted in between
  }
}

/** Player `id` playing `src`, started if need be. Requests arriving together share one start. */
async function player(id: string, src: Source, title: () => Promise<Title>): Promise<Player> {
  const p = players.get(id)
  if (p && p.file === src.file && p.audio === src.audio) return p
  let starting = opening.get(id)
  if (!starting) {
    starting = open(id, src, title).finally(() => opening.delete(id))
    opening.set(id, starting)
  }
  const q = await starting
  return q.file === src.file && q.audio === src.audio ? q : player(id, src, title)
}

async function open(id: string, src: Source, title: () => Promise<Title>) {
  clearing ??= rm(ROOT, { recursive: true, force: true }) // left by an earlier run of the app
  await clearing
  const { duration, hdr } = await title()
  hlsClose(id)
  while (players.size >= MAX_PLAYERS) hlsClose([...players.entries()].sort((a, b) => a[1].used - b[1].used)[0][0])
  const dir = path.join(ROOT, `${id}.${++opened}`)
  const p: Player = { ...src, duration, hdr, dir, child: null, run: 0, runDir: dir, made: -1, wanted: 0, paused: false, used: Date.now(), timer: setInterval(() => tick(id), 250) }
  p.timer.unref()
  players.set(id, p)
  return p
}

/** Start ffmpeg again at segment `first`. Synchronous, so requests arriving together can't start two. */
function restart(p: Player, first: number) {
  p.child?.kill('SIGKILL')
  const old = p.runDir
  p.run++
  p.runDir = path.join(p.dir, String(p.run))
  mkdirSync(p.runDir, { recursive: true })
  if (old !== p.dir) void rm(old, { recursive: true, force: true })
  const child = spawn('ffmpeg', hlsArgs(p.file, { first, audio: p.audio, hdr: p.hdr, dir: p.runDir }), { stdio: ['ignore', 'ignore', 'pipe'] })
  child.stderr!.on('data', () => {}) // ffmpeg would block on a full stderr pipe
  child.on('error', () => {})
  child.on('exit', () => {
    if (p.child === child) p.child = null
  })
  p.child = child
  p.made = first - 1
  p.paused = false
}

function resume(p: Player) {
  if (p.paused && p.child) p.child.kill('SIGCONT')
  p.paused = false
}

/** Keep each player's ffmpeg near where it's being watched, and close the ones nobody is watching. */
function tick(id: string) {
  const p = players.get(id)
  if (!p) return
  if (Date.now() - p.used > IDLE_MS) return hlsClose(id)
  while (existsSync(segmentFile(p, p.made + 1))) p.made++
  if (p.child && !p.paused && p.made >= p.wanted + AHEAD) {
    p.child.kill('SIGSTOP')
    p.paused = true
  } else if (p.made < p.wanted + AHEAD) resume(p)
  for (let n = p.wanted - KEEP_BEHIND - 1; n >= 0 && existsSync(segmentFile(p, n)); n--) void unlink(segmentFile(p, n)).catch(() => {})
}

// A paused ffmpeg would outlive the app
process.once('exit', () => {
  for (const p of players.values()) p.child?.kill('SIGKILL')
  if (clearing) rmSync(ROOT, { recursive: true, force: true })
})
