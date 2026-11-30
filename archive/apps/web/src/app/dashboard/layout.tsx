import { Separator } from '@n0safe-labs/ui/components/shadcn/separator'
import {
    SidebarProvider,
    SidebarTrigger,
} from '@n0safe-labs/ui/components/shadcn/sidebar'

import { AttentionBell } from '@/app/dashboard/operations/_components/attention-bell'
import {
    SearchTrigger,
    HeaderLiveStatus,
} from '@/components/dashboard'
import { DashboardBreadcrumbsLive } from '@/components/dashboard/DashboardBreadcrumbsLive'
import {
    CommandPaletteLive,
    KeyboardShortcutsLive,
    RouteFocusLive,
} from '@/components/dashboard/ShellLayersLive'
import { DashboardSidebarLive } from '@/components/dashboard/DashboardSidebarLive'
import {
    FocusModeHide,
    FocusModeScope,
} from '@/components/dashboard/focus-mode'
import { ImpersonationBanner } from '@/components/dashboard/impersonation-banner'
import { NodeScopePicker } from '@/components/dashboard/node-scope-picker'
import { PageAnnouncer } from '@/components/dashboard/PageAnnouncer'
import { CopyViewStatus } from '@/components/dashboard/view-link'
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
                {/* The app's ONE live region (REWORK §1.2): every region and page
                    state speaks through `useAnnounce`, none owns its own. It wraps
                    the chrome AND the page, because both announce. */}
                <PageAnnouncer>
                    <FocusModeScope>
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
                        reads `usePathname`) takes over on mount and adds active state.
                        Focus mode unmounts it, so the page owns the whole canvas. */}
                        <FocusModeHide>
                            <DashboardSidebarLive />
                        </FocusModeHide>

                        {/* Inlined `SidebarInset` as a div: the package renders a second
                        <main> inside this layout's <main>, and `vendor/` is a
                        generated, gitignored mirror, so the fix has to live here.
                        Classes are the component's own + the page gradient. */}
                        <div
                            data-slot="sidebar-inset"
                            className="bg-background from-primary/[0.06] via-background to-background relative flex w-full min-w-0 flex-1 flex-col bg-linear-to-b md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2"
                        >
                            <ImpersonationBanner />
                            {/*
                             * Phone header: back/rail, breadcrumb, lamp, bell, search — the
                             * four things a thumb needs (wave-3/10 §5 P1). Scope is not in
                             * the header: REWORK §2.1 makes it a bar on the pages that
                             * consume it. `env(safe-area-inset-top)` keeps the row clear of
                             * the notch once `viewport-fit=cover` is on.
                             */}
                            <FocusModeHide>
                                <header className="border-border/70 bg-background/85 sticky top-0 z-10 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center justify-between gap-2 border-b px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl md:gap-3 md:px-4">
                                    <div className="flex min-w-0 flex-1 items-center gap-2">
                                        <SidebarTrigger className="-ml-1 size-11 shrink-0 md:size-7" />
                                        <Separator
                                            orientation="vertical"
                                            className="mr-1 hidden h-4 md:block"
                                        />
                                        <DashboardBreadcrumbsLive />
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1 md:gap-2">
                                        <div className="hidden md:block">
                                            <NodeScopePicker />
                                        </div>
                                        <HeaderLiveStatus />
                                        <AttentionBell />
                                        <SearchTrigger />
                                    </div>
                                </header>
                            </FocusModeHide>

                            <main
                                id="main-content"
                                tabIndex={-1}
                                className="flex-1"
                            >
                                <QueryErrorBoundary context="Dashboard">
                                    {/* No boundary around `children`: the page's own
                                    `fallback` frame is the boundary, so its header is
                                    painted with the shell instead of replaced by a
                                    whole-page skeleton.

                                    The shell pads; `PageBody` owns the measure. Without
                                    the old `max-w-screen-2xl` wrapper the `list`
                                    template can use its full 1536 canvas, and on a
                                    phone the document — not this element — scrolls. */}
                                    <div className="px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:py-7 xl:px-6">
                                        {children}
                                    </div>
                                </QueryErrorBoundary>
                            </main>
                        </div>

                        {/* Global operator layers: ⌘K palette + keyboard navigation.
                        Mounted after hydration for the same reason as the rail:
                        they read URL data above the boundary SidebarProvider allows. */}
                        <RouteFocusLive />
                        <CommandPaletteLive />
                        <KeyboardShortcutsLive />
                        <CopyViewStatus />
                    </FocusModeScope>
                </PageAnnouncer>
            </NodeScopeProvider>
        </SidebarProvider>
    )
}
