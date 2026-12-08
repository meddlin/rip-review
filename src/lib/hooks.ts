import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { bytesPerSecond } from './media'

export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Run an async function whenever `key` changes; keeps the latest result. */
export function useAsync<T>(fn: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true })
  useEffect(() => {
    let live = true
    setState((s) => ({ ...s, loading: true }))
    fn().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e) => live && setState({ data: null, error: String(e?.message ?? e), loading: false }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state
}

export const errorText = (e: unknown) => String((e as any)?.message ?? e)

/** Run a server call, then reload the page's data. Keeps the error to show, and whether a call is running. */
export function useAction() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await f()
      await router.invalidate()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { act, error, busy, setError }
}

/** Milliseconds since `since`, updated every second (for countdowns between polls). */
export function useElapsed(since: number) {
  const [now, setNow] = useState(since)
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [since])
  return Math.max(0, now - since)
}

/** Growth in bytes/s of each keyed size since the previous call (null for a key seen for the first time). */
export function useGrowthRates(sizes: Record<string, number>, at: number) {
  const prev = useRef(new Map<string, { size: number; at: number }>())
  const rates = useMemo(() => {
    const out: Record<string, number | null> = {}
    for (const [k, size] of Object.entries(sizes)) out[k] = bytesPerSecond(prev.current.get(k), size, at)
    return out
  }, [sizes, at])
  useEffect(() => {
    prev.current = new Map(Object.entries(sizes).map(([k, size]) => [k, { size, at }]))
  }, [sizes, at])
  return rates
}
