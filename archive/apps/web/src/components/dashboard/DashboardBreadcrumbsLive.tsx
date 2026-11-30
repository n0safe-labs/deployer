'use client'

import dynamic from 'next/dynamic'

/**
 * Breadcrumbs read `usePathname()`, which is URL data and cannot be resolved
 * while prerendering a dynamic-parameter route. They are navigation sugar, not
 * layout: the header is `h-14` regardless, so the browser-only load leaves no
 * hole and causes no shift.
 */
export const DashboardBreadcrumbsLive = dynamic(
    () =>
        import('./DashboardBreadcrumbs').then(
            (mod) => mod.DashboardBreadcrumbs
        ),
    { ssr: false }
)
