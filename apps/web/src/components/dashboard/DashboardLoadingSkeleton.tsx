/**
 * Dashboard Loading Skeleton
 *
 * A beautiful loading state that mimics the dashboard layout structure.
 * Used as the Suspense fallback during initial dashboard load.
 *
 * IMPORTANT: This is rendered in a Suspense fallback, so it MUST NOT:
 * - Use any React hooks (useState, useEffect, useContext, etc.)
 * - Use any client-side only APIs
 * - Import 'use client' components that use hooks
 *
 * Pure server component with CSS animations only.
 */

import { cn } from '@n0safe-labs/ui/lib/utils'

import { NAV_GROUPS } from './navigation'

// Skeleton primitive - animated pulse effect
function Skeleton({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return (
        <div
            className={cn('bg-muted animate-pulse rounded-md', className)}
            {...props}
        />
    )
}

// Sidebar skeleton
function SidebarSkeleton() {
    return (
        <div className="bg-sidebar flex h-screen w-64 flex-col border-r">
            {/* Header with logo — the BRAND is static, so the prerendered shell
                says what this is instead of showing a grey bar. */}
            <div className="flex h-14 items-center gap-3 border-b px-4">
                <Skeleton className="h-8 w-8 rounded-lg" />
                <span className="text-base font-semibold tracking-tight">
                    Deployer
                </span>
            </div>

            {/* User section */}
            <div className="flex items-center gap-3 border-b p-4">
                <Skeleton className="h-10 w-10 rounded-full" />
                <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-3 w-32" />
                </div>
            </div>

            {/* Navigation items — the LABELS are static (they come from the same
                NAV_GROUPS the rail renders), so the shell is a usable map of the
                app immediately; only the active state is dynamic. Dimmed because
                the links are not interactive until the rail streams in. */}
            <nav
                aria-label="Dashboard"
                className="flex-1 space-y-1 overflow-hidden p-3"
            >
                {NAV_GROUPS.filter((group) => group.adminOnly !== true).map(
                    (group) => (
                        <div key={group.id}>
                            <p className="text-muted-foreground/70 mt-4 mb-1 px-3 text-xs font-medium tracking-wide uppercase first:mt-0">
                                {group.label}
                            </p>
                            {group.items
                                .filter((item) => item.adminOnly !== true)
                                .slice(0, 4)
                                .map((item) => (
                                    <div
                                        key={item.title}
                                        className="text-muted-foreground/80 flex items-center gap-3 rounded-lg px-3 py-2 text-sm"
                                    >
                                        <item.icon className="h-4 w-4 shrink-0" />
                                        <span className="truncate">
                                            {item.title}
                                        </span>
                                    </div>
                                ))}
                        </div>
                    )
                )}
            </nav>

            {/* Footer */}
            <div className="border-t p-3">
                <div className="flex items-center gap-3 rounded-lg px-3 py-2">
                    <Skeleton className="h-8 w-8 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-3.5 w-20" />
                        <Skeleton className="h-3 w-28" />
                    </div>
                </div>
            </div>
        </div>
    )
}

// Header skeleton
function HeaderSkeleton() {
    return (
        <header className="bg-background flex h-14 shrink-0 items-center gap-2 border-b px-4">
            {/* Sidebar trigger */}
            <Skeleton className="h-7 w-7 rounded-md" />

            {/* Separator */}
            <div className="bg-border mx-2 h-4 w-px" />

            {/* Breadcrumbs */}
            <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-20" />
                <span className="text-muted-foreground">/</span>
                <Skeleton className="h-4 w-16" />
            </div>

            {/* Search — static label, same as the live trigger */}
            <div className="text-muted-foreground ml-auto flex items-center gap-2 text-sm">
                <span className="bg-muted animate-pulse h-4 w-4 rounded" />
                Search
            </div>
        </header>
    )
}

// Content skeleton — the same box the real page occupies.
//
// ── WHY THE SIZES ARE NOT ARBITRARY ─────────────────────────────────────────
// The shell is what the browser paints BEFORE the page streams; if it is a
// different height, the operator sees the layout jump. So this mirrors the real
// container (`max-w-screen-2xl px-4 py-7 xl:px-6`, `space-y-5`) and the real page
// frame's three lines (eyebrow, title, description), then the toolbar and one
// content block of the height the tables and card grids actually use.
function ContentSkeleton() {
    return (
        <div className="mx-auto w-full max-w-screen-2xl space-y-5 px-4 py-7 xl:px-6">
            <div className="space-y-2">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-8 w-56" />
                <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-96 w-full rounded-xl" />
        </div>
    )
}

/**
 * Full dashboard loading skeleton
 * Renders a complete dashboard layout skeleton with sidebar, header, and content
 */
export function DashboardLoadingSkeleton() {
    return (
        <div className="bg-background flex h-screen w-full overflow-hidden">
            {/* Sidebar */}
            <SidebarSkeleton />

            {/* Main area */}
            <div className="flex flex-1 flex-col overflow-hidden">
                <HeaderSkeleton />
                <main className="flex-1 overflow-y-auto">
                    <ContentSkeleton />
                </main>
            </div>
        </div>
    )
}

/**
 * Minimal loading spinner for smaller contexts
 */
export function DashboardLoadingSpinner() {
    return (
        <div className="flex h-full min-h-100 w-full items-center justify-center">
            <div className="flex flex-col items-center gap-4">
                <div className="relative">
                    {/* Outer ring */}
                    <div className="border-muted h-12 w-12 rounded-full border-4" />
                    {/* Spinning segment */}
                    <div className="border-t-primary absolute inset-0 h-12 w-12 animate-spin rounded-full border-4 border-transparent" />
                </div>
                <p className="text-muted-foreground text-sm font-medium">
                    Loading your dashboard...
                </p>
            </div>
        </div>
    )
}

/**
 * Branded loading with logo placeholder
 */
export function DashboardLoadingBranded() {
    return (
        <div className="bg-background flex h-screen w-full flex-col items-center justify-center gap-8">
            {/* Logo placeholder */}
            <div className="flex items-center gap-3">
                <div className="bg-primary flex h-12 w-12 items-center justify-center rounded-xl">
                    <svg
                        className="text-primary-foreground h-7 w-7"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                    >
                        <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M13 10V3L4 14h7v7l9-11h-7z"
                        />
                    </svg>
                </div>
                <span className="text-2xl font-bold">Dashboard</span>
            </div>

            {/* Loading indicator */}
            <div className="flex flex-col items-center gap-4">
                {/* Progress bar */}
                <div className="bg-muted h-1.5 w-48 overflow-hidden rounded-full">
                    <div className="bg-primary h-full w-1/2 animate-[shimmer_1.5s_ease-in-out_infinite] rounded-full" />
                </div>
                <p className="text-muted-foreground text-sm">
                    Preparing your workspace...
                </p>
            </div>

            {/* Shimmer animation keyframes via inline style */}
            <style>{`
        @keyframes shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(200%); }
        }
      `}</style>
        </div>
    )
}
