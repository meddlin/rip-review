import { beforeEach, describe, expect, it, vi } from 'vitest'

// ffprobe is replaced
const proc = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import { audioLabel, previewArgs, previewInfo } from '../../src/server/preview'

beforeEach(() => proc.run.mockReset())

describe('audioLabel', () => {
  it('names the language, title, codec and channels', () => {
    expect(audioLabel({ codec_name: 'truehd', channels: 8, tags: { language: 'eng' } })).toBe('English · TrueHD 7.1')
    expect(audioLabel({ codec_name: 'ac3', channels: 2, tags: { LANGUAGE: 'eng', TITLE: 'Commentary by Tony Scott' } })).toBe(
      'English · Commentary by Tony Scott · Dolby Digital stereo',
    )
    expect(audioLabel({ codec_name: 'dts', profile: 'DTS-HD MA', channels: 6, tags: { language: 'fre' } })).toBe('French · DTS-HD MA 5.1')
  })
  it('leaves out what it does not know', () => {
    expect(audioLabel({ codec_name: 'dts', profile: 'DTS', channels: 6, tags: { language: 'und' } })).toBe('DTS 5.1')
    expect(audioLabel({ codec_name: 'vorbis', channels: 3 })).toBe('VORBIS 3 ch')
    expect(audioLabel({})).toBe('Audio')
  })
})

describe('previewInfo', () => {
  const ffprobeSays = (j: unknown) => proc.run.mockResolvedValue({ code: 0, stdout: JSON.stringify(j), stderr: '' })

  it('reads the length, HDR and audio tracks', async () => {
    ffprobeSays({
      format: { duration: '6550.2' },
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'hevc', color_transfer: 'smpte2084' },
        { index: 1, codec_type: 'audio', codec_name: 'truehd', channels: 8, tags: { language: 'eng' } },
        { index: 2, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle' },
        { index: 3, codec_type: 'audio', codec_name: 'ac3', channels: 2, tags: { language: 'eng', title: 'Commentary' } },
      ],
    })
    expect(await previewInfo('/x.mkv')).toEqual({
      duration: 6550.2,
      hdr: true,
      audio: [
        { index: 0, label: 'English · TrueHD 7.1' },
        { index: 1, label: 'English · Commentary · Dolby Digital stereo' },
      ],
    })
  })
  it('treats HLG as HDR and plain video as SDR', async () => {
    ffprobeSays({ format: {}, streams: [{ codec_type: 'video', color_transfer: 'arib-std-b67' }] })
    expect((await previewInfo('/x.mkv')).hdr).toBe(true)
    ffprobeSays({ format: { duration: 'N/A' }, streams: [{ codec_type: 'video', color_transfer: 'bt709' }] })
    expect(await previewInfo('/x.mkv')).toEqual({ duration: null, hdr: false, audio: [] })
  })
  it('copes with ffprobe failing', async () => {
    proc.run.mockResolvedValue({ code: 1, stdout: '', stderr: 'Invalid data found' })
    expect(await previewInfo('/broken.mkv')).toEqual({ duration: null, hdr: false, audio: [] })
  })
})

describe('previewArgs', () => {
  const arg = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

  it('streams a small H.264/AAC MP4 from the start point with the chosen audio track', () => {
    const args = previewArgs('/rips/Top Gun.mkv', { start: 754.26, audio: 2, hdr: false })
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 4)).toEqual(['-ss', '754.3', '-i', '/rips/Top Gun.mkv'])
    expect(args).toContain('0:a:2?') // optional: a title with no audio still plays
    expect(arg(args, '-c:v')).toBe('libx264')
    expect(arg(args, '-c:a')).toBe('aac')
    expect(arg(args, '-movflags')).toBe('frag_keyframe+empty_moov+default_base_moof')
    expect(args.slice(-3)).toEqual(['-f', 'mp4', 'pipe:1'])
    expect(arg(args, '-vf')).toBe('bwdif=deint=interlaced,scale=-2:540,format=yuv420p')
  })
  it('tone maps HDR', () => {
    expect(arg(previewArgs('/x.mkv', { start: 0, audio: 0, hdr: true }), '-vf')).toMatch(/^bwdif=deint=interlaced,scale=-2:540,zscale=t=linear.*tonemap=hable.*,format=yuv420p$/)
  })
  it('never seeks before the start', () => {
    expect(arg(previewArgs('/x.mkv', { start: -5, audio: 0, hdr: false }), '-ss')).toBe('0.0')
  })
})
