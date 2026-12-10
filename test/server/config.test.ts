import { describe, expect, it, vi } from 'vitest'

const VARS = [
  'MUSIC_STAGING', 'COMPLETED_DIR', 'REJECTED_DIR', 'BUSY_DIRS', 'MUSIC_FLAC_DIR', 'MUSIC_MP3_DIR', 'MOVIES_DIR', 'TV_DIR',
  'REQUIRE_NETWORK_MOUNT', 'SETTLE_MINUTES', 'STATE_DIR', 'BEET', 'TMDB_API_KEY', 'ARM_URL', 'ARM_PUBLIC_PORT',
  'PICARD_PUBLIC_PORT', 'DISC_VIEWER_PUBLIC_PORT', 'MUSICBRAINZ_CONTACT', 'APP_PASSWORD', 'SESSION_SECRET',
]

/** Load config.ts fresh with exactly these settings in the environment. */
async function load(env: Record<string, string> = {}) {
  for (const name of VARS) vi.stubEnv(name, undefined)
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  return import('../../src/server/config')
}

describe('config', () => {
  it('defaults to the ripping VM layout', async () => {
    const { config } = await load()
    expect(config).toMatchObject({
      musicStaging: '/home/arm/music',
      completed: '/home/arm/media/completed',
      rejected: '/home/arm/media/rejected',
      busyDirs: ['/home/arm/media/raw', '/home/arm/media/transcode'],
      moviesDir: '/mnt/nas/movies',
      tvDir: '/mnt/nas/tv',
      requireNetworkMount: true,
      settleMinutes: 10,
      beet: 'beet',
      armPort: 8080,
      picardPort: 0,
      discViewerPort: 0,
      tmdbKey: '',
      appPassword: '',
    })
  })

  it('reads folders from the environment', async () => {
    const { config } = await load({ MOVIES_DIR: '/data/movies', BUSY_DIRS: '  /a   /b ' })
    expect(config.moviesDir).toBe('/data/movies')
    expect(config.busyDirs).toEqual(['/a', '/b'])
  })

  it('an empty BUSY_DIRS turns the busy check off', async () => {
    expect((await load({ BUSY_DIRS: '' })).config.busyDirs).toEqual([])
  })

  it('reads numbers, falling back on blank or invalid values', async () => {
    expect((await load({ SETTLE_MINUTES: '0' })).config.settleMinutes).toBe(0)
    expect((await load({ SETTLE_MINUTES: '2.5' })).config.settleMinutes).toBe(2.5)
    expect((await load({ SETTLE_MINUTES: 'soon' })).config.settleMinutes).toBe(10)
    expect((await load({ SETTLE_MINUTES: '' })).config.settleMinutes).toBe(10)
  })

  it('reads booleans, falling back on blank values', async () => {
    expect((await load({ REQUIRE_NETWORK_MOUNT: 'false' })).config.requireNetworkMount).toBe(false)
    expect((await load({ REQUIRE_NETWORK_MOUNT: '0' })).config.requireNetworkMount).toBe(false)
    expect((await load({ REQUIRE_NETWORK_MOUNT: 'YES' })).config.requireNetworkMount).toBe(true)
    expect((await load({ REQUIRE_NETWORK_MOUNT: 'on' })).config.requireNetworkMount).toBe(true)
    expect((await load({ REQUIRE_NETWORK_MOUNT: '' })).config.requireNetworkMount).toBe(true)
  })

  it('tells the browser what is configured without leaking secrets', async () => {
    const { publicConfig } = await load({ TMDB_API_KEY: 'tmdb-secret', APP_PASSWORD: 'hunter2', PICARD_PUBLIC_PORT: '5800', DISC_VIEWER_PUBLIC_PORT: '5810' })
    const pub = publicConfig()
    expect(pub).toEqual({ armPort: 8080, picardPort: 5800, discViewerPort: 5810, tmdbConfigured: true, authEnabled: true })
    expect(JSON.stringify(pub)).not.toMatch(/tmdb-secret|hunter2/)
    expect((await load()).publicConfig()).toMatchObject({ tmdbConfigured: false, authEnabled: false })
  })
})
