// The ripping tracker end to end: the built app in its own process, called over HTTP like the browser does.
// Run with `npm run test:integration` (it builds the app first).
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { LibraryIndex, TrackerItem } from '../../src/lib/tracker'
import { makeFiles, useTempDir } from '../helpers'
import { startApp, type App } from './app'

type AddResult = { added: TrackerItem[]; skipped: { name: string; reason: string }[] }

let app: App

const list = () => app.call<TrackerItem[]>('getTracker', undefined, { method: 'GET' })
const add = (...items: Record<string, unknown>[]) => app.call<AddResult>('addToTracker', { items })
const update = (id: unknown, changes: Record<string, unknown>) => app.call<TrackerItem>('updateTrackerItem', { id, changes })
const remove = (id: unknown) => app.call<{ deleted: boolean }>('deleteTrackerItem', { id })
const libraryIndex = () => app.call<LibraryIndex>('getTrackerLibrary', undefined, { method: 'GET' })
const summary = async () => (await list()).map((i) => [i.title, i.status, i.issue])

/** The rows the Tracker page rendered, as [status, title], in order. */
const renderedRows = (html: string) => [...html.matchAll(/<tr data-status="(\w+)"><td><strong>([^<]*)<\/strong>/g)].map((m) => [m[1], m[2]])
/** Page text with React's text separators removed, for matching sentences. */
const text = (html: string) => html.replace(/<!-- -->/g, '')

