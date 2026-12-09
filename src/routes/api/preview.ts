import { createFileRoute } from '@tanstack/react-router'
import { isAuthed } from '~/server/auth'
import { exists } from '~/server/util'
import { hlsClose, hlsPlaylist, hlsSegment, isPlayerId } from '~/server/hls'
import { previewInfo, previewStream } from '~/server/preview'
import { videoFile } from '~/server/sources'

// GET /api/preview?id=<rip or library folder id>&f=<file inside the rip>[&t=<start, seconds>][&a=<audio track>]
//   ->  the title as a streamed MP4 (H.264/AAC, 540p) from t
// GET /api/preview?id=…&f=…&info  ->  { duration, hdr, audio: [{ index, label }] }
// For Safari, which won't play that stream (src/server/hls.ts), with <player> a random id the page makes up:
// GET /api/preview?id=…&f=…[&a=…]&hls=<player>  ->  the title as an HLS playlist (VOD, from the start)
// GET /api/preview?id=…&f=…[&a=…]&hls=<player>&seg=<n>  ->  segment n (MPEG-TS), the playlist's addresses
// DELETE /api/preview?hls=<player>  ->  the player closed: stop its ffmpeg
export const Route = createFileRoute('/api/preview')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isAuthed()) return new Response('Not signed in', { status: 401 })
        const url = new URL(request.url)
        const q = url.searchParams
        let file: string
        try {
          file = videoFile(q.get('id') ?? '', q.get('f') ?? '')
        } catch {
          return new Response('Bad path', { status: 400 })
        }
        const audio = Math.max(0, Math.floor(Number(q.get('a')) || 0))
        const player = q.get('hls')
        if (player !== null && !isPlayerId(player)) return new Response('Bad player id', { status: 400 })
        if (!(await exists(file))) return new Response('Not found', { status: 404 })

        if (player !== null && q.has('seg')) {
          const n = Number(q.get('seg'))
          if (!Number.isInteger(n) || n < 0) return new Response('Bad segment', { status: 400 })
          const ts = await hlsSegment(player, { file, audio }, n, () => previewInfo(file), request.signal)
          if (!ts) return new Response('Segment not available', { status: 404 })
          return new Response(new Uint8Array(ts), { headers: { 'content-type': 'video/mp2t', 'cache-control': 'no-store' } })
        }

        const info = await previewInfo(file)
        if (q.has('info')) return Response.json(info, { headers: { 'cache-control': 'no-store' } })
        if (player !== null) {
          if (!info.duration) return new Response('Unknown length', { status: 422 })
          const base = new URLSearchParams({ id: q.get('id')!, f: q.get('f')!, a: String(audio), hls: player })
          // Relative to the playlist's own address
          return new Response(hlsPlaylist(info.duration, (n) => `?${base}&seg=${n}`), {
            headers: { 'content-type': 'application/vnd.apple.mpegurl', 'cache-control': 'no-store' },
          })
        }
        const start = Math.max(0, Number(q.get('t')) || 0)
        return new Response(previewStream(file, { start, audio, hdr: info.hdr }, request.signal), {
          headers: { 'content-type': 'video/mp4', 'cache-control': 'no-store' },
        })
      },
      DELETE: async ({ request }) => {
        if (!isAuthed()) return new Response('Not signed in', { status: 401 })
        const player = new URL(request.url).searchParams.get('hls') ?? ''
        if (!isPlayerId(player)) return new Response('Bad player id', { status: 400 })
        hlsClose(player)
        return new Response(null, { status: 204 })
      },
    },
  },
})
