'use client'

import { useEffect, useSyncExternalStore } from 'react'

/**
 * Unsaved configuration buffers, keyed by service id.
 *
 * A deploy ships the SAVED service row, so the deploy confirm has to say when
 * the operator is looking at edits that will not be included. The four
 * configuration views already compute `dirtyCount` (`useDirtyGuard`); they
 * report it here with one call, and the service header reads it.
 *
 * In memory on purpose: a reload discards the buffer anyway, and `useDirtyGuard`
 * already owns the reload prompt.
 */
const dirtyCounts = new Map<string, number>()
const listeners = new Set<() => void>()

/** Report a configuration view's unsaved-change count (0 clears it). */
export function setServiceConfigDirty(
    serviceId: string,
    dirtyCount: number
): void {
    const next = Number.isFinite(dirtyCount)
        ? Math.max(0, Math.trunc(dirtyCount))
        : 0
    if ((dirtyCounts.get(serviceId) ?? 0) === next) return
    if (next === 0) dirtyCounts.delete(serviceId)
    else dirtyCounts.set(serviceId, next)
    for (const listener of listeners) listener()
}

export function serviceConfigDirtyCount(serviceId: string): number {
    return dirtyCounts.get(serviceId) ?? 0
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** The service's unsaved configuration changes, 0 when its views are clean. */
export function useServiceConfigDirty(serviceId: string): number {
    return useSyncExternalStore(
        subscribe,
        () => serviceConfigDirtyCount(serviceId),
        () => 0
    )
}

/**
 * A configuration view reporting its `useDirtyGuard` count.
 *
 * The baseline is the fetched config, so a successful save makes the count 0 and
 * this reports the clear in the same render; unmounting also clears it, so a
 * stale warning can never outlive the form that owns the buffer.
 */
export function useReportServiceConfigDirty(
    serviceId: string,
    dirtyCount: number
): void {
    useEffect(() => {
        setServiceConfigDirty(serviceId, dirtyCount)
        return () => {
            setServiceConfigDirty(serviceId, 0)
        }
    }, [serviceId, dirtyCount])
}
