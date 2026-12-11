import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { ArrowUpRight, Ban, Check, Disc3, Import, Link2, ListMusic, Music, RefreshCw, Search, Tags, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { ErrorText, Notice, PageHeader, Section, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { errorText } from '~/lib/hooks'
import { formatLength, trackFit } from '~/lib/media'
import { cn } from '~/lib/utils'
import { getAlbumRip, importAlbum, mbRelease, mbSearch, rejectRip } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/music/$id')({
  loader: ({ params }) => getAlbumRip({ data: { id: params.id } }),
  component: AlbumReview,
  errorComponent: ({ error }) => <Notice tone="bad">{(error as Error).message}</Notice>,
})

type Release = Awaited<ReturnType<typeof mbSearch>>[number]
type Detail = Awaited<ReturnType<typeof mbRelease>>

const cover = (id: string) => `https://coverartarchive.org/release/${id}/front-250`

/** Cover art from the Cover Art Archive, or a disc where there is none. */
function Cover({ id, className }: { id: string; className?: string }) {
  const [missing, setMissing] = useState(false)
  return (
    <div className={cn('relative shrink-0 overflow-hidden rounded-md bg-muted shadow-sm', className)}>
      <Disc3 className="absolute inset-0 m-auto size-1/2 text-muted-foreground/50" aria-hidden />
      {!missing && <img className="relative size-full object-cover" src={cover(id)} alt="" loading="lazy" onError={() => setMissing(true)} />}
    </div>
  )
}

