// TMDb: movie/TV search, and episode lists for TV seasons.
import { config } from './config'

export type TmdbResult = { id: string; title: string; year: string; poster: string | null; overview: string }
export type TmdbEpisode = { number: number; name: string; runtime: number | null }

const IMG = 'https://image.tmdb.org/t/p/w185'

async function get(pathAndQuery: string) {
  if (!config.tmdbKey) throw new Error('No TMDb API key configured (TMDB_API_KEY in .env).')
  const url = new URL(`https://api.themoviedb.org/3${pathAndQuery}`)
  const headers: Record<string, string> = { accept: 'application/json' }
  // v4 "read access tokens" are long JWTs; v3 keys are 32 hex characters.
  if (config.tmdbKey.length > 40) headers.authorization = `Bearer ${config.tmdbKey}`
  else url.searchParams.set('api_key', config.tmdbKey)
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`TMDb error ${res.status}`)
  return res.json() as Promise<any>
}

export async function searchTmdb(type: 'movie' | 'tv', query: string, year: string): Promise<TmdbResult[]> {
  const q = new URLSearchParams({ query, include_adult: 'false' })
  if (year) q.set(type === 'movie' ? 'year' : 'first_air_date_year', year)
  const body = await get(`/search/${type}?${q}`)
  return (body.results ?? []).slice(0, 12).map((r: any) => ({
    id: String(r.id),
    title: r.title ?? r.name ?? '',
    year: String(r.release_date ?? r.first_air_date ?? '').slice(0, 4),
    poster: r.poster_path ? IMG + r.poster_path : null,
    overview: r.overview ?? '',
  }))
}

export async function tmdbSeason(tvId: string, season: number): Promise<TmdbEpisode[]> {
  const body = await get(`/tv/${encodeURIComponent(tvId)}/season/${season}`)
  return (body.episodes ?? []).map((e: any) => ({ number: e.episode_number, name: e.name ?? '', runtime: e.runtime ?? null }))
}
