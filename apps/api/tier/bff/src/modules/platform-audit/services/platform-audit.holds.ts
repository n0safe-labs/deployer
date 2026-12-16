import type { LegalHoldScope } from '@deployer/schema/global/platform/retention'

/**
 * The legal-hold predicate, as a pure function.
 *
 * ── WHY THIS EXISTS IN ADDITION TO THE SQL ──────────────────────────────────
 * The prune predicate runs in SQL (`NOT EXISTS` against active holds) because
 * it must decide a whole prefix in one transaction. This function is the same
 * rule spelled where a test can exercise every selector, window edge and
 * released-hold case without a database. The two must stay in lockstep; the
 * SQL carries the same comparisons in the same order, and the spec names the
 * selector that would diverge.
 *
 * ── NULL MEANS "ANY" ────────────────────────────────────────────────────────
 * Every selector is nullable by design: an actor hold covers every event that
 * actor caused, a resource hold every event about a resource, and a window
 * narrows either. A NULL field never narrows. The database CHECK requires at
 * least one subject selector, so "every event in the scope" is only reachable
 * by naming a subject and leaving the rest blank.
 */

/** The narrowed fields a hold carries, structural so a spec needs no database. */
export type LegalHoldWindow = {
    readonly scope: LegalHoldScope
    readonly status: 'pending' | 'active' | 'rejected' | 'released'
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly windowFrom: Date | string | null
    readonly windowTo: Date | string | null
    readonly releasedAt: Date | string | null
}

/** The fields an event contributes to the match. */
export type HoldableAuditEvent = {
    readonly scope: LegalHoldScope
    readonly actorUserId: string | null
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly occurredAt: Date | string
}

function instantOf(value: Date | string): number {
    return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

/**
 * Only an approved, unreleased hold matches. Pending requests protect nothing
 * until a second administrator approves them; rejected and released holds never
 * match again. A legacy row without `status` is treated as not active.
 */
export function legalHoldIsActive(hold: LegalHoldWindow): boolean {
    return hold.status === 'active' && hold.releasedAt === null
}

/**
 * True when the hold covers the event.
 *
 * The window is INCLUSIVE at both ends (`from <= occurredAt <= to`), and a
 * released hold never matches. Scope is checked first: a platform-audit hold
 * must not block auth-audit pruning.
 */
export function holdCoversEvent(
    hold: LegalHoldWindow,
    event: HoldableAuditEvent
): boolean {
    if (!legalHoldIsActive(hold)) return false
    if (hold.scope !== event.scope) return false
    if (hold.actorUserId !== null && hold.actorUserId !== event.actorUserId) {
        return false
    }
    if (
        hold.resourceType !== null &&
        hold.resourceType !== event.resourceType
    ) {
        return false
    }
    if (hold.resourceId !== null && hold.resourceId !== event.resourceId) {
        return false
    }
    if (hold.projectId !== null && hold.projectId !== event.projectId) {
        return false
    }

    const at = instantOf(event.occurredAt)
    if (hold.windowFrom !== null && at < instantOf(hold.windowFrom))
        return false
    if (hold.windowTo !== null && at > instantOf(hold.windowTo)) return false
    return true
}

/**
 * A hold must name at least one subject: an actor, a resource id or a project.
 *
 * `resourceType` alone is not enough to identify anything, so it never satisfies
 * this check on its own.
 */
export function hasLegalHoldSubject(input: {
    readonly actorUserId?: string | null | undefined
    readonly resourceType?: string | null | undefined
    readonly resourceId?: string | null | undefined
    readonly projectId?: string | null | undefined
}): boolean {
    const present = (value: string | null | undefined): boolean =>
        value !== undefined && value !== null && value.trim() !== ''
    return (
        present(input.actorUserId) ||
        present(input.resourceId) ||
        present(input.projectId)
    )
}

/** Inclusive window order; an absent end is unbounded rather than an error. */
export function legalHoldWindowIsOrdered(input: {
    readonly windowFrom?: Date | string | null | undefined
    readonly windowTo?: Date | string | null | undefined
}): boolean {
    if (
        input.windowFrom === undefined ||
        input.windowFrom === null ||
        input.windowTo === undefined ||
        input.windowTo === null
    ) {
        return true
    }
    return instantOf(input.windowTo) >= instantOf(input.windowFrom)
}
