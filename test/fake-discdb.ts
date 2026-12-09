// A stand-in for TheDiscDB's GraphQL API, for the integration and browser tests: answers barcode lookups
// (findByBarcode in src/server/discdb.ts) from a small catalogue, so the tests never call the real site.
import http from 'node:http'
import type net from 'node:net'

export type FakeRelease = { title: string; year: number; upc: string; discs: { format: string }[] }
export type FakeMedia = { title: string; year: number; type: string; releases: FakeRelease[] }

export const CATALOGUE: FakeMedia[] = [
  {
    title: 'Heat',
    year: 1995,
    type: 'Movie',
    releases: [{ title: 'Ultimate Collector’s Edition 4K', year: 2022, upc: '786936889246', discs: [{ format: 'Blu-Ray' }, { format: 'UHD' }, { format: 'Blu-Ray' }] }],
  },
  { title: '24', year: 2001, type: 'Series', releases: [{ title: 'Season 1', year: 2002, upc: '024543636960', discs: [{ format: 'DVD' }, { format: 'DVD' }] }] },
]

/** A barcode the catalogue doesn't have (valid check digit). */
export const UNKNOWN_BARCODE = '036000291452'

/**
 * Start the fake on 127.0.0.1 (on `port`, or a free one). Its address goes in the app's DISCDB_URL.
 * `state.failing` makes it answer 503, as when TheDiscDB is down, and `state.delayMs` makes it slow. A test
 * in another process sets them by POSTing e.g. {"failing": true} or {"delayMs": 800} to /control.
 */
export async function startFakeDiscDb(port = 0) {
  const state = { failing: false, delayMs: 0, requests: 0 }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/control') {
        try {
          const { failing = false, delayMs = 0 } = JSON.parse(body)
          Object.assign(state, { failing: Boolean(failing), delayMs: Number(delayMs) || 0 })
        } catch {}
        return res.end(JSON.stringify(state))
      }
      state.requests++
      setTimeout(() => answer(body), state.delayMs)
    })
    const answer = (body: string) => {
      if (state.failing) {
        res.statusCode = 503
        return res.end('{}')
      }
      let upcs: string[] = []
      try {
        upcs = JSON.parse(body)?.variables?.upcs ?? []
      } catch {}
      const nodes = CATALOGUE.filter((m) => m.releases.some((r) => upcs.includes(r.upc)))
      res.end(JSON.stringify({ data: { mediaItems: { nodes } } }))
    }
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const { port: bound } = server.address() as net.AddressInfo
  return {
    url: `http://127.0.0.1:${bound}/graphql/`,
    state,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
