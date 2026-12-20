// The show as it is on the NAS, for the review page's titles table (TV): the season at a glance (a chip per
// episode) above the table, and the rest of the show (other seasons, bonus features) under it. The table itself
// lines each episode up with the file on the NAS and the title from this disc (see routes/video.$id.tsx).
import type { ReactNode } from 'react'
import { Mono, Notice, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { episodeRanges, incomingExtras, type EpisodeLine, type EpisodeStatus, type NasShow } from '~/lib/nas'
import { cn } from '~/lib/utils'

const STATUS: Record<EpisodeStatus, { label: string; chip: string }> = {
  nas: { label: 'On the NAS', chip: 'border-success/30 bg-success-soft text-success' },
  incoming: { label: 'From this disc', chip: 'border-primary bg-primary text-primary-foreground' },
  both: { label: 'On the NAS and from this disc', chip: 'border-destructive/50 bg-danger-soft text-destructive' },
  missing: { label: 'Not on the NAS', chip: 'border-dashed border-muted-foreground/40 text-muted-foreground' },
}

const pad = (n: number) => String(n).padStart(2, '0')
const CHIP = 'min-w-11 rounded-md border px-1.5 py-0.5 text-center font-mono text-xs font-medium tabular-nums'

/** "E16" in the colour of its status (the key above the table explains them). */
export function EpisodeChip({ line, className }: { line: EpisodeLine; className?: string }) {
  return (
    <span data-status={line.status} title={chipTitle(line)} className={cn('inline-block', CHIP, STATUS[line.status].chip, className)}>
      E{pad(line.episode)}
    </span>
  )
}

/** The section's line under its title: where the show is on the NAS. */
export function nasDescription({ show, loading, error, folder }: { show: NasShow | null; loading: boolean; error: string | null; folder: string | null }): ReactNode {
  if (loading && !show) return 'Looking for this show on the NAS…'
  if (error) return "Couldn't check the NAS for this show."
  if (show)
    return (
      <>
        Each episode in <Mono>tv/{show.name}</Mono>, next to the title this disc adds. Click a row to check its title.
      </>
    )
  return (
    <>
      Nothing from this show is on the NAS yet{folder ? <> : saving creates <Mono>tv/{folder}</Mono></> : ''}. Click a row to check its title.
    </>
  )
}

/**
 * The season at a glance: how many episodes are on the NAS and on this disc, a chip per episode (a chip with a
 * title from this disc opens its row), the key, and a warning for episodes this disc would save a second time.
 */
export function SeasonSummary({
  lines,
  season,
  tmdbCount,
  loading,
  error,
  onPick,
}: {
  lines: EpisodeLine[]
  season: number
  tmdbCount: number
  loading: boolean
  error: string | null // the NAS couldn't be read: don't claim the show isn't there
  onPick: (line: EpisodeLine) => void
}) {
  const count = (s: EpisodeStatus) => lines.filter((l) => l.status === s).length
  const both = lines.filter((l) => l.status === 'both')
  const seasonName = season === 0 ? 'Specials' : `Season ${season}`

  return (
    <div className="flex flex-col gap-3" data-nas-summary>
      {loading && !lines.length && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          Reading the NAS…
        </p>
      )}
      {error && !loading && <Notice tone="bad">{error}</Notice>}

      {lines.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="font-medium">{seasonName}</h3>
            <p className="text-sm text-muted-foreground">
              {[
                `${count('nas') + count('both')} on the NAS`,
                `${count('incoming') + count('both')} from this disc`,
                tmdbCount ? `${count('missing')} missing of ${tmdbCount} (TMDb)` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <ul className="flex flex-wrap gap-1" aria-label={`${seasonName} episodes`}>
            {lines.map((l) => (
              <li key={l.episode}>
                {l.incoming.length ? (
                  <button
                    type="button"
                    data-status={l.status}
                    title={`${chipTitle(l)}\n(click to check this disc's title)`}
                    className={cn(CHIP, STATUS[l.status].chip, 'cursor-pointer transition-shadow hover:ring-2 hover:ring-ring/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}
                    onClick={() => onPick(l)}
                  >
                    E{pad(l.episode)}
                  </button>
                ) : (
                  <EpisodeChip line={l} />
                )}
              </li>
            ))}
          </ul>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Key">
            {(Object.keys(STATUS) as EpisodeStatus[])
              .filter((s) => count(s) > 0)
              .map((s) => (
                <li key={s} className="flex items-center gap-1.5">
                  <span className={cn('inline-block size-3 rounded-sm border', STATUS[s].chip)} aria-hidden />
                  {STATUS[s].label}
                </li>
              ))}
          </ul>
        </div>
      )}

      {both.length > 0 && (
        <Notice tone="warn" title={`${episodeRanges(both.map((l) => l.episode))} ${both.length === 1 ? 'is' : 'are'} already on the NAS`}>
          Saving adds a second file for {both.length === 1 ? 'it' : 'each'}, and Jellyfin will list {both.length === 1 ? 'it' : 'them'} twice. Open the red{' '}
          {both.length === 1 ? 'row' : 'rows'} below to check the episode number, or set {both.length === 1 ? 'its title' : 'their titles'} to "Not wanted".
        </Notice>
      )}
    </div>
  )
}

/** The rest of the show on the NAS: its other seasons, and its bonus features next to the ones this disc adds. */
export function ShowExtras({ show, season, moves }: { show: NasShow | null; season: number; moves: { rel: string; dest: string }[] }) {
  const extrasIn = incomingExtras(moves)
  const otherSeasons = (show?.seasons ?? []).filter((s) => s.season !== season && s.episodes.length)
  const nasExtras = (show?.extras ?? []).reduce((n, e) => n + e.files.length, 0)
  if (!otherSeasons.length && !nasExtras && !extrasIn.length) return null

  return (
    <div className="flex flex-col gap-3">
      {otherSeasons.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Also on the NAS:{' '}
          {otherSeasons
            .map((s) => `${s.season === 0 ? 'Specials' : `Season ${s.season}`} (${episodeRanges(s.episodes.map((e) => e.episode))})`)
            .join(' · ')}
        </p>
      )}

      {(nasExtras > 0 || extrasIn.length > 0) && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Bonus features: {nasExtras} on the NAS{extrasIn.length ? `, ${extrasIn.length} from this disc` : ''}
          </summary>
          <ul className="mt-2 space-y-0.5 rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">
            {(show?.extras ?? []).flatMap((e) =>
              e.files.map((f) => (
                <li key={`${e.folder}/${f}`} className="break-all">
                  <span className="text-muted-foreground">{e.folder}/</span>
                  {f}
                </li>
              )),
            )}
            {extrasIn.map((e) => (
              <li key={e.rel} className="flex flex-wrap items-center gap-x-2 break-all">
                <span>
                  <span className="text-muted-foreground">{e.folder}/</span>
                  {e.file}
                </span>
                <Badge className="font-sans">from this disc</Badge>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function chipTitle(l: EpisodeLine) {
  const head = `E${pad(l.episode)}${l.name ? ` · ${l.name}` : ''}: ${STATUS[l.status].label}`
  const nas = l.nas.length ? `\nOn the NAS: ${l.nas.join(', ')}` : ''
  const disc = l.incoming.length ? `\nFrom this disc: ${l.incoming.map((rel) => rel.split('/').pop()).join(', ')}` : ''
  return head + nas + disc
}
