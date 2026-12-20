// Small synthetic soundtracks for the commentary tests: mono, 8 kHz, deterministic.
import { RATE } from '../src/lib/commentary'

/** Deterministic pseudo-random numbers in [0, 1). */
function random(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** Music and effects: a few held chords that change every couple of seconds, and noise bursts. */
export function film(seconds: number, seed: number): Float32Array {
  const rnd = random(seed)
  const n = seconds * RATE
  const out = new Float32Array(n)
  for (let start = 0; start < n; start += 2 * RATE) {
    const notes = Array.from({ length: 3 }, () => 110 * 2 ** (Math.floor(rnd() * 36) / 12))
    const end = Math.min(n, start + 2 * RATE)
    for (let i = start; i < end; i++) {
      const t = i / RATE
      let v = 0
      for (const f of notes) v += 0.08 * Math.sin(2 * Math.PI * f * t) + 0.03 * Math.sin(4 * Math.PI * f * t)
      out[i] = v
    }
  }
  // Effects: short bursts of noise
  for (let b = 0; b < seconds; b++) {
    const at = Math.floor((b + rnd()) * RATE)
    const len = Math.floor(0.15 * RATE)
    for (let i = at; i < Math.min(n, at + len); i++) out[i] += 0.15 * (rnd() * 2 - 1) * (1 - (i - at) / len)
  }
  return out
}

/**
 * Someone talking: voiced syllables (a pitch with harmonics, shaped by vowel-like resonances) at about four
 * a second, in phrases with pauses. `busy` is the share of the time spent talking.
 */
export function voice(seconds: number, seed: number, { pitch = 140, busy = 0.6 } = {}): Float32Array {
  const rnd = random(seed)
  const n = seconds * RATE
  const out = new Float32Array(n)
  let i = 0
  while (i < n) {
    const phrase = Math.floor((0.8 + rnd() * 1.6) * RATE)
    const talking = rnd() < busy
    if (talking) {
      let j = i
      while (j < Math.min(n, i + phrase)) {
        const syl = Math.floor((0.15 + rnd() * 0.15) * RATE)
        const f0 = pitch * (0.85 + rnd() * 0.3)
        const formant = 500 + rnd() * 1500
        for (let k = 0; k < syl && j + k < n; k++) {
          const t = (j + k) / RATE
          const env = Math.sin((Math.PI * k) / syl)
          let v = 0
          for (let h = 1; h * f0 < 3800; h++) v += Math.sin(2 * Math.PI * h * f0 * t) / (1 + ((h * f0 - formant) / 400) ** 2)
          out[j + k] = 0.12 * env * v
        }
        j += syl
      }
    }
    i += phrase
  }
  return out
}
