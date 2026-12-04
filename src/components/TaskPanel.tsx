import { useEffect, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { getTasks } from '~/server/fns'

type Task = Awaited<ReturnType<typeof getTasks>>[number]

/** Bottom-right list of running and recently finished tasks (copies to the NAS, imports). */
export function TaskPanel() {
  const router = useRouter()
  const [tasks, setTasks] = useState<Task[]>([])
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const lastActive = useRef(0)

  useEffect(() => {
    let stop = false
    const tick = async () => {
      try {
        const t = await getTasks()
        if (stop) return
        setTasks(t)
        const active = t.filter((x) => x.status === 'running' || x.status === 'queued').length
        // A task just finished: refresh the page's data so saved rips disappear from lists
        if (active < lastActive.current) void router.invalidate()
        lastActive.current = active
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
    <div className="tasks">
      {visible.map((t) => (
        <div key={t.id} className={`task ${t.status}`}>
          <div className="row">
            <strong style={{ flex: 1 }}>{t.title}</strong>
            <span className={`badge ${t.status === 'done' ? 'ok' : t.status === 'failed' ? 'warn' : ''}`}>{t.status}</span>
            {(t.status === 'done' || t.status === 'failed') && (
              <button className="small" onClick={() => setDismissed(new Set([...dismissed, t.id]))}>
                ✕
              </button>
            )}
          </div>
          {t.message && <div className={t.status === 'failed' ? 'error' : 'muted'}>{t.message.slice(0, 600)}</div>}
          {(t.status === 'running' || t.status === 'queued') && (
            <div className="bar">
              <div style={{ width: `${t.progress ?? 3}%` }} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
