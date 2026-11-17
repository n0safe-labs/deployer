import { Separator } from '@n0safe-labs/ui/components/shadcn/separator'
import {
    SidebarProvider,
    SidebarTrigger,
} from '@n0safe-labs/ui/components/shadcn/sidebar'

import { AttentionBell } from '@/app/dashboard/operations/_components/attention-bell'
import {
    SearchTrigger,
    HeaderLiveStatus,
    CommandPalette,
    KeyboardShortcutsProvider,
} from '@/components/dashboard'
import { DashboardBreadcrumbsLive } from '@/components/dashboard/DashboardBreadcrumbsLive'
import { DashboardSidebarLive } from '@/components/dashboard/DashboardSidebarLive'
import { ImpersonationBanner } from '@/components/dashboard/impersonation-banner'
import { NodeScopePicker } from '@/components/dashboard/node-scope-picker'
import { QueryErrorBoundary } from '@/components/error'
import { NodeScopeProvider } from '@/domains/node/node-context'

// Import to trigger server-side auth configuration
import '@/routes/configure-auth'

/**
 * Dashboard Layout — chrome only, no blocking read above `children`.
 *
 * ── WHY NOTHING HERE IS DYNAMIC ─────────────────────────────────────────────
 * Under PPR the route's static shell is what the browser paints first, and only
 * the components that suspend stream in behind it. So nothing above `children`
 * may read request data:
 *
 *   - Session: `createSessionLayout` awaited it, which made the whole subtree
 *     dynamic. Starting it fire-and-forget is not an option either — `cookies()`
 *     rejects when the prerender completes unless it is awaited in a boundary.
 *     Consumers read it through `useSession` (one React Query entry for the app),
 *     and the middleware remains the server-side gate.
 *   - URL data: `usePathname` needs a boundary that is a direct server child;
 *     `SidebarProvider` is a client component wrapping both rail and `{children}`,
 *     so that shape cannot exist. The rail and breadcrumbs mount after hydration
 *     (`DashboardSidebarLive` / `DashboardBreadcrumbsLive`), and the shell
 *     carries their real markup.
 *
 * Consequence: the shell contains the chrome AND the page frame (`page({ fallback })`
 * is that frame), so a page never appears next to a skeleton — the header says
 * what the page is while only its data streams.
 */
export default function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    return (
        <SidebarProvider>
            <NodeScopeProvider>
                {/* Keyboard users can bypass sidebar + header navigation */}
                <a
                    href="#main-content"
                    className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:absolute focus:top-3 focus:left-3"
                >
                    Skip to main content
                </a>

                {/* The rail is REAL in the shell: `DashboardSidebarLive` renders
                    `DashboardSidebarShell` while the browser loads, so every link
                    is present and usable before hydration. The live rail (which
                    reads `usePathname`) takes over on mount and adds active state. */}
                <DashboardSidebarLive />

                {/* Inlined `SidebarInset` as a div: the package renders a second
                    <main> inside this layout's <main>, and `vendor/` is a
                    generated, gitignored mirror, so the fix has to live here.
                    Classes are the component's own + the page gradient. */}
                <div
                    data-slot="sidebar-inset"
                    className="bg-background from-primary/[0.06] via-background to-background relative flex w-full flex-1 flex-col bg-linear-to-b md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2"
                >
                    <ImpersonationBanner />
                    <header className="border-border/70 bg-background/85 sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 backdrop-blur-xl">
                        <div className="flex min-w-0 items-center gap-2">
                            <SidebarTrigger className="-ml-1" />
                            <Separator
                                orientation="vertical"
                                className="mr-1 h-4"
                            />
                            <DashboardBreadcrumbsLive />
                        </div>
                        <div className="flex items-center gap-2">
                            <NodeScopePicker />
                            <HeaderLiveStatus />
                            <AttentionBell />
                            <SearchTrigger />
                        </div>
                    </header>

                    <main
                        id="main-content"
                        tabIndex={-1}
                        className="flex-1 overflow-y-auto"
                    >
                        <QueryErrorBoundary context="Dashboard">
                            {/* No boundary around `children`: the page's own
                                `fallback` frame is the boundary, so its header is
                                painted with the shell instead of replaced by a
                                whole-page skeleton. */}
                            <div className="mx-auto w-full max-w-screen-2xl px-4 py-7 xl:px-6">
                                {children}
                            </div>
                        </QueryErrorBoundary>
                    </main>
                </div>

                {/* Global operator layers: ⌘K palette + keyboard navigation */}
                <CommandPalette />
                <KeyboardShortcutsProvider />
            </NodeScopeProvider>
        </SidebarProvider>
    )
}
