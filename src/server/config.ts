// All settings come from environment variables (deploy/.env.example lists and explains them).
const env = (name: string, fallback = '') => process.env[name] ?? fallback
const num = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && process.env[name] !== '' ? v : fallback
}
const bool = (name: string, fallback: boolean) => {
  const v = process.env[name]
  return v === undefined || v === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())
}

export const config = {
  // Staging on the VM's disk (where ARM leaves finished rips)
  musicStaging: env('MUSIC_STAGING', '/home/arm/music'),
  completed: env('COMPLETED_DIR', '/home/arm/media/completed'),
  rejected: env('REJECTED_DIR', '/home/arm/media/rejected'),
  busyDirs: env('BUSY_DIRS', '/home/arm/media/raw /home/arm/media/transcode').split(/\s+/).filter(Boolean),

  // Destinations on the NAS
  musicFlacDir: env('MUSIC_FLAC_DIR', '/mnt/nas/music-flac'),
  musicMp3Dir: env('MUSIC_MP3_DIR', '/mnt/nas/music'),
  moviesDir: env('MOVIES_DIR', '/mnt/nas/movies'),
  tvDir: env('TV_DIR', '/mnt/nas/tv'),
  gamesDir: env('GAMES_DIR', '/mnt/nas/games'), // PlayStation 2 ISOs go in its ps2 folder
  requireNetworkMount: bool('REQUIRE_NETWORK_MOUNT', true),

  // A rip counts as finished once nothing in it changed for this long
  settleMinutes: num('SETTLE_MINUTES', 10),

  // App state (sqlite history, thumbnail cache, beets overlay)
  stateDir: env('STATE_DIR', '/home/arm/rip-review'),

  beet: env('BEET', 'beet'),
  tmdbKey: env('TMDB_API_KEY'),
  armUrl: env('ARM_URL', 'http://host.docker.internal:8080'), // server-side, for the job list
  armPort: num('ARM_PUBLIC_PORT', 8080), // for links shown in the browser
  picardPort: num('PICARD_PUBLIC_PORT', 0), // 0 = Picard not installed
  discViewerPort: num('DISC_VIEWER_PUBLIC_PORT', 0), // 0 = disc viewer not installed
  musicbrainzContact: env('MUSICBRAINZ_CONTACT'),
  // redump.org's list of verified PlayStation 2 discs (a zip holding a .dat), for checking game rips
  redumpPs2Url: env('REDUMP_PS2_DAT_URL', 'http://redump.org/datfile/ps2/'),

  // Optional Ollama server with an audio model: a second opinion on audio tracks that may be commentaries
  ollamaUrl: env('OLLAMA_URL'),
  ollamaAudioModel: env('OLLAMA_AUDIO_MODEL', 'gemma4:e2b'),

  appPassword: env('APP_PASSWORD'),
  sessionSecret: env('SESSION_SECRET'),
}

export type PublicConfig = {
  armPort: number
  picardPort: number
  discViewerPort: number
  tmdbConfigured: boolean
  authEnabled: boolean
}

export const publicConfig = (): PublicConfig => ({
  armPort: config.armPort,
  picardPort: config.picardPort,
  discViewerPort: config.discViewerPort,
  tmdbConfigured: Boolean(config.tmdbKey),
  authEnabled: Boolean(config.appPassword),
})
