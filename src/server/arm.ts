// ARM's job list (its /json?mode=joblist endpoint needs no login).
import { config } from './config'

export type ArmJob = {
  jobId: string
  title: string
  year: string
  label: string
  discType: string // dvd / bluray / music / data / unknown
  videoType: string // movie / series / unknown
  status: string
  stage: string
  devpath: string // the drive, e.g. /dev/sr1
  path: string // ARM's final folder for the rip, e.g. /home/arm/media/completed/movies/Heat (1995)
  posterUrl: string
}

let lastOk: ArmJob[] = []
let lastError: string | null = null

const clean = (v: unknown) => (v === undefined || v === null || v === 'None' ? '' : String(v))

export async function armJobs(): Promise<{ jobs: ArmJob[]; error: string | null }> {
  try {
    const res = await fetch(`${config.armUrl.replace(/\/$/, '')}/json?mode=joblist`, { signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = (await res.json()) as { results?: Record<string, Record<string, unknown>> }
    lastOk = Object.values(body.results ?? {}).map((j) => ({
      jobId: clean(j.job_id),
      title: clean(j.title_manual) || clean(j.title),
      year: clean(j.year_manual) || clean(j.year),
      label: clean(j.label),
      discType: clean(j.disctype),
      videoType: clean(j.video_type),
      status: clean(j.status),
      stage: clean(j.stage),
      devpath: clean(j.devpath),
      path: clean(j.path),
      posterUrl: clean(j.poster_url),
    }))
    lastError = null
    return { jobs: lastOk, error: null }
  } catch (e: any) {
    lastError = `ARM is not reachable at ${config.armUrl} (${e.message})`
    return { jobs: [], error: lastError }
  }
}
