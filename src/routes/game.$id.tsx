import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { ArrowUpRight, Ban, Gamepad2, HardDriveDownload, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { ErrorText, Field, Mono, Notice, PageHeader, Section, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { errorText, useAsync, useDebounced } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { regionOfSerial, redumpSearchUrl } from '~/lib/ps2'
import { checkGameRip, checkGameTarget, getGameRip, rejectRip, saveGame } from '~/server/fns'

export const Route = createFileRoute('/game/$id')({
  loader: ({ params }) => getGameRip({ data: { id: params.id } }),
  component: GameReview,
  errorComponent: ({ error }) => <Notice tone="bad">{(error as Error).message}</Notice>,
})

function GameReview() {
  const rip = Route.useLoaderData()
  const router = useRouter()
  const ps2 = rip.disc.platform === 'ps2'
  // A checked match names the game; before that, the only disc of the same length is a good guess
  const suggested = rip.match ?? (rip.sameSize.length === 1 ? rip.sameSize[0].name : '')
  // CD games are kept by redump as raw BIN/CUE images: only their length can be compared with an ISO
  const cdOnly = rip.sameSize.length > 0 && rip.sameSize.every((e) => e.media === 'cd')
  const alikeNames = rip.sameSize.map((e) => e.name)
  const [name, setName] = useState(suggested)
  const [edited, setEdited] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!edited && suggested) setName(suggested)
  }, [suggested, edited])

  const nameKey = useDebounced(name)
  const target = useAsync(() => checkGameTarget({ data: { id: rip.id, name: nameKey } }), `${rip.id}:${nameKey}`)

  const run = async (what: string, fn: () => Promise<unknown>, after?: () => Promise<void>) => {
    setError('')
    setBusy(what)
    try {
      await fn()
      await (after ? after() : router.invalidate())
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }

  const check = () => run('check', () => checkGameRip({ data: { id: rip.id } }))
  const save = () =>
    run(
      'save',
      async () => {
        await saveGame({ data: { id: rip.id, name } })
        toast.success(`Saving ${name.trim()}`, { description: 'Copying the image to the games library in the background.' })
      },
      () => router.navigate({ to: '/' }),
    )
  const reject = () => {
    if (!confirm('Move this rip to Rejected? Nothing is deleted yet.')) return
    void run(
      'reject',
      async () => {
        await rejectRip({ data: { kind: 'video', id: rip.id } })
        toast.success('Moved to Rejected')
      },
      () => router.navigate({ to: '/' }),
    )
  }

  const region = regionOfSerial(rip.disc.serial)
  const t = target.data
  const unverified = ps2 && !cdOnly && rip.sha1 && !rip.match && rip.list
  const blocked = !ps2
    ? "PS1 discs can't be saved yet"
    : rip.busy
      ? 'Busy checking or saving'
      : !name.trim()
        ? 'Enter a name for the game'
        : t?.exists
          ? 'A game with this name is already in the library'
          : (t?.problems.length ?? 0) > 0
            ? 'The games share is not ready'
            : ''

  return (
    <>
      <PageHeader
        title={rip.name}
        icon={Gamepad2}
        description={
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={ps2 ? 'secondary' : 'outline'} className={ps2 ? '' : 'border-warning/30 bg-warning-soft text-warning'}>
                {ps2 ? 'PlayStation 2' : 'PlayStation'}
              </Badge>
              <span>
                {rip.disc.serial ?? 'no serial'}
                {region && ` · ${region}`}
                {rip.disc.videoMode && ` · ${rip.disc.videoMode}`}
                {rip.disc.version && ` · version ${rip.disc.version}`} · {formatSize(rip.size)}
              </span>
            </div>
            <Mono className="text-xs">
              {rip.iso} · volume {rip.disc.volumeId || '—'} · disc label {rip.label || '—'} · boot {rip.disc.boot}
            </Mono>
          </div>
        }
      />

      <div className="flex flex-col gap-5">
        {!ps2 && (
          <Notice tone="warn" title="PlayStation (PS1) discs aren't supported yet">
            ARM copies CDs like this one sector by sector as data, which drops the XA audio and video sectors and any CD audio tracks, so this image won't play
            properly. PS1 discs need a raw BIN/CUE rip. Reject it.
          </Notice>
        )}

        {rip.history.length > 0 && (
          <Notice tone="warn" title="This disc was saved before">
            <ul>
              {rip.history.map((h) => (
                <li key={h.id}>
                  {h.title} on {h.saved_at.slice(0, 10)} ({h.nas_path})
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {ps2 && (
          <Section
            step={1}
            title="Check the copy against redump.org"
            description={
              <>
                redump.org lists the exact size and checksum of verified copies of every PlayStation 2 disc. A rip that matches is a perfect copy, and gets the
                disc's name.{!cdOnly && ' Checking reads the whole image, which takes a minute or two.'}
              </>
            }
            bodyClassName="flex flex-col gap-3"
          >
            {rip.listError && <Notice tone="bad">{rip.listError} You can still save the game under a name you type.</Notice>}
            {rip.match && (
              <Notice tone="ok" title="Perfect copy">
                Matches redump's <strong>{rip.match}</strong>.
              </Notice>
            )}
            {cdOnly && !rip.match && (
              <Notice tone="info" title={alikeNames.length === 1 ? `Same length as redump's ${alikeNames[0]}` : `Same length as ${alikeNames.length} discs in redump's list`}>
                {alikeNames.length > 1 && <p>{alikeNames.join('; ')}</p>}
                <p>
                  It came on CD. redump keeps CD games as raw BIN/CUE images, which hold more than the data ARM copies, so this ISO's checksum can't be compared
                  with redump's. The same number of sectors is a strong sign it's that disc, and ARM's copy only finishes if every sector read cleanly.
                </p>
              </Notice>
            )}
            {!cdOnly && rip.sha1 && !rip.match && rip.list && (
              <Notice tone="warn" title="No disc in redump's list has this checksum">
                {rip.sameSize.length
                  ? 'One has the same size, so this is probably that game with read errors: clean the disc and rip it again.'
                  : "None has this size either: the disc may be missing from redump's list, or the copy is incomplete."}
              </Notice>
            )}
            {!cdOnly && !rip.sha1 && rip.sameSize.length > 0 && (
              <p className="text-sm">
                Same size as redump's {alikeNames.length === 1 ? <strong>{alikeNames[0]}</strong> : `${alikeNames.length} discs: ${alikeNames.join('; ')}`}. Check
                to be sure it's a perfect copy.
              </p>
            )}
            {!rip.sha1 && rip.list && rip.sameSize.length === 0 && (
              <p className="text-sm text-muted-foreground">No disc in redump's list has this size. Check anyway, or look the serial up on redump.org.</p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {!cdOnly && (
                <Button variant={rip.sha1 ? 'outline' : 'default'} disabled={!!busy || rip.busy || !!rip.listError} onClick={check}>
                  {busy === 'check' || rip.busy ? <Spinner /> : <ShieldCheck />}
                  {rip.busy ? 'Checking…' : rip.sha1 ? 'Check again' : 'Check against redump'}
                </Button>
              )}
              {rip.disc.serial && (
                <a href={redumpSearchUrl(rip.disc.serial)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                  Look up {rip.disc.serial} on redump.org
                  <ArrowUpRight className="size-3.5" />
                </a>
              )}
              {rip.list && (
                <span className="text-xs text-muted-foreground">
                  List of {rip.list.count.toLocaleString()} discs from {rip.list.version.slice(0, 10)}
                </span>
              )}
            </div>
            {rip.sha1 && <Mono className="text-xs text-muted-foreground">SHA-1 {rip.sha1}</Mono>}
          </Section>
        )}

        <Section step={ps2 ? 2 : 1} title="Name it for the games library" bodyClassName="flex flex-col gap-3">
          <Field label="Name" hint="redump's naming, Title (Region), is what emulators, RetroArch and RomM recognise best.">
            <Input
              value={name}
              disabled={!ps2}
              placeholder="e.g. Shadow of the Colossus (USA)"
              onChange={(e) => {
                setName(e.target.value)
                setEdited(true)
              }}
            />
          </Field>
          {t?.rel && (
            <div className="text-sm">
              <span className="text-muted-foreground">Will be saved as </span>
              <Mono>
                {rip.gamesDir}/{t.rel}
              </Mono>
            </div>
          )}
          {t?.error && name.trim() && <ErrorText>{t.error}</ErrorText>}
          {t?.exists && <Notice tone="bad">A game with this name is already in the library.</Notice>}
          {t?.problems.map((p) => (
            <Notice key={p} tone="bad">
              {p}
            </Notice>
          ))}
          {unverified && <Notice tone="warn">This copy didn't match redump. You can save it anyway, but it may not play properly.</Notice>}
        </Section>
      </div>

      <div data-action-bar className="sticky bottom-4 z-20 mt-6 rounded-xl border bg-card/90 p-3 shadow-lg backdrop-blur-lg sm:p-4">
        {error && <ErrorText className="mb-3">{error}</ErrorText>}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!!busy || !!blocked || !t?.rel} onClick={save}>
            {busy === 'save' ? <Spinner /> : <HardDriveDownload />}
            {busy === 'save' ? 'Saving…' : 'Save game'}
          </Button>
          <span className="flex-1 text-sm text-muted-foreground">{blocked}</span>
          <Button variant="ghost" className="text-destructive hover:bg-danger-soft hover:text-destructive" disabled={!!busy || rip.busy} onClick={reject}>
            <Ban />
            Reject
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => router.navigate({ to: '/' })}>
            Skip for now
          </Button>
        </div>
      </div>
    </>
  )
}
