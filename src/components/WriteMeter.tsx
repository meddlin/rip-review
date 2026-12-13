import { IndeterminateBar } from '~/components/app'
import { Progress } from '~/components/ui/progress'
import { formatLength, formatRate, formatSize, settleStatus } from '~/lib/media'
import type { Activity } from '~/server/staging'

type Props = {
  activity: Activity
  rate: number | null // bytes/s measured between the last two polls
  quietMs: number // time since anything in the folder changed, counted up between polls
  settleMs?: number // set for staging rips: they're offered for review once quiet this long
  showTotal?: boolean // the folder's size and file count (off where a table already shows the size)
}

const line = 'flex min-w-0 justify-between gap-3 text-xs'
const num = 'shrink-0 whitespace-nowrap tabular-nums'

/** What's being written into a folder on the ripper, and (for staging) when it will be ready for review. */
export function WriteMeter({ activity, rate, quietMs, settleMs, showTotal = true }: Props) {
  const { writing, remainingMs, fraction } = settleStatus(quietMs, settleMs ?? 0, rate)
  const { latest } = activity
  return (
    <div className="flex flex-col gap-1.5">
      {showTotal && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatSize(activity.size)} in {activity.fileCount} file{activity.fileCount === 1 ? '' : 's'}
        </span>
      )}
      {writing ? (
        <>
          <IndeterminateBar label="Writing" />
          <span className={line}>
            <span className="truncate">Writing {latest?.rel ?? '…'}</span>
            <span className={`${num} text-muted-foreground`}>
              {latest && formatSize(latest.size)}
              {rate ? ` · ${formatRate(rate)}` : ''}
            </span>
          </span>
        </>
      ) : settleMs ? (
        <>
          <Progress value={fraction * 100} aria-label="Time until ready for review" className="h-1.5 bg-primary/15" />
          <span className={line}>
            <span className="font-medium">{remainingMs > 0 ? `Ready for review in ${formatLength(remainingMs / 1000)}` : 'Ready for review any moment'}</span>
            <span className={`${num} text-muted-foreground`}>quiet {formatLength(quietMs / 1000)}</span>
          </span>
        </>
      ) : (
        <span className={`${line} text-muted-foreground`}>
          <span className="truncate">Last wrote {latest?.rel ?? '—'}</span>
          <span className={num}>no change for {formatLength(quietMs / 1000)}</span>
        </span>
      )}
    </div>
  )
}
