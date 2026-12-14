'use client'

import { useEffect, type ReactNode } from 'react'

/** Writing direction of a document or subtree. */
export type TextDirection = 'ltr' | 'rtl'

/**
 * Base languages written right-to-left. The dashboard catalogue today is `en`/`de`
 * (`SUPPORTED_LOCALES` in `@deployer/bff-contracts/modules/i18n`), so none of these
 * can be selected yet; the list is here so adding an `ar`/`he`/`fa`/`ur` catalogue
 * flips layout with no primitive changes. Extend it in the same change that adds
 * such a locale.
 */
export const RTL_BASE_LANGUAGES = ['ar', 'fa', 'he', 'ur'] as const

const RTL_SET: ReadonlySet<string> = new Set(RTL_BASE_LANGUAGES)

/**
 * Direction for a locale tag (`ar`, `ar-EG`, `he_IL`, `fa-IR`, `ur-PK` → `rtl`).
 * Matching is on the base language, case-insensitive; anything unknown, empty or
 * missing is `ltr` (the catalogue default today is `en`).
 */
export function dirForLocale(locale: string | null | undefined): TextDirection {
    if (locale === null || locale === undefined) return 'ltr'
    const base = locale.trim().toLowerCase().split(/[-_]/)[0] ?? ''
    return RTL_SET.has(base) ? 'rtl' : 'ltr'
}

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
