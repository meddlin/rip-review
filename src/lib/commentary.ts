// Is an audio track a commentary? Pure scoring, no I/O (the samples come from src/server/commentary.ts).
//
// A disc commentary is the film's own mix turned down with people talking on top. So, compared with the main
// track of the same title, a commentary contains everything the main track has, at a lower level, plus extra
// sound. A dub shares the music and effects but has the original dialogue taken out and other dialogue put in:
// some of what the main track has is missing. Another encode of the same mix (DTS core next to DTS-HD MA) has
// the same content at the same level, and an unrelated track shares nothing.
//
// Both tracks are compared as magnitude spectrograms, bin by bin (time × frequency). In each second the most
// common level difference between them is the gain of the shared sound (0 dB for another encode or a dub,
// about −6 to −15 dB for a commentary). Then, per sample point (and the median over them):
//   missing: share of the main track's sound that the candidate doesn't have (well below main × gain)
//   extra:   share of the candidate's sound that the main track doesn't have (well above main × gain)
//   shared:  share of the main track's loud bins where the candidate matches main × gain (±3 dB)

/** Sample rate the samples are decoded at: speech and most of the mix's energy sit below 4 kHz. */
export const RATE = 8000
const N = 256 // FFT size: 32 ms at 8 kHz
const HOP = 128 // 16 ms
const BINS = N / 2 + 1
const LO = 2 // ignore DC and rumble below ~60 Hz
const HI = 120 // ~3.75 kHz, below the resampler's roll-off
const WINDOW = 64 // frames per gain estimate: ~1 s
const MARGIN_DB = 10 // how far from main × gain a bin must be to count as missing or extra
const MATCH_DB = 3
const LOUD_DB = 35 // a main-track bin within this many dB of the segment's loud end is worth checking
const MASK_DB = 25 // …and only if main × gain would be within this many dB of the candidate frame's loudest bin

export type Comparison = {
  /** Level of the shared sound in the candidate relative to the main track, dB (median over 1 s windows). */
  gainDb: number
  /** 0–1: share of the main track's loud bins the candidate matches at that gain. */
  shared: number
  /** 0–1: share of the main track's energy missing from the candidate (dialogue replaced: a dub). */
  missing: number
  /** 0–1: share of the candidate's energy that isn't in the main track (talking on top: a commentary). */
  extra: number
  /** Time offset of the candidate against the main track that fitted best, seconds. */
  lagSec: number
  /** 0–1: share of the samples that on their own look like a commentary (see looksLikeCommentary). */
  votes: number
  /** Each sample point's figures (the ones above are their medians). */
  segments: SegmentComparison[]
}

export type Verdict = 'same' | 'commentary' | 'dub' | 'unrelated' | 'unsure'

// ---- spectrogram ----

const hann = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
const cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / N))
const sin = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / N))
const rev = Uint16Array.from({ length: N }, (_, i) => {
  let r = 0
  for (let b = 1, x = i; b < N; b <<= 1, x >>= 1) r = (r << 1) | (x & 1)
  return r
})

/** Radix-2 FFT of N real samples (in place on re/im). */
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < N; i++) {
    const j = rev[i]
    if (j > i) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    const step = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]
        const wi = sin[k * step]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

/** Magnitude spectrogram: one Float32Array of BINS magnitudes per 16 ms frame. */
export function spectrogram(x: Float32Array): Float32Array[] {
  const frames: Float32Array[] = []
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let start = 0; start + N <= x.length; start += HOP) {
    for (let i = 0; i < N; i++) {
      re[i] = x[start + i] * hann[i]
      im[i] = 0
    }
    fft(re, im)
    const mag = new Float32Array(BINS)
    for (let k = 0; k < BINS; k++) mag[k] = Math.hypot(re[k], im[k])
    frames.push(mag)
  }
  return frames
}

// ---- alignment ----

