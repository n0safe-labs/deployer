import type { MaintenanceDeploymentDecision } from './maintenance-rules/maintenance-rules'

/**
 * The release guard's combined answer.
 *
 * A release can be held by a recurring freeze window (the operator's release
 * calendar) or by a maintenance window (work that makes a deploy unsafe). The two
 * are different rows with different owners, so neither can overwrite the other:
 * this pure function merges them with one rule — block beats queue, and among the
 * same decision the LATEST close wins so a release cannot land inside the second
 * hold.
 *
 * B3 (the deployment policy) consumes this instead of re-implementing the merge.
 */

export type ReleaseGuardSource = 'freeze' | 'maintenance'

export type ReleaseGuardDecision = {
    readonly decision: 'allow' | 'block' | 'queue'
    readonly source: ReleaseGuardSource | null
    /** ISO instant the hold closes; null for an unbounded hold. */
    readonly until: string | null
    readonly reason: string | null
    /** The window/policy name, when one made the decision. */
    readonly label: string | null
}

export type ReleaseGuardInput = {
    readonly decision: 'allow' | 'block' | 'queue'
    readonly until?: string | null | undefined
    readonly reason?: string | null | undefined
    readonly label?: string | null | undefined
}

const rank = { allow: 0, queue: 1, block: 2 } as const

function fromFreeze(input: ReleaseGuardInput): ReleaseGuardDecision {
    return {
        decision: input.decision,
        source: input.decision === 'allow' ? null : 'freeze',
        until: input.until ?? null,
        reason: input.reason ?? null,
        label: input.label ?? null,
    }
}

function fromMaintenance(
    decision: MaintenanceDeploymentDecision
): ReleaseGuardDecision {
    return {
        decision: decision.decision,
        source: decision.decision === 'allow' ? null : 'maintenance',
        until: decision.until,
        reason: decision.reason,
        label: decision.window?.name ?? null,
    }
}

const later = (left: string | null, right: string | null): string | null => {
    if (left === null) return right
    if (right === null) return left
    return Date.parse(right) > Date.parse(left) ? right : left
}

const ALLOW: ReleaseGuardDecision = {
    decision: 'allow',
    source: null,
    until: null,
    reason: null,
    label: null,
}

/**
 * Merge the release-calendar decision with the maintenance decision.
 *
 * A `block` from either source is a block. When both sources agree on the action,
 * the one closing later is the answer; when only one holds, it is the answer. An
 * allow from one source never cancels a hold from the other.
 */
export function mergeReleaseGuards(input: {
    readonly freeze: ReleaseGuardInput | null
    readonly maintenance: MaintenanceDeploymentDecision | null
}): ReleaseGuardDecision {
    const freeze = input.freeze === null ? null : fromFreeze(input.freeze)
    const maintenance =
        input.maintenance === null ? null : fromMaintenance(input.maintenance)

    if (freeze === null) return maintenance ?? ALLOW
    if (maintenance === null) return freeze

    if (rank[maintenance.decision] > rank[freeze.decision]) return maintenance
    if (rank[freeze.decision] > rank[maintenance.decision]) return freeze

    if (freeze.decision === 'allow') return ALLOW

    // Same action: keep the hold that closes last, so the release does not land
    // inside the other window.
    const chosenUntil = later(freeze.until, maintenance.until)
    return chosenUntil === maintenance.until ? maintenance : freeze
}