function AlbumReview() {
  const rip = Route.useLoaderData()
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const folderParts = rip.rel.split('/')
  const [artist, setArtist] = useState(rip.artist || folderParts[0] || '')
  const [album, setAlbum] = useState(rip.album || folderParts[folderParts.length - 1] || '')
  const [results, setResults] = useState<Release[] | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [pasted, setPasted] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const ripLengths = rip.tracks.map((t) => t.length ?? 0)

  const search = async () => {
    setError('')
    setBusy('search')
    try {
      setResults(await mbSearch({ data: { artist, album, tracks: rip.tracks.length } }))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }
  const select = async (idOrUrl: string) => {
    setError('')
    setBusy('release')
    try {
      setDetail(await mbRelease({ data: { idOrUrl } }))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }

  // First visit: search automatically, and use the release Picard/abcde wrote into the tags if any
  useEffect(() => {
    if (rip.mbAlbumId) void select(rip.mbAlbumId)
    void search()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rip.id, rip.mbAlbumId])

  const doImport = async (mbid: string | null) => {
    setBusy('import')
    setError('')
    try {
      const title = detail && mbid ? `${detail.release.artist} - ${detail.release.title}` : `${artist} - ${album}`
      await importAlbum({ data: { id: rip.id, mbid, title, year: detail?.release.date.slice(0, 4) ?? rip.year } })
      toast.success(`Importing ${title}`, { description: 'Tagging, filing the FLACs and making the MP3 copy in the background.' })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
      setBusy('')
    }
  }

  const reject = async () => {
    if (!confirm('Move this album to Rejected? Nothing is deleted yet.')) return
    try {
      await rejectRip({ data: { kind: 'album', id: rip.id } })
      toast('Moved to Rejected', { description: rip.rel })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
    }
  }

  const rel = detail?.release
  const relTracks = rel?.tracks ?? []
  const fit = rel ? trackFit(ripLengths, relTracks.map((t) => t.length)) : null
  const inLibrary = (detail?.inLibrary.length ?? 0) > 0
  const ready = !!rel && !inLibrary && !!fit?.countMatches

  return (
    <>
      <PageHeader
        title={rip.rel}
        icon={Music}
        description={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{rip.tracks.length} tracks</Badge>
            <span>
              Tags from the rip: {rip.artist || '?'} – {rip.album || '?'} {rip.year && `(${rip.year})`}
            </span>
            {rip.mbAlbumId && (
              <Badge variant="outline" className="border-primary/30 text-accent-foreground">
                <Tags />
                has a MusicBrainz release ID in its tags
              </Badge>
            )}
          </div>
        }
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Section step={1} title="Find the release on MusicBrainz" bodyClassName="flex flex-col gap-3">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <Input placeholder="Artist" aria-label="Artist" value={artist} onChange={(e) => setArtist(e.target.value)} className="min-w-32 flex-1" />
            <Input placeholder="Album" aria-label="Album" value={album} onChange={(e) => setAlbum(e.target.value)} className="min-w-32 flex-1" />
            <Button type="submit" disabled={busy === 'search'}>
              {busy === 'search' ? <Spinner /> : <Search />}
              Search
            </Button>
          </form>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void select(pasted)
            }}
          >
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input placeholder="…or paste a musicbrainz.org release URL" aria-label="MusicBrainz release URL" value={pasted} onChange={(e) => setPasted(e.target.value)} className="pl-9" />
            </div>
            <Button type="submit" variant="outline" disabled={!pasted.trim()}>
              Use
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">Tip: compare the barcode and catalog number with the CD case to pick the exact edition.</p>
          <div className="-mx-1 flex max-h-[34rem] flex-col gap-2 overflow-y-auto p-1">
            {busy === 'search' && !results && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Searching…</p>}
            {results?.length === 0 && <p className="text-sm text-muted-foreground">No releases found. Try fewer words, or search on musicbrainz.org and paste the URL.</p>}
            {results?.map((r) => {
              const selected = rel?.id === r.id
              const countOk = r.trackCount === rip.tracks.length
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => select(r.id)}
                  className={cn(
                    'relative flex w-full items-start gap-3 rounded-lg border bg-card p-2.5 text-left transition-all hover:border-primary/40 hover:bg-accent/30 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                    selected && 'border-primary bg-accent/40 ring-1 ring-primary',
                  )}
                >
                  <Cover id={r.id} className="size-16" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <strong className="pr-6 leading-snug font-semibold">
                      {r.artist} – {r.title}
                    </strong>
                    <span className="text-xs text-muted-foreground">{[r.date, r.country, r.formats, r.label, r.catno].filter(Boolean).join(' · ')}</span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline" className={countOk ? 'border-success/30 bg-success-soft text-success' : 'border-warning/30 bg-warning-soft text-warning'}>
                        {r.trackCount} tracks
                      </Badge>
                      {r.barcode && <span className="font-mono">barcode {r.barcode}</span>}
                    </span>
                  </div>
                  {selected && (
                    <span className="absolute top-2.5 right-2.5 flex size-5 animate-pop items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-3.5" />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </Section>

        <Section step={2} title="Rip vs. selected release" bodyClassName="flex flex-col gap-4">
          {busy === 'release' && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Loading release…
            </p>
          )}
          {!rel && busy !== 'release' && (
            <div className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
              <ListMusic className="size-5" />
              Pick a release on the left.
            </div>
          )}
          {rel && (
            <>
              <div className="flex gap-4">
                <Cover id={rel.id} className="size-24 shadow-md" />
                <div className="flex min-w-0 flex-col gap-1">
                  <strong className="text-lg leading-snug font-semibold">
                    {rel.artist} – {rel.title}
                  </strong>
                  <span className="text-sm text-muted-foreground">{[rel.date, rel.country, rel.formats, rel.label, rel.catno, rel.barcode && `barcode ${rel.barcode}`].filter(Boolean).join(' · ')}</span>
                  <a href={`https://musicbrainz.org/release/${rel.id}`} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-primary hover:underline">
                    View on MusicBrainz
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                </div>
              </div>
              {inLibrary && <Notice tone="warn">This release is already in your music library ({detail!.inLibrary[0].path}).</Notice>}
              {fit && !fit.countMatches && (
                <Notice tone="warn">
                  The rip has {rip.tracks.length} tracks but this release has {relTracks.length}. Pick a release with the same number of tracks.
                </Notice>
              )}
              {fit?.avgDiff !== null && fit && fit.avgDiff > 5 && <Notice tone="warn">Track lengths differ by {Math.round(fit.avgDiff)}s on average: probably a different edition.</Notice>}
            </>
          )}
          <div className="-mx-5 overflow-x-auto border-t">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-2 pl-5 font-medium">#</th>
                  <th className="px-2 py-2 font-medium">Rip</th>
                  <th className="px-2 py-2 text-right font-medium">Length</th>
                  {rel && <th className="px-2 py-2 font-medium">Release</th>}
                  {rel && <th className="py-2 pr-5 pl-2 text-right font-medium">Length</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rip.tracks.map((t, i) => {
                  const r = relTracks[i]
                  const off = r && r.length !== null && t.length !== null && Math.abs(r.length - t.length) > 5
                  return (
                    <tr key={t.file} className={cn('transition-colors', off ? 'bg-warning-soft/70' : 'hover:bg-muted/40')}>
                      <td className="py-1.5 pr-2 pl-5 text-muted-foreground tabular-nums">{i + 1}</td>
                      <td className="px-2 py-1.5">{t.title}</td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap text-muted-foreground tabular-nums">{formatLength(t.length)}</td>
                      {rel && <td className="px-2 py-1.5">{r?.title ?? '—'}</td>}
                      {rel && (
                        <td className={cn('py-1.5 pr-5 pl-2 text-right whitespace-nowrap tabular-nums', off ? 'font-medium text-warning' : 'text-muted-foreground')}>
                          {off && <TriangleAlert className="mr-1 inline size-3.5 -translate-y-px" aria-label="Length differs" />}
                          {formatLength(r?.length)}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <div data-action-bar className="sticky bottom-4 z-20 mt-6 rounded-xl border bg-card/90 p-3 shadow-lg backdrop-blur-lg sm:p-4">
        {error && <ErrorText className="mb-3">{error}</ErrorText>}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!rel || !!busy || inLibrary} onClick={() => doImport(rel!.id)}>
            {busy === 'import' ? <Spinner /> : <Import />}
            {busy === 'import' ? 'Importing…' : 'Import with this release'}
          </Button>
          <Button variant="outline" disabled={!!busy} onClick={() => confirm('Import with the tags from the rip, without MusicBrainz?') && doImport(null)}>
            Use the rip's own tags
          </Button>
          {session.config.picardPort > 0 && (
            <>
              <Button asChild variant="ghost">
                <ExternalLink port={session.config.picardPort} label="Open in Picard" className="text-foreground hover:no-underline" />
              </Button>
              <Button variant="ghost" onClick={() => router.invalidate()} title="After saving in Picard, read the tags again">
                <RefreshCw />
                Re-read tags
              </Button>
            </>
          )}
          <span className="hidden flex-1 items-center gap-1.5 text-sm sm:flex">
            {ready && (
              <span className="ml-auto flex items-center gap-1.5 font-medium text-success">
                <Check className="size-4" /> Tracks match
              </span>
            )}
          </span>
          <Button variant="ghost" className="text-destructive hover:bg-danger-soft hover:text-destructive" disabled={!!busy} onClick={reject}>
            <Ban />
            Reject album
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => router.navigate({ to: '/' })}>
            Skip for now
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Importing tags the files, fetches cover art and a genre, files the FLACs in the music library and makes the MP3 copy for Navidrome.
          {session.config.picardPort > 0 && ' For a hard album, open it in Picard (folder: /storage), match and save there, then press Re-read tags.'}
        </p>
      </div>
    </>
  )
}
