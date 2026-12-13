/**
 * The saved release policy's rollback switch, read at deployment execution.
 *
 * `releases.rollback` is a service setting mirrored from the release policy
 * (feature 1). The queue worker is the deploy path, so a rollback job must obey
 * it there too — not only in the editor that wrote it.
 *
 * Pure: the worker supplies the resolved setting and this decides.
 */

export type ReleaseRollbackGateDecision =
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: string }

const ALLOWED: ReleaseRollbackGateDecision = { allowed: true }

const DISABLED_REASON =
    'The saved release policy disables rollbacks; re-enable rollback in the service release policy before retrying.'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A non-rollback job is outside this gate. A rollback is refused only when the
 * resolved `releases.rollback` setting is an object with `enabled: false`; an
 * absent or malformed setting leaves the existing behaviour (allowed), because
 * the release policy's own schema is the writer that guarantees the shape.
 */
export function evaluateReleaseRollbackGate(input: {
    readonly jobType: string
    readonly settings: Record<string, unknown> | null | undefined
}): ReleaseRollbackGateDecision {
    if (input.jobType !== 'rollback') return ALLOWED
    const policy = input.settings?.['releases.rollback']
    if (isRecord(policy) && policy.enabled === false) {
        return { allowed: false, reason: DISABLED_REASON }
    }
    return ALLOWED
}
