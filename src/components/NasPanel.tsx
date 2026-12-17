// "Already on the NAS": for a TV rip, the show's season as it is on the NAS next to what this
// disc would add, so missing episodes, overlaps and the show's bonus features are seen before saving.
import { HardDrive } from 'lucide-react'
import { Mono, Notice, Section, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { episodeRanges, incomingExtras, seasonOverview, type EpisodeLine, type EpisodeStatus, type NasShow } from '~/lib/nas'
import { cn } from '~/lib/utils'

const STATUS: Record<EpisodeStatus, { label: string; chip: string }> = {
  nas: { label: 'On the NAS', chip: 'border-success/30 bg-success-soft text-success' },
  incoming: { label: 'From this disc', chip: 'border-primary bg-primary text-primary-foreground' },
  both: { label: 'On the NAS and from this disc', chip: 'border-destructive/50 bg-danger-soft text-destructive' },
  missing: { label: 'Not on the NAS', chip: 'border-dashed border-muted-foreground/40 text-muted-foreground' },
}

const pad = (n: number) => String(n).padStart(2, '0')
const files = (list: string[]) => (list.length ? list.join(', ') : '—')

export function NasPanel({
  show,
  loading,
  error,
  season,
  moves,
  tmdb,
  folder,
}: {
  show: NasShow | null
  loading: boolean
  error: string | null // the NAS couldn't be read: don't claim the show isn't there
  season: number
  moves: { rel: string; dest: string }[]
  tmdb: { number: number; name: string }[]
  folder: string | null // the show folder this rip will be saved into
}) {
  const lines = seasonOverview({ season, show, moves, tmdb })
  const count = (s: EpisodeStatus) => lines.filter((l) => l.status === s).length
  const both = lines.filter((l) => l.status === 'both')
  const extrasIn = incomingExtras(moves)
  const otherSeasons = (show?.seasons ?? []).filter((s) => s.season !== season && s.episodes.length)
  const nasExtras = (show?.extras ?? []).reduce((n, e) => n + e.files.length, 0)
  const seasonName = season === 0 ? 'Specials' : `Season ${season}`
  const named = lines.some((l) => l.name) // TMDb names, when TMDb is set up and the show matched

  return (
    <Section
      icon={HardDrive}
      title="Already on the NAS"
      data-nas-panel
      description={
        loading && !show ? (
          'Looking for this show on the NAS…'
        ) : error ? (
          "Couldn't check the NAS for this show."
        ) : show ? (
          <>
            What's in <Mono>tv/{show.name}</Mono>, next to what this disc adds.
          </>
        ) : (
          <>Nothing from this show is on the NAS yet{folder ? <> : saving creates <Mono>tv/{folder}</Mono></> : ''}.</>
        )
      }
      bodyClassName="flex flex-col gap-4"
    >
      {loading && !show && (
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
            <p className="text-sm text-muted-foreground" data-nas-summary>
              {[
                `${count('nas') + count('both')} on the NAS`,
                `${count('incoming') + count('both')} from this disc`,
                tmdb.length ? `${count('missing')} missing of ${tmdb.length} (TMDb)` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <ul className="flex flex-wrap gap-1" aria-label={`${seasonName} episodes`}>
            {lines.map((l) => (
              <li
                key={l.episode}
                data-status={l.status}
                title={chipTitle(l)}
                className={cn('min-w-11 rounded-md border px-1.5 py-0.5 text-center font-mono text-xs font-medium tabular-nums', STATUS[l.status].chip)}
              >
                E{pad(l.episode)}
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
          Saving adds a second file for {both.length === 1 ? 'it' : 'each'}, and Jellyfin will list {both.length === 1 ? 'it' : 'them'} twice. Check the episode numbers
          above, or set {both.length === 1 ? 'this title' : 'these titles'} to "Not wanted".
        </Notice>
      )}

      {lines.length > 0 && (
        <details open={both.length > 0 || lines.length <= 30} className="group">
          <summary className="cursor-pointer text-sm font-medium">Episode list</summary>
          <div className="mt-2 overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Episode</TableHead>
                  {named && <TableHead>Name (TMDb)</TableHead>}
                  <TableHead>On the NAS</TableHead>
                  <TableHead>From this disc</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.episode} data-status={l.status} className={cn(l.status === 'both' && 'bg-danger-soft/60')}>
                    <TableCell className="font-mono text-xs tabular-nums">E{pad(l.episode)}</TableCell>
                    {named && <TableCell className="text-sm">{l.name ?? <span className="text-muted-foreground">—</span>}</TableCell>}
                    <TableCell className={cn('font-mono text-xs break-all', !l.nas.length && 'text-muted-foreground')}>{files(l.nas)}</TableCell>
                    <TableCell className={cn('font-mono text-xs break-all', !l.incoming.length && 'text-muted-foreground')}>
                      {l.incoming.length ? l.incoming.map((i) => <div key={i.rel}>{i.rel.split('/').pop()}</div>) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      )}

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
    </Section>
  )
}

function chipTitle(l: EpisodeLine) {
  const head = `E${pad(l.episode)}${l.name ? ` · ${l.name}` : ''}: ${STATUS[l.status].label}`
  const nas = l.nas.length ? `\nOn the NAS: ${l.nas.join(', ')}` : ''
  const disc = l.incoming.length ? `\nFrom this disc: ${l.incoming.map((i) => i.file).join(', ')}` : ''
  return head + nas + disc
}
