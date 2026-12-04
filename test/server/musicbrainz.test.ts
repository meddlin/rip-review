import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '../helpers'

const config = vi.hoisted(() => ({ musicbrainzContact: 'ops@example.org' }))
vi.mock('../../src/server/config', () => ({ config }))

// The rate limiter lives in module state, so every test gets a fresh module.
let mb: typeof import('../../src/server/musicbrainz')
const fetchMock = vi.fn()
beforeEach(async () => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.resetModules()
  mb = await import('../../src/server/musicbrainz')
})
afterEach(() => {
  vi.useRealTimers()
})

const requestUrl = (n = 0) => new URL(String(fetchMock.mock.calls[n][0]))

const release = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  title: 'Bookends',
  'artist-credit': [{ name: 'Simon', joinphrase: ' & ' }, { name: 'Garfunkel' }],
  date: '1968-04-03',
  country: 'US',
  barcode: '074640946524',
  'label-info': [{ label: { name: 'Columbia' }, 'catalog-number': 'KCS 9529' }],
  media: [{ format: 'CD', 'track-count': 12 }],
  'track-count': 12,
  score: 100,
  ...over,
})

describe('searchReleases', () => {
  it('searches by album and artist, escaping Lucene syntax', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ releases: [] }))
    await mb.searchReleases({ artist: ' AC/DC ', album: 'Back in Black (Remastered)' })
    const url = requestUrl()
    expect(url.origin + url.pathname).toBe('https://musicbrainz.org/ws/2/release/')
    expect(url.searchParams.get('query')).toBe('release:(Back in Black \\(Remastered\\)) AND artist:(AC\\/DC)')
    expect(url.searchParams.get('fmt')).toBe('json')
    expect(fetchMock.mock.calls[0][1].headers['user-agent']).toBe('rip-review/0.1 ( ops@example.org )')
  })

  it('does not search without an artist or album', async () => {
    expect(await mb.searchReleases({ artist: ' ', album: '' })).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('summarises each release', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      releases: [release(), release({ id: 'r2', 'track-count': undefined, media: [{ format: 'CD', 'track-count': 11 }, { 'track-count': 3 }], 'label-info': [] })],
    }))
    const [first, second] = await mb.searchReleases({ artist: 'Simon & Garfunkel', album: 'Bookends' })
    expect(first).toEqual({
      id: 'r1', title: 'Bookends', artist: 'Simon & Garfunkel', date: '1968-04-03', country: 'US', barcode: '074640946524',
      label: 'Columbia', catno: 'KCS 9529', formats: 'CD', trackCount: 12, score: 100,
    })
    expect(second).toMatchObject({ formats: 'CD + ?', trackCount: 14, label: '', catno: '' })
  })

  it('puts releases with the rip\'s track count first, then by score', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      releases: [
        release({ id: 'ten-tracks', 'track-count': 10, score: 100 }),
        release({ id: 'twelve-90', 'track-count': 12, score: 90 }),
        release({ id: 'twelve-95', 'track-count': 12, score: 95 }),
      ],
    }))
    const ids = (await mb.searchReleases({ artist: 'x', album: 'y', tracks: 12 })).map((r) => r.id)
    expect(ids).toEqual(['twelve-95', 'twelve-90', 'ten-tracks'])
  })
})

describe('getRelease', () => {
  it('lists tracks across discs, with lengths in seconds', async () => {
    fetchMock.mockResolvedValue(jsonResponse(release({
      media: [
        { position: 1, format: 'CD', tracks: [{ position: 1, title: 'Bookends Theme', length: 32_000, 'artist-credit': [{ name: 'Simon & Garfunkel' }] }] },
        { tracks: [{ position: 1, title: 'Bonus', length: null }] },
      ],
    })))
    const r = await mb.getRelease('r1')
    expect(r.tracks).toEqual([
      { disc: 1, position: 1, title: 'Bookends Theme', artist: 'Simon & Garfunkel', length: 32 },
      { disc: 1, position: 1, title: 'Bonus', artist: '', length: null },
    ])
    const url = requestUrl()
    expect(url.pathname).toBe('/ws/2/release/r1')
    expect(url.searchParams.get('inc')).toBe('recordings artist-credits labels')
  })

  it('says when a release does not exist', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 404))
    await expect(mb.getRelease('nope')).rejects.toThrow('Release not found on MusicBrainz.')
  })

  it('reports other HTTP errors', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 500))
    await expect(mb.getRelease('r1')).rejects.toThrow('MusicBrainz error 500')
  })
})

describe('rate limiting', () => {
  it('waits 1.1 s between requests', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async () => jsonResponse(release()))
    await mb.getRelease('a')
    const second = mb.getRelease('b')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await second
  })

  it('backs off and retries when MusicBrainz answers 503', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 503)).mockResolvedValueOnce(jsonResponse(release()))
    const r = mb.getRelease('r1')
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(r).resolves.toMatchObject({ id: 'r1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after four 503s', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async () => jsonResponse({}, 503))
    const r = expect(mb.getRelease('r1')).rejects.toThrow('MusicBrainz is busy (rate limited)')
    await vi.advanceTimersByTimeAsync(60_000)
    await r
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})

describe('coverUrl', () => {
  it('points at the Cover Art Archive thumbnail', () => {
    expect(mb.coverUrl('r1')).toBe('https://coverartarchive.org/release/r1/front-250')
  })
})
