'use client'

import dynamic from 'next/dynamic'

import { DashboardSidebarShell } from './DashboardSidebar'

/**
 * The live rail, loaded only in the browser.
 *
 * `usePathname()` (inside `DashboardSidebar`) is URL data: under a dynamic
 * parameter route with no `generateStaticParams`, Next cannot resolve it during
 * prerendering and refuses to render the component outside a Suspense boundary.
 * That boundary cannot exist here — `SidebarProvider` is a client component
 * wrapping both the rail and `{children}`, so a boundary around the rail would
 * hide the page with it.
 *
 * `ssr: false` keeps the rail out of the server render entirely; the static shell
 * gets `loading`, which is the SAME rail markup with no active route
 * (`DashboardSidebarShell`). Every link is a real `<a>`, so the rail is usable
 * before hydration, and the live one swaps in on mount with active state.
 */
export const DashboardSidebarLive = dynamic(
    () => import('./DashboardSidebar').then((mod) => mod.DashboardSidebar),
    { ssr: false, loading: () => <DashboardSidebarShell /> }
)
