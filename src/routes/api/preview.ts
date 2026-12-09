import { createFileRoute } from '@tanstack/react-router'
import { isAuthed } from '~/server/auth'
import { exists } from '~/server/util'
import { previewInfo, previewStream } from '~/server/preview'
import { videoFile } from '~/server/sources'

// GET /api/preview?id=<rip or library folder id>&f=<file inside the rip>[&t=<start, seconds>][&a=<audio track>]
//   ->  the title as a streamed MP4 (H.264/AAC, 540p) from t
// GET /api/preview?id=…&f=…&info  ->  { duration, hdr, audio: [{ index, label }] }
export const Route = createFileRoute('/api/preview')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isAuthed()) return new Response('Not signed in', { status: 401 })
        const url = new URL(request.url)
        let file: string
        try {
          file = videoFile(url.searchParams.get('id') ?? '', url.searchParams.get('f') ?? '')
        } catch {
          return new Response('Bad path', { status: 400 })
        }
        if (!(await exists(file))) return new Response('Not found', { status: 404 })
        const info = await previewInfo(file)
        if (url.searchParams.has('info')) return Response.json(info, { headers: { 'cache-control': 'no-store' } })
        const start = Math.max(0, Number(url.searchParams.get('t')) || 0)
        const audio = Math.max(0, Math.floor(Number(url.searchParams.get('a')) || 0))
        return new Response(previewStream(file, { start, audio, hdr: info.hdr }, request.signal), {
          headers: { 'content-type': 'video/mp4', 'cache-control': 'no-store' },
        })
      },
    },
  },
})
