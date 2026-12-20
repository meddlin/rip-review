import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ffmpeg is replaced
const proc = vi.hoisted(() => ({ runBuffer: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import { config } from '../../src/server/config'
import { askModel, clipArgs, modelPrompt, parseOpinion } from '../../src/server/ollama'

describe('clipArgs', () => {
  it('decodes 30 s of one track as a 16 kHz mono WAV', () => {
    expect(clipArgs('/rips/t00.mkv', 4, 123.45)).toEqual([
      '-v', 'error', '-nostdin', '-ss', '123.5', '-t', '30', '-i', '/rips/t00.mkv', '-map', '0:a:4', '-ac', '1', '-ar', '16000', '-f', 'wav', 'pipe:1',
    ])
  })
})

describe('parseOpinion', () => {
  it('reads the JSON asked for, fenced or not', () => {
    expect(parseOpinion('{"commentary": true, "language": "English", "confidence": 0.9, "evidence": "creators talking"}')).toEqual({ commentary: true, language: 'English', evidence: 'creators talking' })
    expect(parseOpinion('```json\n{"commentary": false}\n```')).toEqual({ commentary: false, language: '', evidence: '' })
  })
  it('keeps the evidence short, even when it comes as a list', () => {
    expect(parseOpinion(JSON.stringify({ commentary: true, evidence: ['so we', 'wrote this'] }))?.evidence).toBe('so we wrote this')
    expect(parseOpinion(JSON.stringify({ commentary: true, evidence: 'x'.repeat(1000) }))?.evidence).toHaveLength(300)
  })
  it('refuses anything else', () => {
    expect(parseOpinion('It is a commentary.')).toBeNull()
    expect(parseOpinion('{"commentary": "yes"}')).toBeNull()
  })
})

describe('askModel', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    config.ollamaUrl = 'http://ollama.test:11434'
    proc.runBuffer.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    config.ollamaUrl = ''
  })

  it('plays it every clip in one request and reads its answer', async () => {
    proc.runBuffer.mockImplementation(async (_cmd: string, args: string[]) => ({ code: 0, stdout: Buffer.from(`wav at ${args[4]}`), stderr: '' }))
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: { content: '{"commentary": true, "language": "English", "evidence": "two people discussing the scene"}' } })))
    const opinion = await askModel('/rips/t00.mkv', 4, [100, 400])
    expect(opinion).toEqual({ commentary: true, language: 'English', evidence: 'two people discussing the scene' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('http://ollama.test:11434/api/chat')
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ model: 'gemma4:e2b', stream: false, format: 'json', options: { temperature: 0, num_ctx: 8192 } })
    expect(body.messages).toEqual([{ role: 'user', content: modelPrompt(2), images: [Buffer.from('wav at 100.0').toString('base64'), Buffer.from('wav at 400.0').toString('base64')] }])
  })

  it('says what went wrong', async () => {
    proc.runBuffer.mockResolvedValue({ code: 0, stdout: Buffer.from('wav'), stderr: '' })
    fetchMock.mockResolvedValue(new Response('model "gemma4:e2b" not found', { status: 404 }))
    await expect(askModel('/rips/t00.mkv', 0, [0])).rejects.toThrow('gemma4:e2b on http://ollama.test:11434 answered 404: model "gemma4:e2b" not found')
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: { content: 'Yes.' } })))
    await expect(askModel('/rips/t00.mkv', 0, [0])).rejects.toThrow("gemma4:e2b didn't answer in the form asked for.")
    fetchMock.mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: { code: 'EHOSTUNREACH' } }))
    await expect(askModel('/rips/t00.mkv', 0, [0])).rejects.toThrow("couldn't reach http://ollama.test:11434 (EHOSTUNREACH)")
    proc.runBuffer.mockResolvedValue({ code: 1, stdout: Buffer.alloc(0), stderr: 'Stream map 0:a:9 matches no streams.' })
    await expect(askModel('/rips/t00.mkv', 9, [0])).rejects.toThrow("ffmpeg couldn't decode the audio: Stream map 0:a:9 matches no streams.")
  })
})
