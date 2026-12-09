/**
 * The pure parts of UI preferences that still exist: none, by design.
 *
 * Density, motion, time mode, time zone, locale and landing page promised effects
 * the console never had (no `[data-density]`/`[data-motion]` rule, timestamps
 * always UTC, numbers always `en-US`, and no reader for a landing choice). They are
 * removed rather than left as inert controls. Theme lives in the header toggle;
 * keyboard shortcuts are static data. Nothing is stored per account.
 *
 * `parsePreferences` stays for old storage: it never throws and returns the empty
 * normalized value, so a previous build's fields are ignored instead of revived.
 */

/**
 * A normalized preference document. There are no live UI preference fields today;
 * the optional marker keeps the shape from being an empty object type while still
 * accepting the empty document.
 */
export interface Preferences {
    readonly __preferences?: never
}

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {}

export const PREFERENCES_STORAGE_KEY = 'deployer.preferences.v1'

/** Whatever storage held (a JSON string, an object, null) as valid preferences. */
export function parsePreferences(raw: unknown): Preferences {
    // Parse only to prove the input is readable; removed fields are not carried
    // forward. This also keeps malformed JSON from ever throwing into a caller.
    if (typeof raw === 'string') {
        try {
            JSON.parse(raw)
        } catch {
            return { ...DEFAULT_PREFERENCES }
        }
    }
    return { ...DEFAULT_PREFERENCES }
}

export function isDefaultPreferences(preferences: Preferences): boolean {
    return Object.keys(preferences).length === 0
}