/** The frame offset of `cand` against `ref` (within ±maxLag) whose log spectra correlate best. */
export function bestLag(ref: Float32Array[], cand: Float32Array[], maxLag: number): number {
  if (maxLag <= 0) return 0
  const log = (f: Float32Array[]) => f.map((m) => Float32Array.from(m.subarray(LO, HI), (v) => Math.log(v + 1e-4)))
  const r = log(ref)
  const c = log(cand)
  let best = 0
  let bestCorr = -Infinity
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0
    for (let t = 0; t < r.length; t += 2) {
      const u = t + lag
      if (u < 0 || u >= c.length) continue
      const a = r[t]
      const b = c[u]
      for (let k = 0; k < a.length; k += 2) {
        sx += a[k]; sy += b[k]; sxx += a[k] * a[k]; syy += b[k] * b[k]; sxy += a[k] * b[k]; n++
      }
    }
    if (n < 1000) continue
    const corr = (sxy - (sx * sy) / n) / Math.sqrt((sxx - (sx * sx) / n) * (syy - (sy * sy) / n) || 1)
    if (corr > bestCorr) {
      bestCorr = corr
      best = lag
    }
  }
  return best
}

// ---- comparison ----

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** The most common value of `ds` (dB), from a smoothed 0.5 dB histogram between −60 and +30. */
function modeDb(ds: number[]): number {
  const lo = -60, width = 0.5, n = 180
  const h = new Float64Array(n)
  for (const d of ds) {
    const i = Math.floor((d - lo) / width)
    if (i >= 0 && i < n) h[i]++
  }
  let best = 0, bestV = -1
  for (let i = 0; i < n; i++) {
    let v = 0
    for (let j = i - 3; j <= i + 3; j++) if (j >= 0 && j < n) v += h[j]
    if (v > bestV) {
      bestV = v
      best = i
    }
  }
  // Refine to the mean of the values near the peak (a flat-topped peak would otherwise lean left)
  const peak = lo + (best + 0.5) * width
  let sum = 0, count = 0
  for (const d of ds) if (Math.abs(d - peak) <= 2) {
    sum += d
    count++
  }
  return count ? sum / count : peak
}

type Totals = { shared: number; checked: number; missingE: number; refE: number; extraE: number; candE: number; gains: number[] }

function compareSegment(ref: Float32Array[], cand: Float32Array[], lag: number, tot: Totals) {
  // "Loud" is relative to the loud end of the main track in this segment (its 99th-percentile bin)
  const all: number[] = []
  for (let t = 0; t < ref.length; t += 4) for (let k = LO; k < HI; k += 3) all.push(ref[t][k])
  all.sort((a, b) => a - b)
  const loud = (all[Math.floor(all.length * 0.99)] ?? 0) * 10 ** (-LOUD_DB / 20)
  if (!(loud > 0)) return

  for (let w = 0; w + WINDOW <= ref.length; w += WINDOW) {
    // This window's gain: the most common candidate/main level difference over the main track's loud bins
    const ds: number[] = []
    for (let t = w; t < w + WINDOW; t++) {
      const u = t + lag
      if (u < 0 || u >= cand.length) continue
      for (let k = LO; k < HI; k++) if (ref[t][k] >= loud) ds.push(20 * Math.log10((cand[u][k] + 1e-9) / ref[t][k]))
    }
    if (ds.length < 200) continue // a quiet second in the main track says nothing
    const g = modeDb(ds)
    tot.gains.push(g)
    const gain = 10 ** (g / 20)
    const up = 10 ** ((g + MARGIN_DB) / 20)
    const down = 10 ** ((g - MARGIN_DB) / 20)
    const near = 10 ** (MATCH_DB / 20)
    for (let t = w; t < w + WINDOW; t++) {
      const u = t + lag
      if (u < 0 || u >= cand.length) continue
      const r = ref[t]
      const c = cand[u]
      let cmax = 0
      for (let k = LO; k < HI; k++) cmax = Math.max(cmax, c[k])
      const audible = cmax * 10 ** (-MASK_DB / 20)
      for (let k = LO; k < HI; k++) {
        const rv = r[k]
        const cv = c[k]
        tot.candE += cv * cv
        if (cv > up * rv) tot.extraE += cv * cv
        if (rv < loud) continue
        const expected = gain * rv
        if (expected < audible) continue // the candidate's codec could have dropped it under louder sound
        tot.checked++
        tot.refE += rv * rv
        if (cv < down * rv) tot.missingE += rv * rv
        if (cv <= expected * near && cv >= expected / near) tot.shared++
      }
    }
  }
}

