import { toDate } from '@/lib/format/date'

/**
 * The rotation deadline register (`N2`).
 *
 * One list of everything whose credential stops working on a date — API-key
 * expiry, pending-invitation expiry, session expiry, and the provider re-check
 * that a stale token forces — sorted nearest first. It answers "what breaks this
 * week" without visiting four pages.
 *
 * Every source is a list the web already reads; there is no new endpoint. The
 * builder is pure so the ordering and the bucket edges are testable with a fixed
 * clock, and so a page never has to re-implement "soon".
 *
 * ponytail: the provider re-check window is a 24 h heuristic, because the
 * provider contract exposes `checkedAt` (last check) and no token expiry. Move
 * it to a contract field when providers report one.
 */

/** How old a provider state may be before the operator should re-check it. */
export const PROVIDER_RECHECK_MS = 24 * 60 * 60 * 1000

/** A deadline closer than this is "this week" rather than "later". */
export const SOON_MS = 7 * 24 * 60 * 60 * 1000

export type DeadlineKind =
    | 'api-key'
    | 'invitation'
    | 'session'
    | 'provider-check'

export const DEADLINE_KIND_LABEL: Record<DeadlineKind, string> = {
    'api-key': 'API key',
    invitation: 'Invitation',
    session: 'Session',
    'provider-check': 'Provider check',
}

export interface DeadlineRow {
    readonly id: string
    readonly kind: DeadlineKind
    /** What the deadline belongs to, recognisable without the value. */
    readonly subject: string
    /** A non-secret identifier: a key's `dk_…` prefix, a session's short id. */
    readonly detail: string | null
    readonly at: Date
}

export interface DeadlineApiKey {
    readonly id: string
    readonly name: string
    readonly start?: string | null
    readonly expiresAt: Date | string | null
}

export interface DeadlineInvitation {
    readonly id: string
    readonly email: string
    readonly status: string
    readonly expiresAt: Date | string
}

export interface DeadlineSession {
    readonly id: string
    readonly userAgent?: string | null
    readonly expiresAt: Date | string
}

export interface DeadlineProvider {
    readonly id: string
    readonly name: string
    readonly state: { readonly checkedAt: string | null } | null
}

export interface DeadlineSources {
    readonly apiKeys?: readonly DeadlineApiKey[]
    readonly invitations?: readonly DeadlineInvitation[]
    readonly sessions?: readonly DeadlineSession[]
    readonly providers?: readonly DeadlineProvider[]
}

interface PendingRow {
    readonly id: string
    readonly kind: DeadlineKind
    readonly subject: string
    readonly detail: string | null
    readonly at: Date | null
}

/** A row without a parseable date is not a deadline: it is absent, not shown as `—`. */
function push(rows: DeadlineRow[], row: PendingRow): void {
    if (row.at === null) return
    rows.push({
        id: row.id,
        kind: row.kind,
        subject: row.subject,
        detail: row.detail,
        at: row.at,
    })
}

/** Every deadline across the sources, nearest first. */
export function buildDeadlines(sources: DeadlineSources): DeadlineRow[] {
    const rows: DeadlineRow[] = []

    for (const key of sources.apiKeys ?? []) {
        push(rows, {
            id: `api-key:${key.id}`,
            kind: 'api-key',
            subject: key.name,
            detail: key.start ?? null,
            at: toDate(key.expiresAt),
        })
    }

    for (const invitation of sources.invitations ?? []) {
        // Only a pending invitation has a live deadline; a used, expired or
        // revoked one is history.
        if (invitation.status !== 'pending') continue
        push(rows, {
            id: `invitation:${invitation.id}`,
            kind: 'invitation',
            subject: invitation.email,
            detail: null,
            at: toDate(invitation.expiresAt),
        })
    }

    for (const session of sources.sessions ?? []) {
        push(rows, {
            id: `session:${session.id}`,
            kind: 'session',
            subject: session.userAgent ?? 'Session',
            detail: session.id.slice(0, 8),
            at: toDate(session.expiresAt),
        })
    }

    for (const provider of sources.providers ?? []) {
        const checked = toDate(provider.state?.checkedAt ?? null)
        push(rows, {
            id: `provider:${provider.id}`,
            kind: 'provider-check',
            subject: provider.name,
            detail: null,
            at:
                checked === null
                    ? null
                    : new Date(checked.getTime() + PROVIDER_RECHECK_MS),
        })
    }

    return rows.sort((a, b) => a.at.getTime() - b.at.getTime())
}

export type DeadlineBucket = 'past' | 'soon' | 'later'

export const DEADLINE_BUCKET_LABEL: Record<DeadlineBucket, string> = {
    past: 'Overdue',
    soon: 'This week',
    later: 'Later',
}

/** Overdue, inside {@link SOON_MS}, or beyond it. `at` is the caller's clock. */
export function deadlineBucket(row: DeadlineRow, at: number): DeadlineBucket {
    const when = row.at.getTime()
    if (when <= at) return 'past'
    return when - at <= SOON_MS ? 'soon' : 'later'
}
