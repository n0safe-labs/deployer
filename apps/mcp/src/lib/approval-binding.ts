import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

/** The procedure namespace baked into identity's `approvalActionHash`. */
const ACTION_HASH_PROCEDURE = 'approval.action'

/** The exact fields identity binds an action approval to. */
export type ApprovalBinding = {
    readonly actionType: string
    readonly actionId: string
    readonly resourceHash: string
    readonly actionHash: string
}

/** A binding plus the identity approval-request id a plan created. */
export type ApprovalRequestBinding = ApprovalBinding & {
    readonly requestId: string
}

/**
 * Canonical hash binding an approval to one concrete MCP action.
 *
 * Mirrors identity's `approvalActionHash`: sha256 over the NUL-joined tuple
 * `approval.action`, actionType, actionId, resourceHash.
 */
export function approvalActionHash(
    actionType: string,
    actionId: string,
    resourceHash: string
): string {
    return sha256Hex(
        [ACTION_HASH_PROCEDURE, actionType, actionId, resourceHash].join(
            '\u0000'
        )
    )
}

/** Approval control fields are never part of the action or its hashes. */
function actionFields(
    action: Readonly<Record<string, unknown>>
): Record<string, unknown> {
    const normalized: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(action)) {
        if (key === 'approve' || key === 'planHash') continue
        normalized[key] = value
    }
    return normalized
}

/** Primary target id from the normalized action, or `runtime` when none is present. */
function actionIdFor(action: Readonly<Record<string, unknown>>): string {
    const candidate =
        action.serviceId ?? action.releaseId ?? action.releaseSetId
    return typeof candidate === 'string' && candidate.trim().length > 0
        ? candidate.trim()
        : 'runtime'
}

/**
 * The action-bound approval identity expects for one MCP tool call:
 * `actionType = mcp.<tool>`, `actionId` from the primary target, and
 * `resourceHash = sha256(canonicalJson(action))` with stable key order.
 */
export function approvalBindingFor(
    tool: string,
    action: Readonly<Record<string, unknown>>
): ApprovalBinding {
    const normalized = actionFields(action)
    const actionType = `mcp.${tool}`
    const actionId = actionIdFor(normalized)
    const resourceHash = sha256Hex(canonicalJson(normalized))
    return {
        actionType,
        actionId,
        resourceHash,
        actionHash: approvalActionHash(actionType, actionId, resourceHash),
    }
}

/** Whether two bindings name the exact same action. */
export function sameApprovalBinding(
    left: ApprovalBinding,
    right: ApprovalBinding
): boolean {
    return (
        left.actionType === right.actionType &&
        left.actionId === right.actionId &&
        left.resourceHash === right.resourceHash &&
        left.actionHash === right.actionHash
    )
}
