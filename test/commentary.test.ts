import { describe, expect, it } from 'vitest'
import { compareTracks, looksLikeCommentary, RATE, spectrogram, verdict } from '../src/lib/commentary'
import { film, voice } from './synthetic-audio'

const SECONDS = 10
const POINTS = 3
/** The same three sample points of a track, each made by `make(point)`. */
const track = (make: (k: number) => Float32Array) => Array.from({ length: POINTS }, (_, k) => make(k))
const mix = (...parts: [number, Float32Array][]) => {
  const out = new Float32Array(parts[0][1].length)
  for (const [gain, x] of parts) for (let i = 0; i < out.length; i++) out[i] += gain * x[i]
  return out
}

// A scene: music and effects, with the actors' lines in English (and, for the dub, in Spanish)
const bed = (k: number) => film(SECONDS, 100 + k)
const english = (k: number) => voice(SECONDS, 200 + k, { pitch: 120 })
const spanish = (k: number) => voice(SECONDS, 300 + k, { pitch: 190 })
const commentators = (k: number) => voice(SECONDS, 400 + k, { pitch: 150, busy: 0.8 })

const main = track((k) => mix([1, bed(k)], [1, english(k)]))
const otherEncode = track((k) => mix([0.98, bed(k)], [0.98, english(k)], [0.0005, film(SECONDS, 900 + k)]))
const dub = track((k) => mix([1, bed(k)], [1, spanish(k)]))
const commentary = track((k) => mix([0.2, bed(k)], [0.2, english(k)], [0.6, commentators(k)]))
const unrelated = track((k) => mix([1, film(SECONDS, 500 + k)], [1, voice(SECONDS, 600 + k, { pitch: 130 })]))

describe('spectrogram', () => {
  it('finds a tone in its frequency bin', () => {
    const tone = Float32Array.from({ length: RATE }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / RATE))
    const frames = spectrogram(tone)
    expect(frames.length).toBe(Math.floor((RATE - 256) / 128) + 1)
    const peak = frames[10].indexOf(Math.max(...frames[10]))
    expect(peak).toBe(32) // 1000 Hz / (8000 Hz / 256)
  })
})

describe('compareTracks', () => {
  it('sees another encode of the main track as the same sound at the same level', () => {
    const c = compareTracks(main, otherEncode)
    expect(c.gainDb).toBeCloseTo(-0.2, 0)
    expect(c.shared).toBeGreaterThan(0.9)
    expect(c.missing).toBeLessThan(0.02)
    expect(c.extra).toBeLessThan(0.02)
    expect(verdict(c)).toBe('same')
  })

  it('sees a commentary: the whole main track turned down, with other speech on top', () => {
    const c = compareTracks(main, commentary)
    expect(c.gainDb).toBeCloseTo(-14, 0) // 0.2 × the main track
    expect(c.missing).toBeLessThan(0.1)
    expect(c.extra).toBeGreaterThan(0.3)
    expect(c.votes).toBe(1)
    expect(verdict(c)).toBe('commentary')
  })

  it('sees a dub: the main track’s level, with its dialogue replaced', () => {
    const c = compareTracks(main, dub)
    expect(Math.abs(c.gainDb)).toBeLessThan(1)
    expect(c.missing).toBeGreaterThan(0.05)
    expect(c.extra).toBeGreaterThan(0.05)
    expect(c.votes).toBe(0)
    expect(verdict(c)).toBe('dub')
  })

  it('sees a track with none of the main track’s sound as unrelated', () => {
    expect(verdict(compareTracks(main, unrelated))).toBe('unrelated')
  })

  it('finds a commentary in another file that starts half a second later', () => {
    const late = commentary.map((x) => {
      const shift = RATE / 2
      const out = new Float32Array(x.length)
      out.set(x.subarray(0, x.length - shift), shift)
      return out
    })
    const unaligned = compareTracks(main, late)
    const c = compareTracks(main, late, { maxLagSec: 1 })
    expect(unaligned.lagSec).toBe(0)
    expect(c.lagSec).toBeCloseTo(0.5, 1)
    expect(c.shared).toBeGreaterThan(unaligned.shared + 0.1)
    expect(verdict(c)).toBe('commentary')
  })

  it('ignores sample points where the main track is silent', () => {
    const silent = [new Float32Array(SECONDS * RATE), ...main.slice(1)]
    const c = compareTracks(silent, commentary)
    expect(c.segments).toHaveLength(POINTS - 1)
    expect(verdict(c)).toBe('commentary')
    expect(verdict(compareTracks([new Float32Array(RATE * 2)], [commentary[0]]))).toBe('unrelated')
  })
})

describe('verdict', () => {
  const base = { shared: 0.6, missing: 0.02, extra: 0.85, lagSec: 0, segments: [{ gainDb: -14, shared: 0.6, missing: 0.02, extra: 0.85, lag: 0 }] }

  it('wants most samples to look like a commentary, not just the median', () => {
    expect(verdict({ ...base, gainDb: -14, votes: 0.83 })).toBe('commentary')
    expect(verdict({ ...base, gainDb: -14, votes: 0.33 })).toBe('unsure')
  })

  it('is unsure about a quieter copy that is neither a commentary nor a dub', () => {
    expect(verdict({ ...base, gainDb: -5, extra: 0.1, missing: 0.1, votes: 0 })).toBe('unsure')
  })

  it('needs the main track turned well down and a lot of other sound for a commentary sample', () => {
    expect(looksLikeCommentary({ gainDb: -12, extra: 0.6 })).toBe(true)
    expect(looksLikeCommentary({ gainDb: -2, extra: 0.6 })).toBe(false) // a dub's dialogue scene
    expect(looksLikeCommentary({ gainDb: -12, extra: 0.05 })).toBe(false) // just quieter
  })
})
