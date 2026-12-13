'use client'

import { useSyncExternalStore } from 'react'

import { isOffline } from './policy'

function subscribe(onChange: () => void): () => void {
    if (typeof window === 'undefined') return () => undefined
    window.addEventListener('online', onChange)
    window.addEventListener('offline', onChange)
    return () => {
        window.removeEventListener('online', onChange)
        window.removeEventListener('offline', onChange)
    }
}

function snapshot(): boolean {
    return !isOffline()
}

/**
 * The browser's on-line flag as React state. The server render assumes online, so
 * the offline banner never flashes before the first effect-free snapshot.
 */
export function useOnline(): boolean {
    return useSyncExternalStore(subscribe, snapshot, () => true)
}
