'use client'

import type { SetupInitializeInput } from '@deployer/contracts-entities'

/**
 * The install draft this tab holds, and the completion report's only source for
 * the admin email (the server stores a hashed credential and a `hasUsers` flag,
 * never the address).
 *
 * It is written when the wizard fires its trigger — the one moment the whole
 * choice set is in hand — and it holds NO SECRET: the admin password, the DB
 * password, the join token and the setup claim are dropped on the way in. The
 * setup host writes the same shape to the same key for its own screen; the two
 * apps are separate origins, so each has its own tab-local copy.
 */
const STORAGE_KEY = 'deployer.setup.draft'

export interface SetupDraft {
    savedAt: string
    strategy: 'local' | 'remote'
    adminName?: string
    adminEmail?: string
    database?: { mode: 'managed' | 'existing'; host: string; database: string }
    cluster?: { mode: 'create' | 'join'; policy: string }
    managedWeb?: 'managed' | 'api-only'
}

/** The non-secret projection of a trigger payload. */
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
            draft.cluster = { mode: 'create', policy: input.swarm.policy }
        }
    } else if (input.swarm) {
        draft.cluster = { mode: 'join', policy: input.swarm.policy }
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

export function saveSetupDraft(input: SetupInitializeInput): void {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(toSetupDraft(input)))
    } catch {
        // Private mode / quota: the install continues, the report lacks the email.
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
