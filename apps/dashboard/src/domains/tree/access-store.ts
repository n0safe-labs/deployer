'use client'

import { useCallback, useSyncExternalStore } from 'react'

import { ENV_KINDS, type EnvKind } from './types'

import type { GrantSubject, GroupGrant } from './access'

/**
 * Keeping group grants across a reload. PREVIEW.
 *
 * The platform has no group scope yet, so who has what on a group is kept in this browser (see
 * `docs/architecture/group-settings-and-access.md`, "Access is per group"). Same approach as
 * `domains/topology/persist.ts`: one key, a version, and a strict check on read: a record from an
 * older shape is dropped, never half-trusted. Nothing here is shared with other people or devices.
 */

export const ACCESS_STORAGE_KEY = 'deployer:group-access:v1'
export const ACCESS_STORAGE_VERSION = 1

export function serializeGrants(grants: readonly GroupGrant[]): string {
    return JSON.stringify({ version: ACCESS_STORAGE_VERSION, grants })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseSubject(value: unknown): GrantSubject | null {
    if (!isRecord(value)) return null
    if (
        (value.kind !== 'user' && value.kind !== 'team') ||
        typeof value.id !== 'string' ||
        value.id === '' ||
        typeof value.label !== 'string'
    )
        return null
    return {
        kind: value.kind,
        id: value.id,
        label: value.label,
        ...(typeof value.detail === 'string' ? { detail: value.detail } : {}),
    }
}

function parseEnvKinds(value: unknown): EnvKind[] | null | undefined {
    if (value === null) return null
    if (!Array.isArray(value)) return undefined
    const kinds = value.filter((entry): entry is EnvKind =>
        ENV_KINDS.some((kind) => kind === entry)
    )
    return kinds.length === value.length && kinds.length > 0 ? kinds : undefined
}

function parseGrant(value: unknown): GroupGrant | null {
    if (!isRecord(value)) return null
    const subject = parseSubject(value.subject)
    const envKinds = parseEnvKinds(value.envKinds)
    if (
        subject === null ||
        envKinds === undefined ||
        typeof value.id !== 'string' ||
        typeof value.groupId !== 'string' ||
        typeof value.roleId !== 'string' ||
        typeof value.applyToSubtree !== 'boolean' ||
        typeof value.createdAt !== 'string'
    ) {
        return null
    }
    return {
        id: value.id,
        groupId: value.groupId,
        subject,
        roleId: value.roleId,
        applyToSubtree: value.applyToSubtree,
        envKinds,
        createdAt: value.createdAt,
    }
}

/** The saved grants, or an empty list when there are none or the record cannot be trusted. */
export function parseGrants(text: string | null): GroupGrant[] {
    if (text === null) return []
    let parsed: unknown
    try {
        parsed = JSON.parse(text)
    } catch {
        return []
    }
    if (
        !isRecord(parsed) ||
        parsed.version !== ACCESS_STORAGE_VERSION ||
        !Array.isArray(parsed.grants)
    )
        return []
    const grants = parsed.grants.map(parseGrant)
    // One bad entry means the record was not written by this version: drop all of it.
    return grants.every((entry) => entry !== null) ? grants : []
}

// ── the browser store ────────────────────────────────────────────────────────

interface Snapshot {
    grants: readonly GroupGrant[]
    /** `false` when the browser refused the write (private window, full storage): changes last until reload. */
    saved: boolean
}

const EMPTY: Snapshot = { grants: [], saved: true }

let current: Snapshot = EMPTY
let loaded = false
const listeners = new Set<() => void>()

function load(): void {
    if (loaded || typeof window === 'undefined') return
    loaded = true
    try {
        current = {
            grants: parseGrants(
                window.localStorage.getItem(ACCESS_STORAGE_KEY)
            ),
            saved: true,
        }
    } catch {
        current = { grants: [], saved: false }
    }
}

function emit(): void {
    for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent): void {
    if (event.key !== ACCESS_STORAGE_KEY) return
    current = { grants: parseGrants(event.newValue), saved: true }
    emit()
}

function subscribe(listener: () => void): () => void {
    load()
    listeners.add(listener)
    if (listeners.size === 1) window.addEventListener('storage', onStorage)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0)
            window.removeEventListener('storage', onStorage)
    }
}

function getSnapshot(): Snapshot {
    load()
    return current
}

function getServerSnapshot(): Snapshot {
    return EMPTY
}

/** Replace the grants, from a list or from a function of the current list. Saves to the browser. */
function replaceGrants(
    next:
        | readonly GroupGrant[]
        | ((current: readonly GroupGrant[]) => readonly GroupGrant[])
): void {
    load()
    const grants = typeof next === 'function' ? next(current.grants) : next
    let saved = true
    try {
        window.localStorage.setItem(ACCESS_STORAGE_KEY, serializeGrants(grants))
    } catch {
        saved = false
    }
    current = { grants, saved }
    emit()
}

export interface GroupAccessStore {
    /** Every grant on every group. Filter with `grantsFor`. */
    grants: readonly GroupGrant[]
    /** `false` when the last write did not reach the browser's storage. */
    saved: boolean
    /** Replace the list, or pass a function that gets the current one (so an Undo cannot lose other changes). */
    replace: (
        next:
            | readonly GroupGrant[]
            | ((current: readonly GroupGrant[]) => readonly GroupGrant[])
    ) => void
}

/** Group grants kept in this browser. Preview until the platform stores them. */
export function useGroupAccess(): GroupAccessStore {
    const snapshot = useSyncExternalStore(
        subscribe,
        getSnapshot,
        getServerSnapshot
    )
    const replace = useCallback<GroupAccessStore['replace']>((next) => {
        replaceGrants(next)
    }, [])
    return { grants: snapshot.grants, saved: snapshot.saved, replace }
}
