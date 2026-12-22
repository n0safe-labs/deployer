'use client'

import { useEffect, type ReactNode } from 'react'

import { dirForLocale, type TextDirection } from './direction'

export {
    dirForLocale,
    RTL_BASE_LANGUAGES,
    type TextDirection,
} from './direction'

/**
 * Keeps `<html dir>` in step with the locale/direction the app resolved, without
 * owning either: the server layout still renders the first `<html lang dir>` (see
 * the integration snippet in the D10 report), and this only syncs after a client
 * locale change. With neither `dir` nor `locale` it renders children and touches
 * nothing — it never forces a direction on a page that did not ask for one.
 *
 * Setting it on the document (not a wrapper) matters: Radix portals (sheet,
 * dropdown, tooltip) mount outside this subtree, so only the document direction
 * reaches them. On unmount the previous value is restored if it is still ours.
 */
export function DirProvider({
    dir,
    locale,
    children,
}: {
    /** Explicit direction; wins over `locale`. */
    dir?: TextDirection
    /** Locale to derive the direction from, via {@link dirForLocale}. */
    locale?: string
    children: ReactNode
}) {
    const resolved: TextDirection | undefined =
        dir ?? (locale !== undefined ? dirForLocale(locale) : undefined)

    useEffect(() => {
        if (resolved === undefined) return
        const root = document.documentElement
        const previous = root.dir
        root.dir = resolved
        return () => {
            if (root.dir === resolved) root.dir = previous
        }
    }, [resolved])

    return <>{children}</>
}
