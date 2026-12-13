// The Tracker page in a real browser, against the built app. Run with `npm run test:e2e`.
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { clearLibrary, clearTracker, libraryFiles, rows, seedTracker, signIn } from './helpers'

const addForm = (page: Page) => page.getByRole('region', { name: 'Add to the list' })
const progress = (page: Page) => page.getByRole('region', { name: 'Progress' })
const filterButton = (page: Page, label: string) => page.getByRole('group', { name: 'Show' }).getByRole('button', { name: new RegExp(`^${label} \\d+$`) })

/** Open the Tracker page with these rows already on the list. */
async function openWith(page: Page, seed: Parameters<typeof seedTracker>[0]) {
  await page.goto('/tracker')
  seedTracker(seed)
  await page.reload()
}

test.beforeEach(() => {
  clearTracker()
  clearLibrary()
})

test.describe('signing in', () => {
  test('asks for the password first, then the nav leads to the Tracker', async ({ page }) => {
    await page.goto('/tracker')
    await expect(page).toHaveURL('/login')

    await page.getByLabel('Password').fill('not the password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByText('Wrong password.')).toBeVisible()

    await signIn(page)
    await page.getByRole('link', { name: 'Tracker' }).click()
    await expect(page).toHaveURL('/tracker')
    await expect(page.getByRole('heading', { name: 'Ripping tracker' })).toBeVisible()
    await expect(page.getByText('Nothing on the list yet.')).toBeVisible()
  })

  test('signing out from the Tracker locks it again', async ({ page }) => {
    await signIn(page)
    await page.goto('/tracker')
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.goto('/tracker')
    await expect(page).toHaveURL('/login')
  })
})

test.describe('signed in', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
  })

  test('tracks a disc from wish list to ripped, with a detour for missing bonus features', async ({ page }) => {
    await page.goto('/tracker')
    const form = addForm(page)
    await form.getByLabel('Title').fill('The Polar Express')
    await form.getByLabel('Year').fill('2004')
    await form.getByLabel('Format').selectOption({ label: 'Blu-ray' })
    await form.getByLabel('Status').selectOption({ label: 'Want to buy' })
    await form.getByRole('button', { name: 'Add', exact: true }).click()

    await expect(form.getByRole('status')).toHaveText('Added The Polar Express (2004).')
    // Ready for the next title: cleared and focused, keeping format and status
    await expect(form.getByLabel('Title')).toHaveValue('')
    await expect(form.getByLabel('Title')).toBeFocused()
    await expect(form.getByLabel('Status')).toHaveValue('wanted')
    await expect(progress(page)).toContainText('No discs on hand yet')
    await expect.poll(() => rows(page)).toEqual(['The Polar Express | Want to buy'])

    const status = page.getByLabel('Status of The Polar Express (2004)')
    await status.selectOption({ label: 'To rip' }) // bought it
    await expect(progress(page)).toContainText('0 of 1 discs you own are ripped')
    await status.selectOption({ label: 'Ripped' })
    await expect(progress(page)).toContainText('1 of 1 discs you own are ripped')
    await expect(progress(page)).toContainText('100%')

    // None of the bonus features came through: Needs attention asks what's wrong before saving
    await status.selectOption({ label: 'Needs attention' })
    const edit = page.getByRole('form', { name: 'Edit The Polar Express (2004)' })
    const issue = edit.getByLabel('What needs attention')
    await expect(issue).toBeFocused()
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit).toBeVisible() // the browser won't submit it empty
    await issue.fill('Bonus features not detected')
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit).toBeHidden()

    const row = page.getByRole('row', { name: /The Polar Express/ })
    await expect(row.locator('.issue')).toHaveText('Bonus features not detected')
    await expect(filterButton(page, 'Needs attention')).toHaveText('Needs attention 1')
    await expect(progress(page)).toContainText('0 of 1 discs you own are ripped')

    // Still there after a reload
    await page.reload()
    await expect(page.getByRole('row', { name: /The Polar Express/ }).locator('.issue')).toHaveText('Bonus features not detected')

    // Re-ripped with its bonus features
    await page.getByLabel('Status of The Polar Express (2004)').selectOption({ label: 'Ripped' })
    await expect(page.getByRole('row', { name: /The Polar Express/ }).locator('.issue')).toHaveCount(0)
    await expect(progress(page)).toContainText('1 of 1 discs you own are ripped')
    await expect.poll(() => rows(page)).toEqual(['The Polar Express | Ripped'])
  })

  test('marks titles already in the library with a check mark', async ({ page }) => {
    libraryFiles([
      'movies/Heat (1995) [tmdbid-949]/Heat (1995).mkv',
      'movies/Amélie (2001)/Amélie (2001).mkv',
      'movies/Only a Poster (2010)/poster.jpg',
      'tv/The Office (2005)/Season 1/The Office - S01E01 - Pilot.mkv',
    ])
    await openWith(page, [
      { title: 'Heat', year: '1995', status: 'done' },
      { title: 'The Polar Express', year: '2004', status: 'to_rip' },
      { title: 'Only a Poster', year: '2010', status: 'to_rip' },
      { kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 1', status: 'done' },
      { kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 2', status: 'wanted' },
    ])
    await expect(page.getByRole('columnheader', { name: 'In library' })).toBeVisible()
    const check = (row: string | RegExp) => page.getByRole('row', { name: row }).getByRole('link', { name: /^In library: / })

    await expect(check(/Heat/)).toHaveText('✓')
    await expect(check(/Heat/)).toHaveAccessibleName('In library: Heat (1995) [tmdbid-949]')
    await expect(check(/Season 1/)).toHaveAccessibleName('In library: The Office (2005)')
    await expect(check(/The Polar Express/)).toHaveCount(0) // not ripped yet
    await expect(check(/Only a Poster/)).toHaveCount(0) // a folder without a video file
    await expect(check(/Season 2/)).toHaveCount(0) // the show is there, this season isn't
    await expect(page.getByText("Couldn't check what's in the library")).toHaveCount(0)
    // The old Library buttons are gone
    await expect(page.locator('table.tracker').getByRole('link', { name: 'Library', exact: true })).toHaveCount(0)

    // A title added now is checked straight away, without reading the NAS again
    const form = addForm(page)
    await form.getByLabel('Title').fill('Amelie')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(check(/Amelie/)).toHaveAccessibleName('In library: Amélie (2001)')

    // The check mark opens the title in the Library page
    await check(/Heat/).click()
    await expect(page).toHaveURL('/library?tab=movies&q=Heat')
    await expect(page.getByText('Heat (1995) [tmdbid-949]')).toBeVisible()
  })

  test('says when it could not check the library, instead of leaving rows unmarked', async ({ page }) => {
    // No NAS folders: as if the NAS weren't mounted
    await openWith(page, [{ title: 'Heat', year: '1995', status: 'done' }])
    await expect(page.locator('[data-slot="notice"][data-tone="warn"]')).toContainText("Couldn't check what's in the library")
    await expect(page.locator('[data-slot="notice"][data-tone="warn"]')).toContainText('nas/movies is not reachable (ENOENT).')
    const cell = page.getByRole('row', { name: /Heat/ }).getByLabel("Couldn't check the library")
    await expect(cell).toHaveText('?')
  })

  test('adds a pasted list, reading years and skipping titles already on the list', async ({ page }) => {
    await openWith(page, [{ title: 'Heat', year: '1995', status: 'done' }])
    const form = addForm(page)
    await form.getByRole('button', { name: 'Several at once' }).click()
    await form.getByLabel('Titles, one per line').fill(['- heat', 'Amélie\t2001', '', 'Paddington 2', 'Paddington 2'].join('\n'))
    await form.getByLabel('Status').selectOption({ label: 'To rip' })
    await form.getByRole('button', { name: 'Add 4 titles' }).click()

    await expect(form.getByRole('status')).toContainText('Added 2 titles.')
    await expect(form.getByRole('status').getByRole('listitem')).toHaveText([
      'Heat (1995) is already on the list (Ripped)',
      'Paddington 2 is already on the list (To rip)',
    ])
    await expect(form.getByLabel('Titles, one per line')).toHaveValue('')
    await expect.poll(() => rows(page)).toEqual(['Amélie | To rip', 'Heat | Ripped', 'Paddington 2 | To rip'])
    await expect(page.getByRole('row', { name: /Amélie/ })).toContainText('(2001)')

    // Switching back to one title clears the old result
    await form.getByRole('button', { name: 'One title' }).click()
    await expect(form.getByRole('status')).toHaveCount(0)
  })

  test('shows the server’s message for an invalid title, and adds nothing', async ({ page }) => {
    await page.goto('/tracker')
    const form = addForm(page)
    await form.getByLabel('Title').fill('Heat')
    await form.getByLabel('Year').fill('95')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(form.getByRole('alert')).toHaveText('Year should be four digits, like 1995 (got "95").')
    await expect(page.getByText('Nothing on the list yet.')).toBeVisible()

    // Adding a title that's already there says so instead of adding it twice
    await form.getByLabel('Year').fill('1995')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(form.getByRole('status')).toHaveText('Added Heat (1995).')
    await form.getByLabel('Title').fill('heat')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(form.getByRole('status')).toHaveText('Heat (1995) is already on the list (To rip).')
    await expect.poll(() => rows(page)).toEqual(['Heat | To rip'])
  })

  test('filters by status and type, keeps the filter in the address, searches and sorts', async ({ page }) => {
    await openWith(page, [
      { title: 'The Polar Express', status: 'attention', issue: 'Bonus features not detected', updatedAt: '2026-12-03T00:00:00.000Z' },
      { title: 'Heat', status: 'done', updatedAt: '2026-12-05T00:00:00.000Z' },
      { kind: 'tv', title: 'The Office', edition: 'Season 2', status: 'to_rip', updatedAt: '2026-12-04T00:00:00.000Z' },
      { kind: 'tv', title: 'Avatar: The Last Airbender', edition: 'Book 1', status: 'attention', issue: 'Episodes missing or out of order', updatedAt: '2026-12-01T00:00:00.000Z' },
      { title: 'Dune', year: '2021', status: 'wanted', notes: 'Wait for the 4K steelbook', updatedAt: '2026-12-02T00:00:00.000Z' },
    ])
    await expect(filterButton(page, 'All')).toHaveAttribute('aria-pressed', 'true')

    await filterButton(page, 'Needs attention').click()
    await expect(page).toHaveURL('/tracker?status=attention')
    await expect(filterButton(page, 'Needs attention')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => rows(page)).toEqual(['Avatar: The Last Airbender | Needs attention', 'The Polar Express | Needs attention'])

    // A bookmarked view opens as it was left
    await page.reload()
    await expect.poll(() => rows(page)).toEqual(['Avatar: The Last Airbender | Needs attention', 'The Polar Express | Needs attention'])

    await page.getByLabel('Type').last().selectOption({ label: 'TV' })
    await expect(page).toHaveURL(/kind=tv/)
    await expect.poll(() => rows(page)).toEqual(['Avatar: The Last Airbender | Needs attention'])

    await filterButton(page, 'All').click()
    await expect.poll(() => rows(page)).toEqual(['Avatar: The Last Airbender | Needs attention', 'The Office | To rip'])
    await page.getByLabel('Type').last().selectOption({ label: 'Movies and TV' })
    await expect(page).toHaveURL('/tracker')

    // Search looks at titles and notes, and the counts follow it
    const search = page.getByRole('searchbox', { name: 'Search the list' })
    await search.fill('steelbook')
    await expect.poll(() => rows(page)).toEqual(['Dune | Want to buy'])
    await expect(filterButton(page, 'All')).toHaveText('All 1')
    await expect(filterButton(page, 'To rip')).toHaveText('To rip 0')
    await search.fill('no such title')
    await expect(page.getByText('Nothing matches.')).toBeVisible()
    await search.fill('')

    // Sorted by title (ignoring "The"), or most recently changed first
    await expect.poll(() => rows(page)).toEqual([
      'Avatar: The Last Airbender | Needs attention',
      'Dune | Want to buy',
      'Heat | Ripped',
      'The Office | To rip',
      'The Polar Express | Needs attention',
    ])
    await page.getByLabel('Sort').selectOption({ label: 'Last changed' })
    await expect(page).toHaveURL('/tracker?sort=updated')
    await expect.poll(() => rows(page)).toEqual([
      'Heat | Ripped',
      'The Office | To rip',
      'The Polar Express | Needs attention',
      'Dune | Want to buy',
      'Avatar: The Last Airbender | Needs attention',
    ])
  })

  test('edits a title, refuses a copy of another row, and cancelling changes nothing', async ({ page }) => {
    await openWith(page, [
      { kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 1', status: 'done' },
      { kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 2', status: 'to_rip' },
    ])
    await page.getByRole('button', { name: 'Edit The Office (2005) · Season 2' }).click()
    const edit = page.getByRole('form', { name: 'Edit The Office (2005) · Season 2' })
    await expect(edit.getByLabel('Title')).toBeFocused()

    await edit.getByLabel('Season or edition').fill('Season 1')
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit.getByRole('alert')).toHaveText('The Office (2005) · Season 1 is already on the list (Ripped).')

    await edit.getByLabel('Season or edition').fill('Season 3')
    await edit.getByLabel('Format').selectOption({ label: 'DVD' })
    await edit.getByLabel('Notes').fill('Disc 2 has a scratch')
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit).toBeHidden()
    const season3 = page.getByRole('row', { name: /Season 3/ })
    await expect(season3).toContainText('DVD')
    await expect(season3).toContainText('Disc 2 has a scratch')

    await page.getByRole('button', { name: 'Edit The Office (2005) · Season 3' }).click()
    await page.getByRole('form', { name: /^Edit / }).getByLabel('Title').fill('Something else')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('form', { name: /^Edit / })).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('row', { name: /Season 3/ })).toContainText('The Office')
    await expect(page.getByText('Something else')).toHaveCount(0)
  })

  test('removes a title only after confirming', async ({ page }) => {
    await openWith(page, [
      { title: 'Heat', year: '1995', status: 'done' },
      { title: 'Paddington 2', status: 'to_rip' },
    ])
    await page.getByRole('button', { name: 'Remove Heat (1995)' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => rows(page)).toEqual(['Heat | Ripped', 'Paddington 2 | To rip'])

    await page.getByRole('button', { name: 'Remove Heat (1995)' }).click()
    await page.getByRole('button', { name: 'Yes, remove Heat (1995)' }).click()
    await expect(page.getByRole('row', { name: /Heat/ })).toHaveCount(0)
    await expect.poll(() => rows(page)).toEqual(['Paddington 2 | To rip'])
    await expect(progress(page)).toContainText('0 of 1 discs you own are ripped')
    await page.reload()
    await expect.poll(() => rows(page)).toEqual(['Paddington 2 | To rip'])
  })

  test('says so when a title was removed in another tab', async ({ page, context }) => {
    await openWith(page, [{ title: 'Heat', year: '1995', status: 'to_rip' }])
    const other = await context.newPage()
    await other.goto('/tracker')
    await other.getByRole('button', { name: 'Remove Heat (1995)' }).click()
    await other.getByRole('button', { name: 'Yes, remove Heat (1995)' }).click()
    await expect(other.getByText('Nothing on the list yet.')).toBeVisible()

    await page.getByLabel('Status of Heat (1995)').selectOption({ label: 'Ripped' })
    await expect(page.getByRole('row', { name: /Heat/ }).getByRole('alert')).toContainText('That title is no longer on the list')
  })

  test('exports the rows shown as a CSV file', async ({ page }) => {
    await openWith(page, [
      { title: 'The Polar Express', year: '2004', format: 'bluray', status: 'attention', issue: 'Bonus features not detected' },
      { title: 'Crouching Tiger, Hidden Dragon', status: 'to_rip', notes: 'Says "4K" on the box' },
      { title: 'Heat', status: 'done' },
    ])
    await filterButton(page, 'Needs attention').click()
    await expect(page).toHaveURL('/tracker?status=attention')
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()])
    expect(download.suggestedFilename()).toMatch(/^ripping-tracker-\d{4}-\d\d-\d\d\.csv$/)
    const csv = await readFile((await download.path())!, 'utf8')
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('﻿Title,Year,Type,Season or edition,Format,Status,Needs attention,Notes,Barcode,Added,Last changed')
    expect(lines[1]).toMatch(/^The Polar Express,2004,Movie,,Blu-ray,Needs attention,Bonus features not detected,,/)
    expect(lines).toHaveLength(3) // header, one row, and the final line break

    await filterButton(page, 'All').click()
    const [all] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()])
    expect(await readFile((await all.path())!, 'utf8')).toContain('"Crouching Tiger, Hidden Dragon",,Movie,,,To rip,,"Says ""4K"" on the box"')
  })

  test('fits a phone screen: only the table scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openWith(page, [
      { title: 'The Polar Express', year: '2004', status: 'attention', issue: 'Bonus features not detected' },
      { kind: 'tv', title: 'Avatar: The Last Airbender', edition: 'Book 1', status: 'to_rip', notes: 'Disc 3 skips near the end' },
    ])
    await expect(addForm(page).getByLabel('Title')).toBeVisible()
    const widths = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }))
    expect(widths.page).toBeLessThanOrEqual(widths.viewport)
    await page.getByLabel('Status of The Polar Express (2004)').scrollIntoViewIfNeeded()
    await expect(page.getByLabel('Status of The Polar Express (2004)')).toBeVisible()
  })
})
