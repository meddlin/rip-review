/// <reference types="vite/client" />
import { useEffect, useState, type ReactNode } from 'react'
import { HeadContent, Link, Outlet, Scripts, createRootRoute, redirect, useRouter } from '@tanstack/react-router'
import { TaskPanel } from '~/components/TaskPanel'
import { getSessionState, signOut } from '~/server/fns'
import appCss from '~/styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'rip-review' },
      // Installable as a home screen app (public/manifest.webmanifest). iOS reads the apple-* tags.
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-title', content: 'Rip Review' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    ],
  }),
  beforeLoad: async ({ location }) => {
    const session = await getSessionState()
    if (!session.authed && location.pathname !== '/login') throw redirect({ to: '/login' })
    return { session }
  },
  component: RootLayout,
  shellComponent: RootDocument,
})

function RootLayout() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  if (!session.authed) return <Outlet />
  return (
    <>
      <nav className="nav">
        <span className="brand">rip-review</span>
        <Link to="/" activeOptions={{ exact: true }} activeProps={{ className: 'active' }}>Queue</Link>
        <Link to="/library" search={{ tab: 'movies', q: '' }} activeProps={{ className: 'active' }}>Library</Link>
        <Link to="/tracker" activeProps={{ className: 'active' }}>Tracker</Link>
        <Link to="/rejected" activeProps={{ className: 'active' }}>Rejected</Link>
        <span className="spacer" />
        <ExternalLink port={session.config.armPort} label="ARM" />
        {session.config.picardPort > 0 && <ExternalLink port={session.config.picardPort} label="Picard" />}
        {session.config.discViewerPort > 0 && <ExternalLink port={session.config.discViewerPort} label="Disc" />}
        {session.config.authEnabled && (
          <button
            className="small"
            onClick={async () => {
              await signOut()
              await router.invalidate()
            }}
          >
            Sign out
          </button>
        )}
      </nav>
      <main>
        <Outlet />
      </main>
      <TaskPanel />
    </>
  )
}

/** Link to another service on the same host (ARM, Picard, the disc viewer). */
export function ExternalLink({ port, label, path = '' }: { port: number; label: string; path?: string }) {
  // The host is only known in the browser, so fill the address in after the page loads
  const [href, setHref] = useState('#')
  useEffect(() => setHref(`${window.location.protocol}//${window.location.hostname}:${port}${path}`), [port, path])
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {label} ↗
    </a>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* Status bar colour of the home screen app, matching the nav bar. Here rather than in head(), which
            keeps only one meta tag per name. */}
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#1e2126" media="(prefers-color-scheme: dark)" />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
