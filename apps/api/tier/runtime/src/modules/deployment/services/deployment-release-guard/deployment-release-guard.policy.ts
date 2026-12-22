import {
    mergeReleaseGuards,
    type MaintenanceDeploymentDecision,
    type ReleaseGuardDecision,
    type ReleaseGuardSource,
} from '@deployer/shared/core/modules/notifications/index'

import type { DeploymentRefusalCode } from '../../../../core/runtime.errors'
import type { DeploymentBreakGlassAuditEvent } from '../deployment-approval/deployment-approval.policy'
import type { FreezePolicyDecision } from '../deployment-freeze/deployment-freeze.policy'

/**
 * The two release holds, merged for one deployment attempt.
 *
 * Freeze windows are the operator's release calendar; maintenance windows are
 * work that makes a deploy unsafe. They have separate owners and separate rows,
 * so neither may overwrite the other: `mergeReleaseGuards` is the one rule
 * (block beats queue; among the same action the latest close wins). This module
 * only keeps the freeze-side details the row and audit need — the refusal code,
 * the freeze window and a break-glass audit event — attached to the merged
 * answer.
 */

export type DeploymentReleaseGuard = {
    readonly decision: ReleaseGuardDecision['decision']
    readonly source: ReleaseGuardSource | null
    /** ISO instant the hold closes; null for an unbounded hold. */
    readonly until: string | null
    readonly reason: string | null
    /** The window name that made the decision. */
    readonly label: string | null
    /** The code a `block` refuses with; always present, only read for a block. */
    readonly code: DeploymentRefusalCode
    /** Present only when break glass bypassed a freeze window. */
    readonly auditEvent?: DeploymentBreakGlassAuditEvent
}

/**
 * Decide one attempt from its freeze decision and its maintenance decision.
 *
 * `maintenance` is null when the runtime has no maintenance store configured
 * (specs, a stripped process). The freeze decision is passed AFTER break glass
 * was applied, so a bypassed freeze cannot re-block through the merge.
 */
export function evaluateDeploymentReleaseGuard(input: {
    readonly freeze: FreezePolicyDecision
    readonly maintenance: MaintenanceDeploymentDecision | null
}): DeploymentReleaseGuard {
    const merged = mergeReleaseGuards({
        freeze: {
            decision: input.freeze.decision,
            until: input.freeze.until ?? null,
            reason: input.freeze.reason ?? null,
            label: input.freeze.window?.name ?? null,
        },
        maintenance: input.maintenance,
    })

    return {
        decision: merged.decision,
        source: merged.source,
        until: merged.until,
        reason: merged.reason,
        label: merged.label,
        code:
            merged.source === 'maintenance'
                ? 'maintenance_window'
                : (input.freeze.code ?? 'freeze_window'),
        ...(input.freeze.auditEvent === undefined
            ? {}
            : { auditEvent: input.freeze.auditEvent }),
    }
}

/**
 * The row/queue metadata for a guard. An `allow` adds nothing: a row without a
 * guard record is the normal, unheld release.
 */
export function releaseGuardMetadata(
    guard: DeploymentReleaseGuard
): Record<string, unknown> {
    if (guard.decision === 'allow') return {}
    return {
        releaseGuard: {
            decision: guard.decision,
            source: guard.source,
            until: guard.until,
            reason: guard.reason,
            label: guard.label,
        },
    }
}
