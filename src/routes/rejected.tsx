import { useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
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
  const act = async (f: () => Promise<unknown>) => {
    setError('')
    try {
      await f()
      await router.invalidate()
    } catch (e) {
      setError(errorText(e))
    }
  }
  const total = items.reduce((n, i) => n + i.size, 0)
  return (
    <>
      <h1>Rejected</h1>
      <p className="muted">
        Rejected rips and leftovers (such as "play all" titles) wait here. Restore one to review it again, or delete it for good. {items.length > 0 && `Total: ${formatSize(total)}.`}
      </p>
      {error && <div className="banner bad">{error}</div>}
      {!items.length && <p className="muted">Nothing here.</p>}
      <table>
        <tbody>
          {items.map((i) => (
            <tr key={i.name}>
              <td>
                <strong>{i.name}</strong>
                {i.origin && <div className="muted">from {i.origin}</div>}
              </td>
              <td className="num">{formatSize(i.size)}</td>
              <td className="num muted">{new Date(i.modified).toLocaleDateString()}</td>
              <td>
                <div className="row">
                  <button className="small" onClick={() => act(() => restoreRejected({ data: { name: i.name } }))}>
                    Restore
                  </button>
                  {confirming === i.name ? (
                    <>
                      <span className="error">Delete permanently? This can't be undone.</span>
                      <button className="small danger" onClick={() => act(() => deleteRejected({ data: { name: i.name } }))}>
                        Yes, delete
                      </button>
                      <button className="small" onClick={() => setConfirming(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="small danger" onClick={() => setConfirming(i.name)}>
                      Delete
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
