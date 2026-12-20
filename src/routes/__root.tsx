/// <reference types="vite/client" />
import { useEffect, useState, type ReactNode } from 'react'
import { HeadContent, Link, Outlet, Scripts, createRootRoute, redirect, useRouter } from '@tanstack/react-router'
import { ArrowUpRight, Ban, Inbox, Library, ListChecks, LogOut } from 'lucide-react'
import { TaskPanel } from '~/components/TaskPanel'
import { Button } from '~/components/ui/button'
import { Toaster } from '~/components/ui/sonner'
import { TooltipProvider } from '~/components/ui/tooltip'
import { cn } from '~/lib/utils'
import { getSessionState, signOut } from '~/server/fns'
import appCss from '~/styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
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

/** The page column, shared by the header and the page so they line up. Wide enough to use a desktop monitor. */
const container = 'mx-auto w-full max-w-[96rem] px-4 sm:px-6 lg:px-8'

const navLink =
  'inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[status=active]:bg-accent data-[status=active]:text-accent-foreground [&_svg]:size-4'

function RootLayout() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  if (!session.authed)
    return (
      <>
        <Outlet />
        <Toaster position="bottom-center" />
      </>
    )
  return (
    <TooltipProvider delayDuration={300}>
      <header className="sticky top-0 z-30 border-b bg-card/80 pt-[env(safe-area-inset-top)] backdrop-blur-lg supports-[backdrop-filter]:bg-card/70">
        <div className={cn(container, 'flex items-center gap-2 py-2.5 sm:gap-4')}>
          <Link to="/" className="flex shrink-0 items-center gap-2.5 rounded-lg pr-1 font-semibold tracking-tight">
            <img src="/icon.svg" alt="" className="size-8 rounded-lg shadow-sm" />
            <span className="hidden md:inline">rip-review</span>
          </Link>
          <nav className="-mx-1 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
            <Link to="/" activeOptions={{ exact: true }} className={navLink}>
              <Inbox aria-hidden />
              Queue
            </Link>
            <Link to="/library" search={{ tab: 'movies', q: '' }} className={navLink}>
              <Library aria-hidden />
              Library
            </Link>
            <Link to="/tracker" className={navLink}>
              <ListChecks aria-hidden />
              Tracker
            </Link>
            <Link to="/rejected" className={navLink}>
              <Ban aria-hidden />
              Rejected
            </Link>
            {/* The other services on this host, at the far end (on a phone, scroll the nav to reach them) */}
            <span className="ml-auto h-5 w-px shrink-0 bg-border sm:hidden" aria-hidden />
            <ExternalLink port={session.config.armPort} label="ARM" className={cn(navLink, 'sm:ml-auto')} />
            {session.config.picardPort > 0 && <ExternalLink port={session.config.picardPort} label="Picard" className={navLink} />}
            {session.config.discViewerPort > 0 && <ExternalLink port={session.config.discViewerPort} label="Disc" className={navLink} />}
          </nav>
          <div className="flex shrink-0 items-center gap-1">
            {session.config.authEnabled && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Sign out"
                title="Sign out"
                className="text-muted-foreground"
                onClick={async () => {
                  await signOut()
                  await router.invalidate()
                }}
              >
                <LogOut />
                <span className="hidden lg:inline" aria-hidden>
                  Sign out
                </span>
              </Button>
            )}
          </div>
        </div>
      </header>
      <main className={cn(container, 'pt-6 pb-28 sm:pt-8 lg:pt-10')}>
        <Outlet />
      </main>
      <TaskPanel />
      <Toaster position="bottom-center" richColors closeButton />
    </TooltipProvider>
  )
}

/** Link to another service on the same host (ARM, Picard, the disc viewer). */
export function ExternalLink({ port, label, path = '', className, icon = true }: { port: number; label: ReactNode; path?: string; className?: string; icon?: boolean }) {
  // The host is only known in the browser, so fill the address in after the page loads
  const [href, setHref] = useState('#')
  useEffect(() => setHref(`${window.location.protocol}//${window.location.hostname}:${port}${path}`), [port, path])
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn('inline-flex items-center gap-1 font-medium text-primary hover:underline', className)}>
      {label}
      {icon && <ArrowUpRight className="size-3.5 opacity-70" aria-hidden />}
    </a>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* Status bar colour of the home screen app, matching the header (--card in src/styles.css). Here rather
            than in head(), which keeps only one meta tag per name. */}
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#191c21" media="(prefers-color-scheme: dark)" />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
