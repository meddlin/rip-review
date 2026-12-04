// TheDiscDB (thediscdb.com) GraphQL client: disc-level catalogue of titles, with the names
// and types of bonus features and episodes. No API key needed.
import type { DdbMedia } from '../lib/discdb'

const URL = process.env.DISCDB_URL || 'https://thediscdb.com/graphql/'
const UA = `rip-review/0.1 ( ${process.env.MUSICBRAINZ_CONTACT || 'self-hosted'} )`
const STOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'and', 'or'])

const FIELDS = `
  title year type
  externalids { tmdb imdb }
  releases {
    title year upc
    discs { index name format titles { index duration size itemType item { title type season episode } } }
  }`

const cache = new Map<string, { at: number; data: DdbMedia[] }>()
const HOUR = 3600_000

/** Search by the words of a title (all must appear), optionally narrowed by year. */
export async function searchDiscDb(title: string, year: string): Promise<DdbMedia[]> {
  const words = title
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP.has(w.toLowerCase()))
    .slice(0, 6)
  if (!words.length) return []
  const key = `${words.join(' ').toLowerCase()}|${year}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < HOUR) return hit.data

  const decls = words.map((_, i) => `$w${i}: String!`).join(', ')
  const where = words.map((_, i) => `{ title: { contains: $w${i} } }`).join(', ')
  const query = `query Search(${decls}) { mediaItems(where: { and: [${where}] }, first: 25) { nodes { ${FIELDS} } } }`
  const res = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA },
    body: JSON.stringify({ query, variables: Object.fromEntries(words.map((w, i) => [`w${i}`, w])) }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`TheDiscDB error ${res.status}`)
  const body = (await res.json()) as { data?: { mediaItems?: { nodes?: DdbMedia[] } }; errors?: { message: string }[] }
  if (body.errors?.length) throw new Error(`TheDiscDB: ${body.errors[0].message}`)
  let nodes = body.data?.mediaItems?.nodes ?? []
  // Prefer the right year when there are several (remakes); keep others as fallbacks
  if (/^\d{4}$/.test(year)) nodes = [...nodes].sort((a, b) => Number(b.year === Number(year)) - Number(a.year === Number(year)))
  cache.set(key, { at: Date.now(), data: nodes })
  return nodes
}
