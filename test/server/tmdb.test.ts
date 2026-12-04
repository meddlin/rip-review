import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '../helpers'

const config = vi.hoisted(() => ({ tmdbKey: '' }))
vi.mock('../../src/server/config', () => ({ config }))

import { searchTmdb, tmdbSeason } from '../../src/server/tmdb'

const V3_KEY = '0123456789abcdef0123456789abcdef'
const V4_TOKEN = `eyJhbGciOiJIUzI1NiJ9.${'x'.repeat(60)}.signature`

const fetchMock = vi.fn()
beforeEach(() => {
  config.tmdbKey = V3_KEY
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(jsonResponse({ results: [] }))
  vi.stubGlobal('fetch', fetchMock)
})

/** The URL and headers of the n-th fetch. */
const request = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n]
  return { url: new URL(String(url)), headers: init.headers as Record<string, string> }
}

describe('TMDb authentication', () => {
  it('needs an API key', async () => {
    config.tmdbKey = ''
    await expect(searchTmdb('movie', 'Heat', '')).rejects.toThrow('No TMDb API key configured')
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('sends a v3 key as a query parameter', async () => {
    await searchTmdb('movie', 'Heat', '')
    const { url, headers } = request()
    expect(url.searchParams.get('api_key')).toBe(V3_KEY)
    expect(headers.authorization).toBeUndefined()
  })
  it('sends a v4 read access token as a bearer token', async () => {
    config.tmdbKey = V4_TOKEN
    await searchTmdb('movie', 'Heat', '')
    const { url, headers } = request()
    expect(url.searchParams.has('api_key')).toBe(false)
    expect(headers.authorization).toBe(`Bearer ${V4_TOKEN}`)
  })
  it('reports HTTP errors', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status_message: 'Invalid API key' }, 401))
    await expect(searchTmdb('movie', 'Heat', '')).rejects.toThrow('TMDb error 401')
  })
})

describe('searchTmdb', () => {
  it('searches movies by title and year', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      results: [
        { id: 949, title: 'Heat', release_date: '1995-12-15', poster_path: '/heat.jpg', overview: 'A group of high-end professional thieves…' },
        { id: 11111, title: 'Heat' },
      ],
    }))
    expect(await searchTmdb('movie', 'Heat', '1995')).toEqual([
      { id: '949', title: 'Heat', year: '1995', poster: 'https://image.tmdb.org/t/p/w185/heat.jpg', overview: 'A group of high-end professional thieves…' },
      { id: '11111', title: 'Heat', year: '', poster: null, overview: '' },
    ])
    const { url } = request()
    expect(url.pathname).toBe('/3/search/movie')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ query: 'Heat', include_adult: 'false', year: '1995' })
  })
  it('searches TV by first air year and reads TV field names', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: [{ id: 246, name: 'Avatar: The Last Airbender', first_air_date: '2005-02-21' }] }))
    expect(await searchTmdb('tv', 'Avatar', '2005')).toMatchObject([{ id: '246', title: 'Avatar: The Last Airbender', year: '2005' }])
    const { url } = request()
    expect(url.pathname).toBe('/3/search/tv')
    expect(url.searchParams.get('first_air_date_year')).toBe('2005')
    expect(url.searchParams.has('year')).toBe(false)
  })
  it('leaves the year out when none is given, and returns at most 12 results', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: Array.from({ length: 20 }, (_, i) => ({ id: i, title: `Heat ${i}` })) }))
    expect(await searchTmdb('movie', 'Heat', '')).toHaveLength(12)
    expect(request().url.searchParams.has('year')).toBe(false)
  })
})

describe('tmdbSeason', () => {
  it('lists a season\'s episodes', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      episodes: [{ episode_number: 1, name: 'The Boy in the Iceberg', runtime: 24 }, { episode_number: 2 }],
    }))
    expect(await tmdbSeason('246', 1)).toEqual([
      { number: 1, name: 'The Boy in the Iceberg', runtime: 24 },
      { number: 2, name: '', runtime: null },
    ])
    expect(request().url.pathname).toBe('/3/tv/246/season/1')
  })
})
