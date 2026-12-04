import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const config = vi.hoisted(() => ({ appPassword: '', sessionSecret: '' }))
vi.mock('../../src/server/config', () => ({ config }))
// An in-memory cookie jar in place of TanStack Start's request cookies
const jar = vi.hoisted(() => new Map<string, string>())
const cookies = vi.hoisted(() => ({
  getCookie: vi.fn((name: string) => jar.get(name)),
  setCookie: vi.fn((name: string, value: string) => void jar.set(name, value)),
  deleteCookie: vi.fn((name: string) => void jar.delete(name)),
}))
vi.mock('@tanstack/react-start/server', () => cookies)

import { isAuthed, login, logout, requireAuth } from '../../src/server/auth'

const COOKIE = 'rip-review-session'
const DAY = 24 * 3600_000

beforeEach(() => {
  config.appPassword = 'hunter2'
  config.sessionSecret = ''
  jar.clear()
  vi.clearAllMocks()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('without a password', () => {
  it('lets everyone in', () => {
    config.appPassword = ''
    expect(isAuthed()).toBe(true)
    expect(login('anything')).toBe(true)
    expect(() => requireAuth()).not.toThrow()
    expect(cookies.setCookie).not.toHaveBeenCalled()
  })
})

describe('with a password', () => {
  it('needs a session', () => {
    expect(isAuthed()).toBe(false)
    expect(() => requireAuth()).toThrow('Not signed in')
  })

  it('rejects a wrong password without setting a cookie', () => {
    expect(login('hunter3')).toBe(false)
    expect(login('')).toBe(false)
    expect(cookies.setCookie).not.toHaveBeenCalled()
  })

  it('signs in for 30 days with an HttpOnly cookie', () => {
    expect(login('hunter2')).toBe(true)
    expect(cookies.setCookie).toHaveBeenCalledWith(COOKIE, expect.stringMatching(/^\d+\.[\w-]+$/), {
      httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 24 * 3600,
    })
    expect(isAuthed()).toBe(true)
    expect(() => requireAuth()).not.toThrow()
  })

  it('rejects a forged or mangled cookie', () => {
    login('hunter2')
    const [, sig] = jar.get(COOKIE)!.split('.')
    for (const value of [`9999999999.${sig}`, 'garbage', `${Math.floor(Date.now() / 1000) + 3600}.`, '.abc']) {
      jar.set(COOKIE, value)
      expect(isAuthed(), value).toBe(false)
    }
  })

  it('expires the session after 30 days', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = new Date('2026-12-01T00:00:00Z').getTime()
    vi.setSystemTime(start)
    login('hunter2')
    vi.setSystemTime(start + 29 * DAY)
    expect(isAuthed()).toBe(true)
    vi.setSystemTime(start + 31 * DAY)
    expect(isAuthed()).toBe(false)
  })

  it('signs everyone out when the password changes (no SESSION_SECRET)', () => {
    login('hunter2')
    config.appPassword = 'correct horse'
    expect(isAuthed()).toBe(false)
  })

  it('signs out', () => {
    login('hunter2')
    logout()
    expect(cookies.deleteCookie).toHaveBeenCalledWith(COOKIE, { path: '/' })
    expect(isAuthed()).toBe(false)
  })
})
