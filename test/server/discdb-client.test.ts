import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DdbMedia } from '../../src/lib/discdb'
import { jsonResponse } from '../helpers'

// The results cache lives in module state, so every test gets a fresh module.
let ddb: typeof import('../../src/server/discdb')
const fetchMock = vi.fn()
beforeEach(async () => {
  vi.stubEnv('DISCDB_URL', 'https://discdb.test/graphql/')
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => jsonResponse({ data: { mediaItems: { nodes: [] } } }))
  vi.stubGlobal('fetch', fetchMock)
  vi.resetModules()
  ddb = await import('../../src/server/discdb')
})
afterEach(() => {
  vi.useRealTimers()
})

const sent = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n]
  return { url, init, body: JSON.parse(init.body) as { query: string; variables: Record<string, string> } }
}
const node = (title: string, year: number): DdbMedia => ({ title, year, type: 'Movie', releases: [] })

describe('searchDiscDb', () => {
  it('searches for every significant word of the title', async () => {
    await ddb.searchDiscDb('The Lord of the Rings: The Fellowship of the Ring', '')
    const { url, init, body } = sent()
    expect(url).toBe('https://discdb.test/graphql/')
    expect(init.method).toBe('POST')
    expect(body.variables).toEqual({ w0: 'Lord', w1: 'Rings', w2: 'Fellowship', w3: 'Ring' })
    expect(body.query).toContain('query Search($w0: String!, $w1: String!, $w2: String!, $w3: String!)')
    expect(body.query).toContain('{ title: { contains: $w3 } }')
  })

  it('keeps apostrophes and at most six words', async () => {
    await ddb.searchDiscDb("Schindler's List", '')
    expect(sent(0).body.variables).toEqual({ w0: "Schindler's", w1: 'List' })
    await ddb.searchDiscDb('One Two Three Four Five Six Seven', '')
    expect(Object.keys(sent(1).body.variables)).toHaveLength(6)
  })

  it('does not search when no usable words are left', async () => {
    expect(await ddb.searchDiscDb('The A', '')).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('puts the asked-for year first when several match', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ data: { mediaItems: { nodes: [node('Heat', 1986), node('Heat', 1995)] } } }))
    expect((await ddb.searchDiscDb('Heat', '1995')).map((m) => m.year)).toEqual([1995, 1986])
    expect((await ddb.searchDiscDb('Heat', '')).map((m) => m.year)).toEqual([1986, 1995])
  })

  it('caches results for an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    await ddb.searchDiscDb('Heat', '1995')
    vi.setSystemTime(new Date('2026-12-01T12:59:00Z'))
    await ddb.searchDiscDb('HEAT', '1995')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await ddb.searchDiscDb('Heat', '1986')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date('2026-12-01T13:01:00Z'))
    await ddb.searchDiscDb('Heat', '1995')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('reports GraphQL and HTTP errors', async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ errors: [{ message: 'Syntax error' }] }))
    await expect(ddb.searchDiscDb('Heat', '')).rejects.toThrow('TheDiscDB: Syntax error')
    fetchMock.mockImplementationOnce(async () => jsonResponse({}, 502))
    await expect(ddb.searchDiscDb('Heat', '')).rejects.toThrow('TheDiscDB error 502')
  })
})
