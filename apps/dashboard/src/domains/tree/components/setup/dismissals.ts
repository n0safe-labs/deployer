'use client'

import { createBrowserStore, useBrowserStore } from '../../core/browser-store'

/**
 * Setup rows a person chose to hide, per group and requirement. Recommended rows only: a blocking
 * one cannot be hidden. Kept in this browser (Preview) under `deployer:setup-dismissed:v1`; a
 * dismissal is dropped as soon as the row is no longer unmet, so it comes back if it breaks again.
 */
export const DISMISSALS_KEY = 'deployer:setup-dismissed:v1'

type Dismissed = Record<string, true>

const NONE: Dismissed = {}

function parse(raw: unknown): Dismissed {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return NONE
    return Object.fromEntries(
        Object.keys(raw).map((key) => [key, true as const])
    )
}

const store = createBrowserStore<Dismissed>(DISMISSALS_KEY, NONE, parse)

export const dismissalKey = (groupId: string, requirementId: string): string =>
    `${groupId}|${requirementId}`

export function dismiss(
    groupId: string,
    requirementIds: readonly string[]
): void {
    store.update((current) => ({
        ...current,
        ...Object.fromEntries(
            requirementIds.map((id) => [
                dismissalKey(groupId, id),
                true as const,
            ])
        ),
    }))
}

/** Forget dismissals of this group for rows that are no longer unmet. */
export function pruneDismissals(
    groupId: string,
    stillUnmet: readonly string[]
): void {
    const prefix = `${groupId}|`
    const keep = new Set(stillUnmet.map((id) => dismissalKey(groupId, id)))
    const stale = Object.keys(store.get()).filter(
        (key) => key.startsWith(prefix) && !keep.has(key)
    )
    if (stale.length === 0) return
    store.update((current) =>
        Object.fromEntries(
            Object.entries(current).filter(([key]) => !stale.includes(key))
        )
    )
}

export function useDismissed(): Dismissed {
    return useBrowserStore(store)
}
