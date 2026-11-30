import { useCallback, useSyncExternalStore } from 'react'

/**
 * localStorage helpers that never throw: storage can be missing or blocked
 * (private windows, disabled site data, SSR). Callers must render correctly
 * when every read returns the fallback.
 */
export function readStoredJson<T>(
    key: string,
    fallback: T,
    validate: (value: unknown) => value is T
): T {
    try {
        const raw = window.localStorage.getItem(key)
        if (raw === null) return fallback
        const parsed: unknown = JSON.parse(raw)
        return validate(parsed) ? parsed : fallback
    } catch {
        return fallback
    }
}

export function writeStoredJson(key: string, value: unknown): void {
    try {
        window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Persistence is a convenience; losing it must not break the UI.
    }
}

export function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

/** Move `id` to the front, de-duplicate, cap the length. */
export function pushRecent(
    list: readonly string[],
    id: string,
    max = 5
): string[] {
    return [id, ...list.filter((x) => x !== id)].slice(0, max)
}

// ─── useSyncExternalStore-backed string list ────────────────────────────────
// Reads storage lazily so SSR/hydration render the fallback and the client then
// re-renders with the stored value, without setState-in-effect.
const listeners = new Set<() => void>()
const EMPTY_LIST: string[] = []
const snapshotCache = new Map<string, { raw: string | null; value: string[] }>()

function readSnapshot(key: string): string[] {
    let raw: string | null
    try {
        raw = window.localStorage.getItem(key)
    } catch {
        // Storage blocked: serve what this tab last wrote, if anything.
        return snapshotCache.get(key)?.value ?? EMPTY_LIST
    }
    const cached = snapshotCache.get(key)
    if (cached?.raw === raw) return cached.value
    let value = EMPTY_LIST
    if (raw !== null) {
        try {
            const parsed: unknown = JSON.parse(raw)
            if (isStringArray(parsed)) value = parsed
        } catch {
            value = EMPTY_LIST
        }
    }
    snapshotCache.set(key, { raw, value })
    return value
}

function subscribe(callback: () => void): () => void {
    listeners.add(callback)
    window.addEventListener('storage', callback)
    return () => {
        listeners.delete(callback)
        window.removeEventListener('storage', callback)
    }
}

/** A persisted `string[]` (e.g. ids of collapsed groups). Never throws. */
export function useStoredStringList(
    key: string
): [string[], (next: string[]) => void] {
    const value = useSyncExternalStore(
        subscribe,
        () => readSnapshot(key),
        () => EMPTY_LIST
    )
    const set = useCallback(
        (next: string[]) => {
            writeStoredJson(key, next)
            // localStorage can be blocked: keep this tab consistent anyway.
            snapshotCache.set(key, { raw: JSON.stringify(next), value: next })
            listeners.forEach((l) => {
                l()
            })
        },
        [key]
    )
    return [value, set]
}

/** Toggle membership of `id` in `list`. */
export function toggleInList(list: readonly string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}

// ─── persisted view state (filters, columns, favourites) ────────────────────

/**
 * Version of the stored `ViewState` shape. Bump it when the shape changes: the
 * key changes with it, so old payloads are ignored and every list starts from
 * its defaults instead of rendering a half-migrated view.
 */
export const VIEW_STATE_VERSION = 1

/** Per-user, per-list view preferences. */
export interface ViewState {
    /** Filter/sort values, e.g. `{ status: 'failed', sort: 'oldest' }`. */
    filters: Record<string, string>
    /** Visible column keys; empty means "every column". */
    columns: string[]
    /** Starred row ids. */
    favourites: string[]
}

function isStringRecord(value: unknown): value is Record<string, string> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.values(value).every((entry) => typeof entry === 'string')
    )
}

export function isViewState(value: unknown): value is ViewState {
    if (typeof value !== 'object' || value === null) return false
    const record = value as Record<string, unknown>
    return (
        isStringRecord(record.filters) &&
        isStringArray(record.columns) &&
        isStringArray(record.favourites)
    )
}

/**
 * `scope` names the list (`deployments`, `services`, …) and `userId` keys the
 * value per user: two accounts on one browser must not share filters.
 */
export function viewStorageKey(
    scope: string,
    userId?: string | null,
    version: number = VIEW_STATE_VERSION
): string {
    return `deployer.view.v${String(version)}.${scope}.${userId ?? 'anonymous'}`
}

/** Corrupt JSON, a non-object, or a stale shape all return `defaults`. */
export function parseViewState(
    raw: string | null,
    defaults: ViewState
): ViewState {
    if (raw === null) return defaults
    try {
        const parsed: unknown = JSON.parse(raw)
        return isViewState(parsed) ? parsed : defaults
    } catch {
        return defaults
    }
}

const viewCache = new Map<string, { raw: string | null; value: ViewState }>()

function readViewSnapshot(key: string, defaults: ViewState): ViewState {
    let raw: string | null
    try {
        raw = window.localStorage.getItem(key)
    } catch {
        // Storage blocked: serve what this tab last wrote, if anything.
        return viewCache.get(key)?.value ?? defaults
    }
    const cached = viewCache.get(key)
    if (cached?.raw === raw) return cached.value
    const value = parseViewState(raw, defaults)
    viewCache.set(key, { raw, value })
    return value
}

function notifyListeners(): void {
    listeners.forEach((listener) => {
        listener()
    })
}

/**
 * localStorage-backed view state for one list, keyed by `scope` + `userId`.
 *
 * `defaults` MUST be a module-level constant: it is the server snapshot
 * `useSyncExternalStore` compares by identity during hydration.
 */
export function usePersistedViewState({
    scope,
    userId,
    defaults,
}: {
    scope: string
    userId?: string | null
    defaults: ViewState
}): {
    view: ViewState
    setView: (patch: Partial<ViewState>) => void
    resetView: () => void
} {
    const key = viewStorageKey(scope, userId)
    const view = useSyncExternalStore(
        subscribe,
        () => readViewSnapshot(key, defaults),
        () => defaults
    )
    const setView = useCallback(
        (patch: Partial<ViewState>) => {
            const next = { ...readViewSnapshot(key, defaults), ...patch }
            writeStoredJson(key, next)
            viewCache.set(key, { raw: JSON.stringify(next), value: next })
            notifyListeners()
        },
        [key, defaults]
    )
    const resetView = useCallback(() => {
        try {
            window.localStorage.removeItem(key)
        } catch {
            // Blocked storage has nothing stored to clear.
        }
        viewCache.delete(key)
        notifyListeners()
    }, [key])
    return { view, setView, resetView }
}
