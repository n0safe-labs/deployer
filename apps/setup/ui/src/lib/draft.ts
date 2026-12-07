import { emptyDraft } from './machine'

import type { Dashboard, DatabaseMode, Draft, Mode, Policy } from './machine'

/**
 * The install draft, as this tab holds it.
 *
 * The draft survives a reload/crash, but it is DELIBERATELY NOT the request:
 * `saveSetupDraft` drops every secret on the way in — the admin password, the
 * database URL (which contains its password) and the join token never reach
 * storage. A reload re-prompts for them; that is the point.
 */
const STORAGE_KEY = 'deployer.setup.draft'

export interface SetupDraft {
    /** ISO timestamp of the last write — the screen says when, not "just now". */
    savedAt: string
    mode: Mode | null
    policy: Policy
    advertiseAddr: string
    databaseMode: DatabaseMode
    dashboard: Dashboard
    username: string
    email: string
}

/** The non-secret projection of a draft. Pure, so redaction is testable. */
export function toSetupDraft(
    draft: Draft,
    savedAt: string = new Date().toISOString()
): SetupDraft {
    return {
        savedAt,
        mode: draft.mode,
        policy: draft.policy,
        advertiseAddr: draft.advertiseAddr,
        databaseMode: draft.database.mode,
        dashboard: draft.dashboard,
        username: draft.account.username,
        email: draft.account.email,
    }
}

/** Keep the draft for a reload. A failed write is not worth failing setup for. */
export function saveSetupDraft(draft: Draft): void {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(toSetupDraft(draft)))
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
        if (
            draft.mode !== null &&
            draft.mode !== 'local' &&
            draft.mode !== 'remote'
        ) {
            return null
        }
        if (
            draft.policy !== 'auto' &&
            draft.policy !== 'manager' &&
            draft.policy !== 'worker'
        ) {
            return null
        }
        if (
            draft.databaseMode !== 'managed' &&
            draft.databaseMode !== 'existing'
        ) {
            return null
        }
        if (draft.dashboard !== 'managed' && draft.dashboard !== 'api-only') {
            return null
        }
        return draft as SetupDraft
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

/** Storage is untrusted: a missing text field reads as empty, never as undefined. */
function textOrEmpty(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

/** A starting draft from what was saved. Passwords and tokens are never saved. */
export function draftFromSaved(saved: SetupDraft | null): Draft {
    const draft = emptyDraft()
    if (saved === null) return draft
    draft.mode = saved.mode
    draft.policy = saved.policy
    draft.advertiseAddr = textOrEmpty(saved.advertiseAddr)
    draft.database = { mode: saved.databaseMode, url: '' }
    draft.dashboard = saved.dashboard
    draft.account.username = textOrEmpty(saved.username)
    draft.account.email = textOrEmpty(saved.email)
    return draft
}

/**
 * A draft restored from the engine's non-secret configuration (a different tab,
 * or a reload after the local draft was lost). Unknown shapes are ignored
 * rather than guessed.
 */
export function draftFromConfiguration(
    configuration: Record<string, unknown>
): Draft | null {
    const strategy = configuration.strategy
    if (strategy !== 'local' && strategy !== 'remote') return null
    const draft = emptyDraft()
    draft.mode = strategy
    draft.policy = strategy === 'remote' ? 'worker' : 'auto'

    const swarm = configuration.swarm
    if (typeof swarm === 'object' && swarm !== null) {
        const policy = (swarm as { policy?: unknown }).policy
        if (policy === 'auto' || policy === 'manager' || policy === 'worker') {
            draft.policy = policy
        }
        const advertiseAddr = (swarm as { advertiseAddr?: unknown })
            .advertiseAddr
        if (typeof advertiseAddr === 'string')
            draft.advertiseAddr = advertiseAddr
    }

    const admin = configuration.admin
    if (typeof admin === 'object' && admin !== null) {
        const name = (admin as { name?: unknown }).name
        const email = (admin as { email?: unknown }).email
        if (typeof name === 'string') draft.account.username = name
        if (typeof email === 'string') draft.account.email = email
    }

    const database = configuration.database
    if (typeof database === 'object' && database !== null) {
        const mode = (database as { mode?: unknown }).mode
        if (mode === 'managed' || mode === 'existing') {
            draft.database.mode = mode
        }
    }

    const managedWeb = configuration.managedWeb
    if (managedWeb === 'managed' || managedWeb === 'api-only') {
        draft.dashboard = managedWeb
    }

    return draft
}
