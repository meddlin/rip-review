import { useEffect, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { CircleCheck, CircleX, Clock, X } from 'lucide-react'
import { Spinner } from '~/components/app'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import { etaSeconds, formatLength, formatRate, formatSize } from '~/lib/media'
import { cn } from '~/lib/utils'
import { getTasks } from '~/server/fns'

type Task = Awaited<ReturnType<typeof getTasks>>[number]

const STATUS_ICON = {
  queued: <Clock className="size-4 text-muted-foreground" />,
  running: <Spinner className="text-primary" />,
  done: <CircleCheck className="size-4 animate-pop text-success" />,
  failed: <CircleX className="size-4 animate-pop text-destructive" />,
}

/** Bottom-right list of running and recently finished tasks (copies to the NAS, imports). */
export function TaskPanel() {
  const router = useRouter()
  const [tasks, setTasks] = useState<Task[]>([])
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const lastFinished = useRef<number | null>(null)

  useEffect(() => {
    let stop = false
    const tick = async () => {
      try {
        const t = await getTasks()
        if (stop) return
        setTasks(t)
        // A task finished since the last look (even one that started and ended between two looks,
        // like renaming files in the library): refresh the page's data so lists show the result
        const finished = Math.max(0, ...t.map((x) => x.finishedAt ?? 0))
        if (lastFinished.current !== null && finished > lastFinished.current) void router.invalidate()
        lastFinished.current = finished
      } catch {}
    }
    void tick()
    const timer = setInterval(tick, 2000)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [router])

  const now = Date.now()
  const visible = tasks.filter(
    (t) => !dismissed.has(t.id) && (t.status === 'running' || t.status === 'queued' || t.status === 'failed' || now - (t.finishedAt ?? 0) < 20_000),
  )
  if (!visible.length) return null
  return (
    // On review pages, sit above the sticky bar with the Save button (data-action-bar) rather than over it
    <div className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 transition-[bottom] [body:has([data-action-bar])_&]:bottom-36 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {visible.map((t) => (
        <div
          key={t.id}
          className={cn(
            'animate-in fade-in slide-in-from-bottom-2 rounded-xl border bg-popover p-3.5 text-sm text-popover-foreground shadow-lg',
            t.status === 'failed' && 'border-destructive/40',
            t.status === 'done' && 'border-success/40',
          )}
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5">{STATUS_ICON[t.status as keyof typeof STATUS_ICON] ?? STATUS_ICON.queued}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium leading-snug break-words">{t.title}</div>
              <div className="text-xs text-muted-foreground capitalize">{t.status}</div>
            </div>
            {(t.status === 'done' || t.status === 'failed') && (
              <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setDismissed(new Set([...dismissed, t.id]))}>
                <X />
              </Button>
            )}
          </div>
          {t.message && (
            <div className={cn('mt-2 text-xs break-words whitespace-pre-wrap', t.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{t.message.slice(0, 600)}</div>
          )}
          {(t.status === 'running' || t.status === 'queued') && <Progress value={t.progress ?? 3} className="mt-2.5 h-1.5 bg-primary/15" aria-label="Progress" />}
          {t.status === 'running' && t.transfer && <TransferLine {...t.transfer} />}
        </div>
      ))}
    </div>
  )
}

/** "4.2 GB of 31.0 GB · 112.4 MB/s · 4:05 left" for a copy to the NAS. */
function TransferLine({ done, total, rate }: NonNullable<Task['transfer']>) {
  const eta = etaSeconds(total - done, rate)
  return (
    <div className="mt-1.5 flex justify-between gap-3 text-xs text-muted-foreground tabular-nums">
      <span>
        {formatSize(done)} of {formatSize(total)}
      </span>
      <span>
        {rate ? formatRate(rate) : '…'}
        {eta !== null && ` · ${formatLength(eta)} left`}
      </span>
    </div>
  )
}
