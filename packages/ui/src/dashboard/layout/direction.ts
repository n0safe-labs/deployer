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
 *
 * Kept in a server-safe module (no `'use client'`) so the root server layout can
 * derive `<html dir>` without importing a client reference.
 */
export function dirForLocale(locale: string | null | undefined): TextDirection {
    if (locale === null || locale === undefined) return 'ltr'
    const base = locale.trim().toLowerCase().split(/[-_]/)[0] ?? ''
    return RTL_SET.has(base) ? 'rtl' : 'ltr'
}
