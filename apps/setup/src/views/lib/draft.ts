'use client'

import type { SetupInitializeInput } from '@deployer/contracts-entities'

/**
 * The install draft, as this tab holds it.
 *
 * WHY: setup is a five-screen form with one destructive step at the end, and a
 * reload used to lose every answer. The draft survives a reload/crash, but it is
 * DELIBERATELY NOT the request: `saveSetupDraft` derives it from the payload the
 * wizard is about to send, and drops every secret on the way in — the admin
 * password, the DB password, the join token and the setup claim never reach
 * storage. A reload re-prompts for the password; that is the point.
 */
const STORAGE_KEY = 'deployer.setup.draft'

export interface SetupDraft {
    /** ISO timestamp of the last write — the screen says when, not "just now". */
    savedAt: string
    strategy: 'local' | 'remote'
    adminName?: string
    adminEmail?: string
    /** Host + database only: no user, no password. */
    database?: {
        mode: 'managed' | 'existing'
        host: string
        database: string
    }
    cluster?: {
        mode: 'create' | 'join'
        policy: string
        advertiseAddr: string | null
        joinAddrs: string[]
    }
    managedWeb?: 'managed' | 'api-only'
}

/**
 * The non-secret projection of a trigger payload.
 *
 * Pure so the redaction is testable without a browser: this function is the one
 * place that decides what may be written to `sessionStorage`, and getting it
 * wrong persists a password in a tab that outlives the install.
 */
export function toSetupDraft(
    input: SetupInitializeInput,
    savedAt: string = new Date().toISOString()
): SetupDraft {
    const draft: SetupDraft = { savedAt, strategy: input.strategy }

    if (input.strategy === 'local') {
        draft.adminName = input.name
        draft.adminEmail = input.email
        draft.database = {
            mode:
                input.existingDatabaseUrl === undefined
                    ? 'managed'
                    : 'existing',
            ...describeDatabase(input.existingDatabaseUrl),
        }
        if (input.swarm) {
            draft.cluster = {
                mode: 'create',
                policy: input.swarm.policy,
                advertiseAddr: input.swarm.advertiseAddr ?? null,
                joinAddrs: [],
            }
        }
    } else if (input.swarm) {
        // A joining node brings no credentials to resume with, only a role: the
        // token is a secret and stays in memory.
        draft.cluster = {
            mode: 'join',
            policy: input.swarm.policy,
            advertiseAddr: null,
            joinAddrs: [],
        }
    }

    if (input.managedWeb !== undefined) draft.managedWeb = input.managedWeb

    return draft
}

/** `host` + `database` from a URL, with credentials and query string dropped. */
function describeDatabase(url: string | undefined): {
    host: string
    database: string
} {
    if (url === undefined || url.trim().length === 0) {
        return { host: 'managed', database: '' }
    }
    try {
        const parsed = new URL(url)
        return {
            host: parsed.host,
            database: parsed.pathname.replace(/^\//, ''),
        }
    } catch {
        return { host: 'unparseable', database: '' }
    }
}

/** Keep the draft for a reload. A failed write is not worth failing setup for. */
export function saveSetupDraft(input: SetupInitializeInput): void {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(toSetupDraft(input)))
    } catch {
        // Private mode / quota. The install continues; only resume is lost.
    }
}

export function readSetupDraft(): SetupDraft | null {
    if (typeof window === 'undefined') return null
    try {
        const raw = sessionStorage.getItem(STORAGE_KEY)
        if (raw === null) return null
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null) return null
        const draft = parsed as Partial<SetupDraft>
        return draft.strategy === 'local' || draft.strategy === 'remote'
            ? (draft as SetupDraft)
            : null
    } catch {
        return null
    }
}

export function clearSetupDraft(): void {
    try {
        sessionStorage.removeItem(STORAGE_KEY)
    } catch {
        // Nothing to do: the draft was never readable either.
    }
}