// One app for most tests (starting one takes a moment); each test starts signed in with an empty list.
describe('with the app running', () => {
  beforeAll(async () => {
    app = await startApp()
  }, 30_000)
  afterAll(async () => {
    await app?.stop()
  })
  beforeEach(async () => {
    app.forgetSession()
    expect(await app.signIn()).toBe(true)
    for (const i of await list()) await remove(i.id)
  })

  describe('sign-in', () => {
    beforeEach(() => app.forgetSession())

    it('sends visitors without a session to the login page', async () => {
      const page = await app.page('/tracker')
      expect(page.status).toBe(307)
      expect(page.location).toBe('/login')
    })

    it('refuses every tracker call without a session, and changes nothing', async () => {
      await expect(list()).rejects.toThrow('Not signed in')
      await expect(add({ title: 'Heat' })).rejects.toThrow('Not signed in')
      await expect(update(1, { status: 'done' })).rejects.toThrow('Not signed in')
      await expect(remove(1)).rejects.toThrow('Not signed in')
      await expect(libraryIndex()).rejects.toThrow('Not signed in')
      await app.signIn()
      expect(await list()).toEqual([])
    })

    it('refuses a wrong password', async () => {
      expect(await app.signIn('not the password')).toBe(false)
      await expect(list()).rejects.toThrow('Not signed in')
    })

    it('stops working after signing out', async () => {
      await app.signIn()
      await add({ title: 'Heat' })
      await app.signOut()
      await expect(list()).rejects.toThrow('Not signed in')
      expect((await app.page('/tracker')).status).toBe(307)
    })

    it('refuses changes sent from another site, even with a session (CSRF)', async () => {
      await app.signIn()
      const crossSite = { headers: { 'sec-fetch-site': 'cross-site' } }
      await expect(app.call('addToTracker', { items: [{ title: 'Heat' }] }, crossSite)).rejects.toThrow('Forbidden')
      await expect(app.call('deleteTrackerItem', { id: 1 }, crossSite)).rejects.toThrow('Forbidden')
      expect(await list()).toEqual([])
    })
  })

  describe('keeping the list', () => {
    it('takes a disc from wish list to ripped, with a detour for missing bonus features', async () => {
      const { added } = await add({ kind: 'movie', title: 'The Polar Express', year: '2004', format: 'bluray', status: 'wanted' })
      const id = added[0].id
      expect(await summary()).toEqual([['The Polar Express', 'wanted', '']])

      await update(id, { status: 'to_rip' }) // bought it
      await update(id, { status: 'done' }) // ripped it...
      // ...but none of the bonus features were picked up
      await expect(update(id, { status: 'attention' })).rejects.toThrow('Say what needs attention on The Polar Express')
      await update(id, { status: 'attention', issue: 'Bonus features not detected; re-rip' })
      expect(await summary()).toEqual([['The Polar Express', 'attention', 'Bonus features not detected; re-rip']])

      // Re-ripped with the bonus features
      const fixed = await update(id, { status: 'done', notes: 'Re-ripped with MINLENGTH 120' })
      expect(fixed).toMatchObject({ id, status: 'done', issue: '', notes: 'Re-ripped with MINLENGTH 120', format: 'bluray', year: '2004' })
      expect(fixed.updatedAt > added[0].updatedAt).toBe(true)
      expect(await list()).toEqual([fixed])
    })

    it('adds a pasted list in one go, skipping titles already on the list', async () => {
      await add({ title: 'Heat', year: '1995', status: 'done' })
      const r = await add(
        { title: 'Paddington 2', status: 'to_rip' },
        { title: 'heat', status: 'to_rip' },
        { title: 'Amélie', year: '2001', status: 'to_rip' },
        { title: 'Paddington 2', status: 'to_rip' },
      )
      expect(r.added.map((i) => i.title)).toEqual(['Paddington 2', 'Amélie'])
      expect(r.skipped).toEqual([
        { name: 'heat', reason: 'Heat (1995) is already on the list (Ripped)' },
        { name: 'Paddington 2', reason: 'Paddington 2 is already on the list (To rip)' },
      ])
      expect((await list()).map((i) => i.title)).toEqual(['Heat', 'Paddington 2', 'Amélie'])
    })

    it('keeps each season of a show as its own row', async () => {
      const office = { kind: 'tv', title: 'The Office', year: '2005' }
      await add({ ...office, edition: 'Season 1', status: 'done' }, { ...office, edition: 'Season 2', status: 'to_rip' })
      await expect(update((await list())[1].id, { edition: 'Season 1' })).rejects.toThrow('The Office (2005) · Season 1 is already on the list (Ripped).')
      expect((await list()).map((i) => [i.edition, i.status])).toEqual([
        ['Season 1', 'done'],
        ['Season 2', 'to_rip'],
      ])
    })

    it('turns away invalid input with a message, and changes nothing', async () => {
      const [heat] = (await add({ title: 'Heat', year: '1995' })).added
      await expect(add({ title: '   ' })).rejects.toThrow('Title is required.')
      await expect(add({ title: 'Heat 2', year: '95' })).rejects.toThrow('Year should be four digits')
      await expect(add({ title: 'Ok' }, { title: 'Bad', kind: 'music' })).rejects.toThrow('"Bad": Unknown type: "music"')
      await expect(app.call('addToTracker', { items: 'Heat' })).rejects.toThrow('Nothing to add.')
      await expect(app.call('addToTracker')).rejects.toThrow('Nothing to add.')
      await expect(update(heat.id, { status: 'lost' })).rejects.toThrow('Unknown status: "lost"')
      await expect(update(heat.id + 100, { status: 'done' })).rejects.toThrow('That title is no longer on the list')
      await expect(update(String(heat.id), { status: 'done' })).rejects.toThrow('Unknown title.')
      await expect(remove('all')).rejects.toThrow('Unknown title.')
      expect(await list()).toEqual([heat])
    })

    it('removes a title, and removing it again is not an error', async () => {
      const [heat, up] = (await add({ title: 'Heat' }, { title: 'Up' })).added
      expect(await remove(heat.id)).toEqual({ deleted: true })
      expect(await remove(heat.id)).toEqual({ deleted: false })
      expect(await list()).toEqual([up])
    })
  })

  describe('what is in the library', () => {
    const nas = () => path.join(app.root, 'nas')
    beforeEach(() => rm(nas(), { recursive: true, force: true }))

    it('says which NAS shares it could not read, rather than calling the library empty', async () => {
      expect(await libraryIndex()).toEqual({
        movies: null,
        shows: null,
        problems: [`${path.join(nas(), 'movies')} is not reachable (ENOENT).`, `${path.join(nas(), 'tv')} is not reachable (ENOENT).`],
      })
    })

    it('lists the movies and the seasons of shows that are on the NAS', async () => {
      await makeFiles(nas(), [
        'movies/Heat (1995) [tmdbid-949]/Heat (1995).mkv',
        'movies/Not Ripped Yet (2001)/poster.jpg',
        'tv/The Office (2005)/Season 1/The Office - S01E01 - Pilot.mkv',
        'tv/The Office (2005)/Season 02/The Office - S02E01 - The Dundies.mkv',
      ])
      expect(await libraryIndex()).toEqual({
        movies: [{ name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949' }],
        shows: [{ name: 'The Office (2005)', title: 'The Office', year: '2005', tmdbId: null, seasons: [1, 2] }],
        problems: [],
      })
    })
  })

  describe('the Tracker page', () => {
    it('shows guidance when the list is empty', async () => {
      const page = await app.page('/tracker')
      expect(page.status).toBe(200)
      expect(text(page.html)).toContain('Nothing on the list yet.')
      expect(renderedRows(page.html)).toEqual([])
    })

    it('lists every title by name, with progress and what needs attention', async () => {
      await add(
        { title: 'The Polar Express', year: '2004', status: 'attention', issue: 'Bonus features not detected' },
        { title: 'Heat', year: '1995', status: 'done' },
        { title: 'Paddington 2', status: 'to_rip' },
        { title: 'Dune', year: '2021', status: 'wanted', format: 'uhd' },
      )
      const { status, html } = await app.page('/tracker')
      expect(status).toBe(200)
      // Sorted by title, ignoring "The"
      expect(renderedRows(html)).toEqual([
        ['wanted', 'Dune'],
        ['done', 'Heat'],
        ['to_rip', 'Paddington 2'],
        ['attention', 'The Polar Express'],
      ])
      expect(text(html)).toContain('1 of 3 discs you own are ripped')
      expect(text(html)).toContain('1 left to rip · 1 needs attention · 1 to buy')
      expect(html).toContain('<div class="issue">Bonus features not detected</div>')
      expect(html).toMatch(/<a [^>]*href="\/tracker"[^>]*>Tracker<\/a>/)
    })

    it('opens a bookmarked view (by status or type), and sends unknown filters to the full list', async () => {
      await add(
        { title: 'The Polar Express', status: 'attention', issue: 'Bonus features not detected' },
        { title: 'Heat', status: 'done' },
        { kind: 'tv', title: 'The Office', edition: 'Season 2', status: 'attention', issue: 'Episodes missing or out of order' },
      )
      expect(renderedRows((await app.page('/tracker?status=attention')).html)).toEqual([
        ['attention', 'The Office'],
        ['attention', 'The Polar Express'],
      ])
      expect(renderedRows((await app.page('/tracker?kind=tv')).html)).toEqual([['attention', 'The Office']])
      expect(renderedRows((await app.page('/tracker?status=attention&kind=movie')).html)).toEqual([['attention', 'The Polar Express']])
      expect(await app.page('/tracker?status=bogus&kind=vinyl')).toMatchObject({ status: 307, location: '/tracker' })
      expect(renderedRows((await app.page('/tracker')).html)).toHaveLength(3)
    })

    it('shows titles as text, never as markup', async () => {
      await add({ title: '<img src=x onerror=alert(1)>', notes: '<script>alert(2)</script>' })
      const { html } = await app.page('/tracker')
      expect(html).not.toContain('<img src=x onerror=alert(1)>')
      expect(html).not.toContain('<script>alert(2)</script>')
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    })
  })
})

describe('after a restart', () => {
  const tmp = useTempDir()

  it('keeps the list (it lives in state.db in STATE_DIR)', async () => {
    app = await startApp({ dir: tmp.path })
    try {
      await app.signIn()
      await add({ title: 'The Polar Express', year: '2004', status: 'attention', issue: 'Bonus features not detected' }, { title: 'Heat', status: 'done' })
      const before = await list()
      await app.stop()

      app = await startApp({ dir: tmp.path })
      await app.signIn()
      expect(await list()).toEqual(before)
    } finally {
      await app.stop()
    }
  }, 60_000)
})
