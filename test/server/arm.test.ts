import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '../helpers'

const config = vi.hoisted(() => ({ armUrl: 'http://arm.local:8080/' }))
vi.mock('../../src/server/config', () => ({ config }))

import { armJobs } from '../../src/server/arm'

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('armJobs', () => {
  it('maps ARM\'s job list, preferring corrected titles and blanking "None"', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      success: true,
      results: {
        '0': {
          job_id: 7, title: 'heat', title_manual: 'Heat', year: '1995', year_manual: 'None', label: 'HEAT_DISC_1',
          disctype: 'bluray', video_type: 'movie', status: 'active', stage: 'transcoding', devpath: '/dev/sr1', path: '/home/arm/media/completed/movies/Heat (1995)', poster_url: 'None',
        },
      },
    }))
    expect(await armJobs()).toEqual({
      jobs: [{
        jobId: '7', title: 'Heat', year: '1995', label: 'HEAT_DISC_1', discType: 'bluray', videoType: 'movie',
        status: 'active', stage: 'transcoding', devpath: '/dev/sr1', path: '/home/arm/media/completed/movies/Heat (1995)', posterUrl: '',
      }],
      error: null,
    })
    expect(fetchMock).toHaveBeenCalledWith('http://arm.local:8080/json?mode=joblist', expect.anything())
  })

  it('handles an empty job list', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))
    expect(await armJobs()).toEqual({ jobs: [], error: null })
  })

  it('reports ARM being down instead of throwing', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'))
    expect(await armJobs()).toEqual({ jobs: [], error: 'ARM is not reachable at http://arm.local:8080/ (connect ECONNREFUSED)' })
    fetchMock.mockResolvedValue(jsonResponse({}, 500))
    expect((await armJobs()).error).toContain('(HTTP 500)')
  })
})
