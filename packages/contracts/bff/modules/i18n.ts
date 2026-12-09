import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Locale preference — the caller's own language.
 *
 * ── WHY THE LOCALE MODEL LIVES IN THE CONTRACT ──────────────────────────────
 * The BFF stores the preference, the dashboard renders with it, and a later
 * server-side render has to agree with both. One list of supported locales and one
 * negotiation helper keep the three from drifting: a locale the contract does not
 * name cannot be stored (the BFF refuses it), and the database CHECK lists the same
 * set as the last line of defence.
 *
 * The preference is PER USER. There is no tenant locale here: the row is keyed by
 * the caller's own id, taken from the session and never from the request.
 *
 * Every exported symbol is prefixed `locale…`/`i18n…` so the BFF barrel can
 * re-export the module with `export *`.
 */

/** The locales this deployment ships catalogues for. Keep in sync with the DB CHECK. */
export const SUPPORTED_LOCALES = ['en', 'de'] as const

/** The locale used when no preference is stored and no header wins. */
export const DEFAULT_LOCALE = 'en' as const

export const localeSchema = z.enum(SUPPORTED_LOCALES)
export type Locale = z.output<typeof localeSchema>

/** A runtime guard for values that did not come through Zod (a stored row, a header). */
export function isLocale(value: unknown): value is Locale {
    return localeSchema.safeParse(value).success
}

/**
 * What the caller's preference read returns.
 *
 * `locale` is null until the person chooses one; the screen then uses
 * `defaultLocale` (or `negotiateLocale` over the request header). `updatedAt` is
 * null for the same reason: no row means no write, not "now".
 */
export const localePreferenceSchema = z.object({
    locale: localeSchema.nullable(),
    defaultLocale: localeSchema,
    supportedLocales: z.readonly(z.array(localeSchema)),
    updatedAt: z.string().nullable(),
})
export type LocalePreference = z.output<typeof localePreferenceSchema>

/** The one choice a write may carry. */
export const setLocalePreferenceBodySchema = z.object({
    locale: localeSchema,
})
export type SetLocalePreferenceBody = z.output<
    typeof setLocalePreferenceBodySchema
>

/** What a write returns: the stored locale and the server's write time. */
export const localePreferenceUpdatedSchema = z.object({
    locale: localeSchema,
    updatedAt: z.string(),
})
export type LocalePreferenceUpdated = z.output<
    typeof localePreferenceUpdatedSchema
>

/** One parsed `Accept-Language` entry, with the source order kept for deterministic ties. */
type LanguageCandidate = {
    readonly tag: string
    readonly quality: number
    readonly index: number
}

/**
 * Parse an `Accept-Language` header into candidates.
 *
 * A missing or malformed `q` is 0 (unacceptable), not 1: an entry the caller marked
 * unusable must never win because it was also unreadable. Values are clamped to
 * `[0, 1]`; the tag is lower-cased but the base language is split later.
 */
function parseAcceptLanguage(header: string): LanguageCandidate[] {
    const candidates: LanguageCandidate[] = []
    for (const [index, part] of header.split(',').entries()) {
        const [rawTag, ...parameters] = part.split(';')
        const tag = (rawTag ?? '').trim().toLowerCase()
        if (tag === '') continue
        let quality = 1
        for (const parameter of parameters) {
            const [rawName, rawValue] = parameter.split('=')
            if ((rawName ?? '').trim().toLowerCase() !== 'q') continue
            const parsed = Number.parseFloat((rawValue ?? '').trim())
            quality = Number.isFinite(parsed)
                ? Math.min(Math.max(parsed, 0), 1)
                : 0
        }
        candidates.push({ tag, quality, index })
    }
    return candidates
}

const baseLanguage = (tag: string): string => tag.split('-')[0] ?? tag

/**
 * Pick the best available locale for an `Accept-Language` header.
 *
 * Exact tags win, then the base language (`de-AT` → `de`), then `*`. A q-value of 0
 * excludes a tag, and equal q-values keep header order — the result is deterministic
 * for the same header and available list. Anything unknown, empty or unparseable
 * falls back to `DEFAULT_LOCALE` (or the first available locale when the default is
 * not among them).
 *
 * Dependency-free on purpose: the dashboard calls the same helper server-side, and a
 * locale decision must not depend on a runtime this package does not carry.
 */
export function negotiateLocale(
    acceptLanguage: string | null | undefined,
    available: readonly Locale[] = SUPPORTED_LOCALES
): Locale {
    const fallback = available.includes(DEFAULT_LOCALE)
        ? DEFAULT_LOCALE
        : (available[0] ?? DEFAULT_LOCALE)
    if (acceptLanguage === null || acceptLanguage === undefined) return fallback

    const normalized = available.map((locale) => {
        const tag = locale.toLowerCase()
        return { locale, tag, base: baseLanguage(tag) }
    })
    const candidates = parseAcceptLanguage(acceptLanguage).sort(
        (a, b) => b.quality - a.quality || a.index - b.index
    )

    for (const candidate of candidates) {
        if (candidate.quality <= 0) continue
        if (candidate.tag === '*') return fallback

        const exact = normalized.find((entry) => entry.tag === candidate.tag)
        if (exact !== undefined) return exact.locale

        const base = baseLanguage(candidate.tag)
        const byBase =
            normalized.find((entry) => entry.tag === base) ??
            normalized.find((entry) => entry.base === base)
        if (byBase !== undefined) return byBase.locale
    }

    return fallback
}

const preferenceOps = standard.zod(localePreferenceSchema, 'i18nPreference')
const preferenceUpdatedOps = standard.zod(
    localePreferenceUpdatedSchema,
    'i18nPreferenceUpdated'
)

/** The caller's stored locale, or the defaults when none is stored. */
export const i18nGetPreferenceContract = preferenceOps
    .read()
    .path('/i18n/preference')
    .input(z.object({}))
    .output(localePreferenceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Store the caller's locale. The id comes from the session; the body only names one. */
export const i18nSetPreferenceContract = preferenceUpdatedOps
    .create()
    .method('PUT')
    .path('/i18n/preference')
    .input((b) => b.body(setLocalePreferenceBodySchema))
    .output(localePreferenceUpdatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const i18nContract = oc.router({
    getPreference: i18nGetPreferenceContract,
    setPreference: i18nSetPreferenceContract,
})

export type I18nContract = typeof i18nContract
