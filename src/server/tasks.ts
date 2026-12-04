// Long-running work (copying to the NAS, beets imports) runs one task at a time.
export type Task = {
  id: number
  title: string
  status: 'queued' | 'running' | 'done' | 'failed'
  progress: number | null
  message: string
  transfer: Transfer | null // set while copying to the NAS
  locks: string[] // staging paths this task owns; hidden from review while it runs
  createdAt: number
  finishedAt: number | null
}

/** Bytes copied so far out of the total, and the current speed in bytes/s (null until rsync reports one). */
export type Transfer = { done: number; total: number; rate: number | null }

type Job = (update: (p: { progress?: number | null; message?: string; transfer?: Transfer | null }) => void) => Promise<string | void>

const tasks: Task[] = []
const queue: { task: Task; job: Job }[] = []
let running = false
let nextId = 1

export function addTask(title: string, locks: string[], job: Job): Task {
  const busy = lockedPaths()
  if (locks.some((l) => busy.has(l))) throw new Error('That rip is already being saved.')
  const task: Task = { id: nextId++, title, status: 'queued', progress: null, message: '', transfer: null, locks, createdAt: Date.now(), finishedAt: null }
  tasks.unshift(task)
  tasks.splice(50) // keep the last 50
  queue.push({ task, job })
  void pump()
  return task
}

async function pump() {
  if (running) return
  running = true
  while (queue.length) {
    const { task, job } = queue.shift()!
    task.status = 'running'
    try {
      const msg = await job((p) => {
        if (p.progress !== undefined) task.progress = p.progress
        if (p.message !== undefined) task.message = p.message
        if (p.transfer !== undefined) task.transfer = p.transfer
      })
      task.status = 'done'
      task.progress = 100
      if (msg) task.message = msg
    } catch (e: any) {
      task.status = 'failed'
      task.message = String(e?.message ?? e)
    }
    task.finishedAt = Date.now()
  }
  running = false
}

export const listTasks = () => tasks.map((t) => ({ ...t }))

export function lockedPaths() {
  return new Set(tasks.filter((t) => t.status === 'queued' || t.status === 'running').flatMap((t) => t.locks))
}
