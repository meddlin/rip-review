// MusicBrainz release search/lookup. MusicBrainz allows 1 request per second per client.
import { config } from './config'

export type MbRelease = {
  id: string
  title: string
  artist: string
  date: string
  country: string
  barcode: string
  label: string
  catno: string
  formats: string
  trackCount: number
  score: number
}

export type MbTrack = { disc: number; position: number; title: string; artist: string; length: number | null }
export type MbReleaseDetail = MbRelease & { tracks: MbTrack[] }

const UA = `rip-review/0.1 ( ${config.musicbrainzContact || 'self-hosted'} )`
let nextSlot = 0

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function get(pathAndQuery: string) {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now()
    const wait = Math.max(0, nextSlot - now)
    nextSlot = Math.max(now, nextSlot) + 1100
    if (wait) await sleep(wait)
    const res = await fetch(`https://musicbrainz.org/ws/2${pathAndQuery}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (res.status === 404) throw new Error('Release not found on MusicBrainz.')
    // 503 = MusicBrainz is rate limiting: back off and try again
    if (res.status === 503 && attempt < 3) {
      nextSlot = Date.now() + 2000 * (attempt + 1)
      continue
    }
    if (!res.ok) throw new Error(res.status === 503 ? 'MusicBrainz is busy (rate limited). Try again in a minute.' : `MusicBrainz error ${res.status}`)
    return res.json() as Promise<any>
  }
}

const credit = (ac: any[] | undefined) => (ac ?? []).map((a) => `${a.name}${a.joinphrase ?? ''}`).join('')

function summary(r: any): MbRelease {
  const media = r.media ?? []
  const li = r['label-info']?.[0]
  return {
    id: r.id,
    title: r.title ?? '',
    artist: credit(r['artist-credit']),
    date: r.date ?? '',
    country: r.country ?? '',
    barcode: r.barcode ?? '',
    label: li?.label?.name ?? '',
    catno: li?.['catalog-number'] ?? '',
    formats: media.map((m: any) => m.format ?? '?').join(' + '),
    trackCount: r['track-count'] ?? media.reduce((n: number, m: any) => n + (m['track-count'] ?? 0), 0),
    score: r.score ?? 0,
  }
}

const esc = (s: string) => s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1')

export async function searchReleases(q: { artist: string; album: string; tracks?: number }): Promise<MbRelease[]> {
  const parts: string[] = []
  if (q.album.trim()) parts.push(`release:(${esc(q.album.trim())})`)
  if (q.artist.trim()) parts.push(`artist:(${esc(q.artist.trim())})`)
  if (!parts.length) return []
  const body = await get(`/release/?query=${encodeURIComponent(parts.join(' AND '))}&fmt=json&limit=25`)
  const releases: MbRelease[] = (body.releases ?? []).map(summary)
  // Releases with the same number of tracks as the rip first, then by search score.
  return releases.sort((a, b) => {
    const am = q.tracks && a.trackCount === q.tracks ? 1 : 0
    const bm = q.tracks && b.trackCount === q.tracks ? 1 : 0
    return bm - am || b.score - a.score
  })
}

export async function getRelease(id: string): Promise<MbReleaseDetail> {
  const r = await get(`/release/${encodeURIComponent(id)}?inc=recordings+artist-credits+labels&fmt=json`)
  const tracks: MbTrack[] = []
  for (const m of r.media ?? []) {
    for (const t of m.tracks ?? []) {
      tracks.push({
        disc: m.position ?? 1,
        position: t.position ?? 0,
        title: t.title ?? '',
        artist: credit(t['artist-credit']),
        length: typeof t.length === 'number' ? t.length / 1000 : null,
      })
    }
  }
  return { ...summary(r), tracks }
}

export const coverUrl = (id: string) => `https://coverartarchive.org/release/${id}/front-250`