/** One sample point's comparison. */
export type SegmentComparison = { gainDb: number; shared: number; missing: number; extra: number; lag: number }

function segmentResult(t: Totals, lag: number): SegmentComparison | null {
  if (!t.gains.length || !t.checked) return null // the main track is near silent here
  return {
    gainDb: median(t.gains),
    shared: t.shared / t.checked,
    missing: t.refE ? t.missingE / t.refE : 0,
    extra: t.candE ? t.extraE / t.candE : 0,
    lag,
  }
}

/** A sample where the main track is turned well down under a lot of other sound. */
export const looksLikeCommentary = (s: { gainDb: number; extra: number }) => s.gainDb <= COMMENTARY_GAIN_DB && s.extra >= COMMENTARY_EXTRA
const COMMENTARY_GAIN_DB = -6
const COMMENTARY_EXTRA = 0.3

/**
 * Compare a candidate track with the title's main track. `ref` and `cand` are the same sample points of each
 * (mono, RATE Hz), in the same order. Tracks of one file are aligned; pass `maxLagSec` to also search for an
 * offset (comparing with a track in another file). Each sample point is scored on its own and the medians
 * are reported: a dub matches the main track exactly in a scene without dialogue, and a loud scene shouldn't
 * outweigh the rest.
 */
export function compareTracks(ref: Float32Array[], cand: Float32Array[], { maxLagSec = 0 } = {}): Comparison {
  const segments: SegmentComparison[] = []
  for (let i = 0; i < Math.min(ref.length, cand.length); i++) {
    const r = spectrogram(ref[i])
    const c = spectrogram(cand[i])
    const lag = bestLag(r, c, Math.round((maxLagSec * RATE) / HOP))
    const tot: Totals = { shared: 0, checked: 0, missingE: 0, refE: 0, extraE: 0, candE: 0, gains: [] }
    compareSegment(r, c, lag, tot)
    const seg = segmentResult(tot, (lag * HOP) / RATE)
    if (seg) segments.push(seg)
  }
  const med = (f: (s: SegmentComparison) => number) => median(segments.map(f))
  return {
    gainDb: segments.length ? med((s) => s.gainDb) : -Infinity,
    shared: med((s) => s.shared),
    missing: segments.length ? med((s) => s.missing) : 1,
    extra: med((s) => s.extra),
    lagSec: med((s) => s.lag),
    votes: segments.length ? segments.filter(looksLikeCommentary).length / segments.length : 0,
    segments,
  }
}

/**
 * What the candidate is, from a comparison with the main track:
 *   same        another encode of the main track (DTS core next to DTS-HD MA): same sound, same level
 *   commentary  most samples have the main track turned well down under other sound
 *   dub         the main track's level, with some of its sound replaced
 *   unrelated   hardly any of the main track's sound (another cut, or the wrong title)
 *   unsure      none of these clearly
 */
export function verdict(c: Comparison): Verdict {
  if (!c.segments.length || c.shared < 0.25) return 'unrelated'
  if (c.votes >= 0.5 && c.gainDb <= COMMENTARY_GAIN_DB) return 'commentary'
  if (Math.abs(c.gainDb) <= 1.5 && c.missing < 0.05 && c.extra < 0.05) return 'same'
  if (c.gainDb > -4 && c.votes === 0 && (c.missing >= 0.05 || c.extra >= 0.05)) return 'dub'
  return 'unsure'
}
