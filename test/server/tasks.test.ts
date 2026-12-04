import { beforeEach, describe, expect, it, vi } from 'vitest'

// The queue lives in module state, so every test gets a fresh copy.
let tasks: typeof import('../../src/server/tasks')
beforeEach(async () => {
  vi.resetModules()
  tasks = await import('../../src/server/tasks')
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

const statuses = () => tasks.listTasks().map((t) => [t.title, t.status])

describe('task queue', () => {
  it('runs a job, passing on its progress and final message', async () => {
    const gate = deferred()
    const task = tasks.addTask('Save Heat', ['/staging/heat'], async (update) => {
      update({ progress: 40, message: 'Copying Heat (1995).mkv' })
      await gate.promise
      return 'Saved 2 file(s).'
    })
    expect(task).toMatchObject({ id: 1, title: 'Save Heat', status: 'running', progress: 40, message: 'Copying Heat (1995).mkv', finishedAt: null })
    gate.resolve()
    await vi.waitFor(() => expect(tasks.listTasks()[0].status).toBe('done'))
    expect(tasks.listTasks()[0]).toMatchObject({ progress: 100, message: 'Saved 2 file(s).', finishedAt: expect.any(Number) })
  })

  it('keeps the last progress message when the job returns nothing', async () => {
    tasks.addTask('Rebuild', [], async (update) => update({ message: 'Converting' }))
    await vi.waitFor(() => expect(tasks.listTasks()[0]).toMatchObject({ status: 'done', message: 'Converting' }))
  })

  it('records a failure and carries on with the next job', async () => {
    tasks.addTask('First', [], async () => {
      throw new Error('rsync failed (23)')
    })
    tasks.addTask('Second', [], async () => 'ok')
    await vi.waitFor(() => expect(statuses()).toEqual([['Second', 'done'], ['First', 'failed']]))
    expect(tasks.listTasks()[1].message).toBe('rsync failed (23)')
  })

  it('runs one job at a time, oldest first', async () => {
    const gate = deferred()
    const order: string[] = []
    tasks.addTask('A', [], async () => {
      order.push('A start')
      await gate.promise
      order.push('A end')
    })
    tasks.addTask('B', [], async () => {
      order.push('B start')
    })
    expect(statuses()).toEqual([['B', 'queued'], ['A', 'running']])
    gate.resolve()
    await vi.waitFor(() => expect(statuses()).toEqual([['B', 'done'], ['A', 'done']]))
    expect(order).toEqual(['A start', 'A end', 'B start'])
  })

  it('locks a rip while its task is queued or running', async () => {
    const gate = deferred()
    tasks.addTask('Save Heat', ['/staging/heat'], () => gate.promise)
    expect(tasks.lockedPaths()).toEqual(new Set(['/staging/heat']))
    expect(() => tasks.addTask('Save Heat again', ['/staging/heat'], async () => {})).toThrow('That rip is already being saved.')
    gate.resolve()
    await vi.waitFor(() => expect(tasks.lockedPaths().size).toBe(0))
    expect(() => tasks.addTask('Save Heat again', ['/staging/heat'], async () => {})).not.toThrow()
  })

  it('hands out copies, so callers cannot change a task', async () => {
    tasks.addTask('A', [], async () => {})
    await vi.waitFor(() => expect(tasks.listTasks()[0].status).toBe('done'))
    tasks.listTasks()[0].status = 'failed'
    expect(tasks.listTasks()[0].status).toBe('done')
  })

  it('keeps only the 50 most recent tasks', async () => {
    for (let i = 1; i <= 55; i++) tasks.addTask(`Task ${i}`, [], async () => {})
    await vi.waitFor(() => expect(tasks.listTasks().every((t) => t.status === 'done')).toBe(true))
    const list = tasks.listTasks()
    expect(list).toHaveLength(50)
    expect([list[0].id, list[49].id]).toEqual([55, 6])
  })
})
