'use client'

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from 'react'

import {
    DEFAULT_PREFERENCES,
    parsePreferences,
    PREFERENCES_STORAGE_KEY,
    serializePreferences,
    type Preferences,
} from './model'
import { readStorage, writeStorage } from './storage'

/**
 * UI preferences for the whole app shell: read once from this browser after mount, applied to
 * the document (density, motion, language) and written back on every change. The Preferences
 * page and anything else that reads a preference share this one state, so they cannot disagree.
 */

interface PreferencesValue {
    preferences: Preferences
    /** False until storage has been read (the first paint uses the defaults). */
    booted: boolean
    /** False when the last write was refused by the browser. */
    saved: boolean
    update(patch: Partial<Preferences>): void
    reset(): void
}

const PreferencesContext = createContext<PreferencesValue | null>(null)

/** Apply what the document can express; each is reversible by writing the default back. */
export function applyPreferences(preferences: Preferences): void {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.dataset.density = preferences.density
    root.dataset.motion = preferences.motion
    root.lang = preferences.locale === 'browser' ? 'en' : preferences.locale
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
    const [preferences, setPreferences] =
        useState<Preferences>(DEFAULT_PREFERENCES)
    const [booted, setBooted] = useState(false)
    const [saved, setSaved] = useState(true)

    // Storage is read after mount: reading it during render would make the server and the
    // browser disagree about the first paint.
    useEffect(() => {
        const stored = readStorage(PREFERENCES_STORAGE_KEY)
        const parsed =
            stored === null ? DEFAULT_PREFERENCES : parsePreferences(stored)
        // eslint-disable-next-line react-hooks/set-state-in-effect -- preferences are read from localStorage after mount
        setPreferences(parsed)
        applyPreferences(parsed)
        setBooted(true)
    }, [])

    const update = useCallback((patch: Partial<Preferences>) => {
        setPreferences((current) => {
            const next = { ...current, ...patch }
            applyPreferences(next)
            setSaved(
                writeStorage(
                    PREFERENCES_STORAGE_KEY,
                    serializePreferences(next)
                )
            )
            return next
        })
    }, [])

    const reset = useCallback(() => {
        update({ ...DEFAULT_PREFERENCES })
    }, [update])

    const value = useMemo(
        () => ({ preferences, booted, saved, update, reset }),
        [preferences, booted, saved, update, reset]
    )

    return (
        <PreferencesContext.Provider value={value}>
            {children}
        </PreferencesContext.Provider>
    )
}

export function usePreferences(): PreferencesValue {
    const value = useContext(PreferencesContext)
    if (value === null) {
        throw new Error(
            'usePreferences must be used inside <PreferencesProvider>'
        )
    }
    return value
}
