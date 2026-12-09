'use client'

import { useEffect, type ReactNode } from 'react'

import { PREFERENCES_STORAGE_KEY } from './model'
import { readStorage, removeStorage } from './storage'

/**
 * The shell's preference mount point.
 *
 * There is nothing left to apply: the controls that had no consumer were removed and
 * the copy now says so. The one job left is cleaning the previous build's localStorage
 * blob once, so an old density/motion/landing value cannot be mistaken for a real
 * preference later.
 */
export function PreferencesProvider({ children }: { children: ReactNode }) {
    useEffect(() => {
        if (readStorage(PREFERENCES_STORAGE_KEY) !== null) {
            removeStorage(PREFERENCES_STORAGE_KEY)
        }
    }, [])

    return <>{children}</>
}
