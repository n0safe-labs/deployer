import { createStore } from '@/mocks/store'

import { seedRegistries, type Registry, type RegistryStatus, type RegistryType } from './mock-data'

/**
 * Registries across a reload.
 *
 * There is no registry procedure in the BFF (the docker registry procedures were removed), so the
 * accounts are kept in the browser below a versioned key, the same way `domains/topology/store.ts`
 * keeps a project's topology. A fresh browser seeds from `seedRegistries()`; from then on the saved
 * list wins, including an empty one (deleting every account must not bring the samples back).
 */

export const REGISTRY_STORAGE_VERSION = 1

export function registryStorageKey(): string {
    return `deployer:registries:v${String(REGISTRY_STORAGE_VERSION)}`
}

const TYPES: readonly RegistryType[] = ['dockerhub', 'ghcr', 'gitlab', 'quay', 'custom']
const STATUSES: readonly RegistryStatus[] = ['reachable', 'unauthorized', 'unchecked']
const CREDENTIALS: readonly Registry['credential'][] = ['valid', 'rejected', 'none']

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringOrNull(value: unknown): value is string | null {
    return value === null || typeof value === 'string'
}

function isRegistry(value: unknown): value is Registry {
    if (!isRecord(value)) return false
    return (
        typeof value.id === 'string' &&
        value.id !== '' &&
        typeof value.name === 'string' &&
        typeof value.url === 'string' &&
        typeof value.username === 'string' &&
        TYPES.includes(value.type as RegistryType) &&
        STATUSES.includes(value.status as RegistryStatus) &&
        CREDENTIALS.includes(value.credential as Registry['credential']) &&
        isStringOrNull(value.lastCheckedAt) &&
        isStringOrNull(value.lastUsedAt)
    )
}

/** The saved accounts, or null when there are none or the record cannot be trusted. */
export function parseRegistries(text: string | null): Registry[] | null {
    if (text === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(text)
    } catch {
        return null
    }
    if (!isRecord(parsed) || parsed.version !== REGISTRY_STORAGE_VERSION || !Array.isArray(parsed.rows)) return null
    // All or nothing: a list saved by an older model is re-seeded, never half-trusted.
    const rows: Registry[] = []
    for (const row of parsed.rows as unknown[]) {
        if (!isRegistry(row)) return null
        rows.push(row)
    }
    return rows
}

export const registriesStore = createStore(seedRegistries)

if (typeof window !== 'undefined') {
    try {
        const saved = parseRegistries(window.localStorage.getItem(registryStorageKey()))
        if (saved !== null) registriesStore.set(saved)
    } catch {
        // Storage can be blocked: the accounts then live for the tab only, as before.
    }
    registriesStore.subscribe(() => {
        try {
            window.localStorage.setItem(
                registryStorageKey(),
                JSON.stringify({ version: REGISTRY_STORAGE_VERSION, rows: registriesStore.get() })
            )
        } catch {
            // Full or blocked: this change is not saved, and nothing else depends on it.
        }
    })
}
