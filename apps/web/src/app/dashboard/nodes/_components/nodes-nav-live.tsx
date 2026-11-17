'use client'

import dynamic from 'next/dynamic'

/**
 * The section tabs, loaded in the browser only.
 *
 * `NodesNav` reads `usePathname()`, and a section layout sits above the page's
 * PPR boundary, so the read cannot happen during prerender. Browser-only keeps
 * the shell intact; the tabs appear as soon as the client takes over.
 */
export const NodesNavLive = dynamic(
    () => import('./nodes-nav').then((mod) => mod.NodesNav),
    { ssr: false }
)
