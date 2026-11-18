'use client'

import dynamic from 'next/dynamic'

/**
 * The global operator layers read `usePathname()`, which is URL data: under
 * `cacheComponents` a client component reading it needs a boundary that is a
 * direct server child, and `SidebarProvider` sits between the server layout and
 * these layers. Mounting them after hydration is the same pattern as the rail
 * and the breadcrumbs; none of them paints first-view content.
 */
export const RouteFocusLive = dynamic(
    () => import('./RouteFocus').then((mod) => mod.RouteFocus),
    { ssr: false }
)

export const CommandPaletteLive = dynamic(
    () => import('./command-palette').then((mod) => mod.CommandPalette),
    { ssr: false }
)

export const KeyboardShortcutsLive = dynamic(
    () =>
        import('./keyboard-shortcuts').then(
            (mod) => mod.KeyboardShortcutsProvider
        ),
    { ssr: false }
)
