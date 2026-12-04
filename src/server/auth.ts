// One shared password (from the vault), remembered in a signed cookie for 30 days.
// With no APP_PASSWORD set, the app is open to anyone who can reach it on the LAN.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { getCookie, setCookie, deleteCookie } from '@tanstack/react-start/server'
import { config } from './config'

const COOKIE = 'rip-review-session'
const TTL = 30 * 24 * 3600

const secret = () => config.sessionSecret || createHash('sha256').update(`rip-review:${config.appPassword}`).digest('hex')
const sign = (value: string) => createHmac('sha256', secret()).update(value).digest('base64url')

function same(a: string, b: string) {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

export function isAuthed(): boolean {
  if (!config.appPassword) return true
  const raw = getCookie(COOKIE)
  if (!raw) return false
  const [expires, sig] = raw.split('.')
  if (!expires || !sig || !same(sig, sign(expires))) return false
  return Number(expires) > Date.now() / 1000
}

export function requireAuth() {
  if (!isAuthed()) throw new Error('Not signed in')
}

export function login(password: string): boolean {
  if (!config.appPassword) return true
  if (!same(password, config.appPassword)) return false
  const expires = String(Math.floor(Date.now() / 1000) + TTL)
  setCookie(COOKIE, `${expires}.${sign(expires)}`, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: TTL })
  return true
}

export function logout() {
  deleteCookie(COOKIE, { path: '/' })
}
