import { formatLength, formatRate, formatSize, settleStatus } from '~/lib/media'
import type { Activity } from '~/server/staging'

type Props = {
  activity: Activity
  rate: number | null // bytes/s measured between the last two polls
  quietMs: number // time since anything in the folder changed, counted up between polls
  settleMs?: number // set for staging rips: they're offered for review once quiet this long
  showTotal?: boolean // the folder's size and file count (off where a table already shows the size)
}

/** What's being written into a folder on the ripper, and (for staging) when it will be ready for review. */
export function WriteMeter({ activity, rate, quietMs, settleMs, showTotal = true }: Props) {
  const { writing, remainingMs, fraction } = settleStatus(quietMs, settleMs ?? 0, rate)
  const { latest } = activity
  return (
    <div className="meter">
      {showTotal && (
        <span className="muted">
          {formatSize(activity.size)} in {activity.fileCount} file{activity.fileCount === 1 ? '' : 's'}
        </span>
      )}
      {writing ? (
        <>
          <div className="bar indeterminate" role="progressbar" aria-label="Writing">
            <div />
          </div>
          <span className="meter-line">
            <span className="file">Writing {latest?.rel ?? '…'}</span>
            <span className="num">
              {latest && formatSize(latest.size)}
              {rate ? ` · ${formatRate(rate)}` : ''}
            </span>
          </span>
        </>
      ) : settleMs ? (
        <>
          <div className="bar" role="progressbar" aria-label="Time until ready for review" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
            <div style={{ width: `${fraction * 100}%` }} />
          </div>
          <span className="meter-line">
            <span>{remainingMs > 0 ? `Ready for review in ${formatLength(remainingMs / 1000)}` : 'Ready for review any moment'}</span>
            <span className="num muted">quiet {formatLength(quietMs / 1000)}</span>
          </span>
        </>
      ) : (
        <span className="meter-line">
          <span className="file muted">Last wrote {latest?.rel ?? '—'}</span>
          <span className="num muted">no change for {formatLength(quietMs / 1000)}</span>
        </span>
      )}
    </div>
  )
}
