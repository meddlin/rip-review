import { useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { ArchiveRestore, Ban, FolderX, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState, Notice, PageHeader } from '~/components/app'
import { Button } from '~/components/ui/button'
import { errorText } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { deleteRejected, listRejected, restoreRejected } from '~/server/fns'

export const Route = createFileRoute('/rejected')({
  loader: () => listRejected(),
  component: Rejected,
})

function Rejected() {
  const items = Route.useLoaderData()
  const router = useRouter()
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const act = async (f: () => Promise<unknown>, done: string) => {
    setError('')
    try {
      await f()
      toast.success(done)
      await router.invalidate()
    } catch (e) {
      setError(errorText(e))
    }
  }
  const total = items.reduce((n, i) => n + i.size, 0)
  return (
    <>
      <PageHeader
        title="Rejected"
        icon={Ban}
        description="Rejected rips and leftovers (such as &quot;play all&quot; titles) wait here. Restore one to review it again, or delete it for good."
        actions={
          items.length > 0 && (
            <span className="rounded-full border bg-card px-3 py-1 text-sm text-muted-foreground tabular-nums">
              {items.length} item{items.length === 1 ? '' : 's'} · <span className="font-medium text-foreground">{formatSize(total)}</span>
            </span>
          )
        }
      />
      {error && (
        <Notice tone="bad" className="mb-4">
          {error}
        </Notice>
      )}
      {!items.length ? (
        <EmptyState icon={Sparkles} title="Nothing here">
          Rips you reject, and titles you mark as not wanted, wait here until you delete or restore them.
        </EmptyState>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs">
          {items.map((i) => (
            <li key={i.name} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 transition-colors hover:bg-muted/40 sm:px-5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <FolderX className="size-4.5" />
              </span>
              <div className="min-w-0 flex-1 basis-56">
                <div className="font-medium break-words">{i.name}</div>
                <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {formatSize(i.size)} · {new Date(i.modified).toLocaleDateString()}
                  {i.origin && ` · from ${i.origin}`}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {confirming === i.name ? (
                  <>
                    <span className="text-sm font-medium text-destructive">Delete permanently? This can't be undone.</span>
                    <Button size="sm" variant="destructive" onClick={() => act(() => deleteRejected({ data: { name: i.name } }), `Deleted ${i.name}`)}>
                      Yes, delete
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => act(() => restoreRejected({ data: { name: i.name } }), `Restored ${i.name}: it's back in the queue`)}>
                      <ArchiveRestore />
                      Restore
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive hover:bg-danger-soft hover:text-destructive" onClick={() => setConfirming(i.name)}>
                      <Trash2 />
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
