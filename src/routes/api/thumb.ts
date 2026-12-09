import { promises as fs } from 'node:fs'
import { createFileRoute } from '@tanstack/react-router'
import { isAuthed } from '~/server/auth'
import { thumbnail } from '~/server/probe'
import { videoFile } from '~/server/sources'

// GET /api/thumb?id=<rip or library folder id>&f=<file inside the rip>&p=<0-1>[&size=large]  ->  JPEG frame (320px wide, or 1280px when large)
export const Route = createFileRoute('/api/thumb')({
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
        try {
          const p = Math.min(0.95, Math.max(0.02, Number(url.searchParams.get('p') ?? 0.5)))
          const out = await thumbnail(file, p, url.searchParams.get('size') === 'large' ? 1280 : 320)
          if (!out) return new Response('No frame', { status: 404 })
          return new Response(new Uint8Array(await fs.readFile(out)), {
            headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' },
          })
        } catch {
          return new Response('Not found', { status: 404 })
        }
      },
    },
  },
})
