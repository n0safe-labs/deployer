import { Suspense, type JSX } from 'react'

import MainNavigation from '@/components/navigation/MainNavigation'
import { SessionHydrationProvider } from '@/utils/providers/SessionHydrationProvider'

/**
 * App Route Group Layout — public pages with the top navigation.
 *
 * The only boundary is the nav's own skeleton. `children` renders directly: each
 * page carries its own `page({ fallback })` frame, so a full-page spinner here
 * would hide a shell that is already able to paint. (A `Loader` fallback used to
 * wrap `{children}`; it was the "Loading…" screen every route showed first.)
 */
export default function AppLayout({
    children,
}: {
    children: React.ReactNode
}): JSX.Element {
    return (
        <>
            <a
                href="#main-content"
                className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:absolute focus:top-3 focus:left-3"
            >
                Skip to main content
            </a>
            <Suspense fallback={<NavSkeleton />}>
                <SessionHydrationProvider>
                    <MainNavigation />
                </SessionHydrationProvider>
            </Suspense>
            <main
                id="main-content"
                tabIndex={-1}
                className="flex flex-1 flex-col overflow-y-auto"
            >
                {children}
            </main>
        </>
    )
}

/**
 * NavSkeleton — nav-bar-shaped loading state shown while the session
 * (and the session-dependent nav) streams in. Mirrors the real nav layout:
 * logo left, links center, auth control right.
 */
function NavSkeleton() {
    return (
        <nav className="bg-background/95 supports-backdrop-filter:bg-background/60 sticky top-0 z-50 flex w-full justify-center border-b backdrop-blur">
            <div className="container flex h-14 items-center justify-between">
                <div className="flex items-center space-x-4">
                    <div className="bg-primary/80 flex h-8 w-8 items-center justify-center rounded-md">
                        <div className="bg-primary-foreground/60 h-4 w-4 animate-pulse rounded-sm" />
                    </div>
                    <div className="bg-muted h-4 w-20 animate-pulse rounded" />
                </div>
                <div className="flex items-center space-x-4">
                    <div className="bg-muted h-8 w-16 animate-pulse rounded-md" />
                    <div className="bg-muted h-8 w-20 animate-pulse rounded-md" />
                </div>
                <div className="bg-muted h-8 w-8 animate-pulse rounded-md" />
            </div>
        </nav>
    )
}
