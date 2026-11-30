'use client'

import { useCallback, useEffect } from 'react'

import { useDirtyGuardRegistry } from './dirty-guard-provider'

export interface DirtyGuardOptions {
    /** Confirmation text shown when the user tries to leave. */
    message?: string
}

export interface DirtyGuardResult {
    isDirty: boolean
    dirtyCount: number
    /**
     * Returns false and calls `preventDefault()` when the user cancels leaving.
     * Usable directly as an anchor `onClick`, or called before a manual push.
     */
    confirmNavigation: (event?: { preventDefault: () => void }) => boolean
}

const DEFAULT_MESSAGE = 'You have unsaved changes. Leave this page?'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function equal(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false

    try {
        return JSON.stringify(a) === JSON.stringify(b)
    } catch {
        return false
    }
}

/** Number of top-level fields that differ between the two snapshots. */
export function countChanges(initial: unknown, current: unknown): number {
    if (!isRecord(initial) || !isRecord(current)) {
        return equal(initial, current) ? 0 : 1
    }

    const keys = new Set([...Object.keys(initial), ...Object.keys(current)])
    let changes = 0

    for (const key of keys) {
        if (!equal(initial[key], current[key])) changes += 1
    }

    return changes
}

/**
 * Compares a form's current values with its committed snapshot and warns before
 * a reload/close. Nothing here touches the router; link clicks opt in through
 * `confirmNavigation`.
 */
export function useDirtyGuard<T>(
    initial: T,
    current: T,
    options: DirtyGuardOptions = {}
): DirtyGuardResult {
    const { message = DEFAULT_MESSAGE } = options
    const dirtyCount = countChanges(initial, current)
    const isDirty = dirtyCount > 0
    const registry = useDirtyGuardRegistry()

    // Joins the shell's route-level prompt when a `DirtyGuardProvider` is mounted.
    useEffect(() => registry?.register(() => isDirty), [registry, isDirty])

    useEffect(() => {
        if (!isDirty) return

        function handleBeforeUnload(event: BeforeUnloadEvent) {
            event.preventDefault()
        }

        window.addEventListener('beforeunload', handleBeforeUnload)
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload)
        }
    }, [isDirty, message])

    const confirmNavigation = useCallback(
        (event?: { preventDefault: () => void }): boolean => {
            const allowed =
                !isDirty ||
                (typeof window !== 'undefined' && window.confirm(message))

            if (!allowed) event?.preventDefault()
            return allowed
        },
        [isDirty, message]
    )

    return { isDirty, dirtyCount, confirmNavigation }
}
