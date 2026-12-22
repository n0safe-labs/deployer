'use client'

import { createBrowserStore, useBrowserStore } from './browser-store'

import type { Intent } from '../overview/readiness'

/**
 * Draft services. A draft is a real service that was saved while something it needs was missing: it
 * records which requirements were unmet and what it was meant to be, and it cannot deploy until they
 * are fixed. Kept in this browser until the platform stores it (`service.state = 'draft'`), so every
 * screen that shows it says Preview. Key: `deployer:service-drafts:v1`.
 */
export const DRAFTS_KEY = 'deployer:service-drafts:v1'

export interface ServiceDraft {
    /** Requirement ids that blocked it when it was saved. */
    unmet: string[]
    /** What it was meant to be, so readiness can be asked again later. */
    intent: Intent
    /** ISO time it was saved as a draft. */
    at: string
}

export type ServiceDrafts = Record<string, ServiceDraft>

const NONE: ServiceDrafts = {}

function parseDrafts(raw: unknown): ServiceDrafts {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return NONE
    const out: ServiceDrafts = {}
    for (const [id, value] of Object.entries(raw)) {
        if (typeof value !== 'object' || value === null) continue
        const entry = value as Partial<ServiceDraft>
        if (
            !Array.isArray(entry.unmet) ||
            typeof entry.intent !== 'object' ||
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the stored JSON can hold null behind the parsed object type
            entry.intent === null ||
            typeof entry.at !== 'string'
        )
            continue
        out[id] = {
            unmet: entry.unmet.filter(
                (item): item is string => typeof item === 'string'
            ),
            intent: entry.intent,
            at: entry.at,
        }
    }
    return out
}

/** H07 legacy parser: kept so existing localStorage entries survive migration. */
export function parseLegacyServiceDrafts(raw: unknown): ServiceDrafts {
    return parseDrafts(raw)
}

export const serviceDraftsStore = createBrowserStore<ServiceDrafts>(
    DRAFTS_KEY,
    NONE,
    parseDrafts
)

/** Record a service as a draft, with what blocked it. */
export function markDraft(
    serviceId: string,
    unmet: readonly string[],
    intent: Intent
): void {
    serviceDraftsStore.update((current) => ({
        ...current,
        [serviceId]: {
            unmet: [...unmet],
            intent,
            at: new Date().toISOString(),
        },
    }))
}

/** The service is finished: it is no longer a draft. */
export function clearDraft(serviceId: string): void {
    serviceDraftsStore.update((current) => {
        if (!(serviceId in current)) return current
        return Object.fromEntries(
            Object.entries(current).filter(([id]) => id !== serviceId)
        )
    })
}

export function useServiceDrafts(): ServiceDrafts {
    return useBrowserStore(serviceDraftsStore)
}

/** The draft record of one service, or null when it is a normal service. */
export function useServiceDraft(serviceId: string): ServiceDraft | null {
    return useServiceDrafts()[serviceId] ?? null
}
