import { describe, expect, it } from 'vitest'
import { hlsArgs, hlsPlaylist, isPlayerId, segmentCount } from '../../src/server/hls'

describe('segmentCount', () => {
  it('cuts the title into 6 second segments', () => {
    expect(segmentCount(20)).toBe(4) // 6 + 6 + 6 + 2
    expect(segmentCount(18)).toBe(3)
    expect(segmentCount(6550.2)).toBe(1092)
  })
  it('joins a last sliver to the segment before', () => {
    expect(segmentCount(18.2)).toBe(3)
    expect(segmentCount(18.3)).toBe(4)
  })
  it('always has one', () => {
    expect(segmentCount(0)).toBe(1)
    expect(segmentCount(2)).toBe(1)
  })
})

describe('hlsPlaylist', () => {
  it('lists the whole title as a finished (VOD) playlist', () => {
    expect(hlsPlaylist(20, (n) => `?seg=${n}`)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXTINF:6.000,', '?seg=0',
        '#EXTINF:6.000,', '?seg=1',
        '#EXTINF:6.000,', '?seg=2',
        '#EXTINF:2.000,', '?seg=3',
        '#EXT-X-ENDLIST',
        '',
      ].join('\n'),
    )
  })
  it('gives a sliver at the end to the last segment', () => {
    expect(hlsPlaylist(18.2, (n) => `${n}.ts`)).toMatch(/#EXTINF:6\.200,\n2\.ts\n#EXT-X-ENDLIST/)
  })
})

describe('hlsArgs', () => {
  const arg = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

  it('starts at the first segment wanted, keeping the whole title’s timestamps', () => {
    const args = hlsArgs('/rips/Top Gun.mkv', { first: 10, audio: 1, hdr: false, dir: '/tmp/p/1' })
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 4)).toEqual(['-ss', '60', '-i', '/rips/Top Gun.mkv'])
    expect(arg(args, '-output_ts_offset')).toBe('60')
    expect(arg(args, '-start_number')).toBe('10')
    expect(args).toContain('0:a:1?')
  })
  it('puts a keyframe at the start of every segment and writes whole files only', () => {
    const args = hlsArgs('/x.mkv', { first: 0, audio: 0, hdr: false, dir: '/tmp/p/1' })
    expect(arg(args, '-force_key_frames')).toBe('expr:gte(t,n_forced*6)')
    expect(arg(args, '-hls_time')).toBe('6')
    expect(arg(args, '-hls_flags')).toBe('temp_file')
    expect(arg(args, '-hls_segment_filename')).toBe('/tmp/p/1/%d.ts')
    expect(arg(args, '-c:v')).toBe('libx264')
    expect(arg(args, '-c:a')).toBe('aac')
  })
  it('tone maps HDR like the MP4 stream', () => {
    expect(arg(hlsArgs('/x.mkv', { first: 0, audio: 0, hdr: true, dir: '/d' }), '-vf')).toMatch(/tonemap=hable/)
    expect(arg(hlsArgs('/x.mkv', { first: 0, audio: 0, hdr: false, dir: '/d' }), '-vf')).toBe('bwdif=deint=interlaced,scale=-2:540,format=yuv420p')
  })
})

describe('isPlayerId', () => {
  it('takes what the page makes up and nothing that could leave the folder', () => {
    expect(isPlayerId('3f9a0c1b2d4e5f6a7b8c9d0e')).toBe(true)
    expect(isPlayerId('../../etc')).toBe(false)
    expect(isPlayerId('short')).toBe(false)
    expect(isPlayerId('')).toBe(false)
  })
})
