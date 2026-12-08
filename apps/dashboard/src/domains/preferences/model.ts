/**
 * The pure parts of UI preferences: the shape, the defaults, and reading whatever is in
 * storage back into something valid. No React, no `window`, so each can be tested alone.
 *
 * Storage is untrusted: it may be empty, hand-edited, from an older build or not JSON at all.
 * `parsePreferences` never throws and never returns a value outside the allowed lists; each
 * field falls back to its own default, so one bad field does not reset the rest.
 */

export const DENSITIES = ['comfortable', 'compact'] as const
export type Density = (typeof DENSITIES)[number]

export const TIME_MODES = ['relative', 'absolute'] as const
export type TimeMode = (typeof TIME_MODES)[number]

export const TIME_ZONES = ['local', 'utc'] as const
export type TimeZoneChoice = (typeof TIME_ZONES)[number]

/** Where the app opens: the four sections people start their day in. */
export const LANDING_PAGES = ['/', '/groups', '/releases', '/fleet'] as const
export type LandingPage = (typeof LANDING_PAGES)[number]

export const LANDING_LABEL: Record<LandingPage, string> = {
    '/': 'Board',
    '/groups': 'Groups',
    '/releases': 'Deployments',
    '/fleet': 'Fleet',
}

export const MOTIONS = ['system', 'reduce'] as const
export type MotionChoice = (typeof MOTIONS)[number]

/** `browser` means "whatever the browser says"; the others are fixed BCP 47 tags. */
export const LOCALES = ['browser', 'en-US', 'en-GB', 'fr-FR', 'de-DE'] as const
export type LocaleChoice = (typeof LOCALES)[number]

export const LOCALE_LABEL: Record<LocaleChoice, string> = {
    browser: 'Same as the browser',
    'en-US': 'English (United States)',
    'en-GB': 'English (United Kingdom)',
    'fr-FR': 'French (France)',
    'de-DE': 'German (Germany)',
}

export interface Preferences {
    density: Density
    timeMode: TimeMode
    timeZone: TimeZoneChoice
    landing: LandingPage
    motion: MotionChoice
    locale: LocaleChoice
}

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
    density: 'comfortable',
    timeMode: 'relative',
    timeZone: 'local',
    landing: '/',
    motion: 'system',
    locale: 'browser',
}

export const PREFERENCES_STORAGE_KEY = 'deployer.preferences.v1'

function oneOf<T extends string>(
    allowed: readonly T[],
    value: unknown,
    fallback: T
): T {
    return typeof value === 'string' &&
        (allowed as readonly string[]).includes(value)
        ? (value as T)
        : fallback
}

/** Whatever storage held (a JSON string, an object, null) as valid preferences. */
export function parsePreferences(raw: unknown): Preferences {
    let value: unknown = raw
    if (typeof raw === 'string') {
        try {
            value = JSON.parse(raw)
        } catch {
            return { ...DEFAULT_PREFERENCES }
        }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { ...DEFAULT_PREFERENCES }
    }
    const record = value as Record<string, unknown>
    return {
        density: oneOf(DENSITIES, record.density, DEFAULT_PREFERENCES.density),
        timeMode: oneOf(
            TIME_MODES,
            record.timeMode,
            DEFAULT_PREFERENCES.timeMode
        ),
        timeZone: oneOf(
            TIME_ZONES,
            record.timeZone,
            DEFAULT_PREFERENCES.timeZone
        ),
        landing: oneOf(
            LANDING_PAGES,
            record.landing,
            DEFAULT_PREFERENCES.landing
        ),
        motion: oneOf(MOTIONS, record.motion, DEFAULT_PREFERENCES.motion),
        locale: oneOf(LOCALES, record.locale, DEFAULT_PREFERENCES.locale),
    }
}

export function serializePreferences(preferences: Preferences): string {
    return JSON.stringify(preferences)
}

export function isDefaultPreferences(preferences: Preferences): boolean {
    return (Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]).every(
        (key) => preferences[key] === DEFAULT_PREFERENCES[key]
    )
}

/** The locale to hand to `Intl`: `undefined` lets the browser decide. */
export function resolveLocale(choice: LocaleChoice): string | undefined {
    return choice === 'browser' ? undefined : choice
}

/** A moment as absolute text in the chosen zone and locale. Unreadable input is an em dash. */
export function formatAbsolute(
    value: string | number | Date | null | undefined,
    preferences: Pick<Preferences, 'timeZone' | 'locale'>
): string {
    if (value === null || value === undefined) return '—'
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) return '—'
    return new Intl.DateTimeFormat(resolveLocale(preferences.locale), {
        dateStyle: 'medium',
        timeStyle: 'short',
        ...(preferences.timeZone === 'utc' ? { timeZone: 'UTC' } : {}),
    }).format(date)
}

/** The same sample number, date and size in the chosen locale, so the choice can be judged. */
export function previewFormats(
    preferences: Pick<Preferences, 'timeZone' | 'locale'>,
    at: Date
): { number: string; date: string; percent: string } {
    const locale = resolveLocale(preferences.locale)
    return {
        number: new Intl.NumberFormat(locale).format(1234567.89),
        percent: new Intl.NumberFormat(locale, {
            style: 'percent',
            maximumFractionDigits: 1,
        }).format(0.427),
        date: formatAbsolute(at, preferences),
    }
}
