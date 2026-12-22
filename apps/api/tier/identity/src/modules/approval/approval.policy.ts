import type { Permission } from '@deployer/auth/authz'

/**
 * Which actions may be done by PROXY — one person asks, another consents (`SEC-069`, `SEC-072`).
 *
 * This is the policy table the guard reads. It is data on purpose: adding a second protected action is one entry, not an
 * `if` in a service, and an action that is not listed is NOT approvable — asking for one is refused rather than left to
 * rot in a queue nobody can legally satisfy.
 *
 * `requiredApprovals` is per action, not per installation: a two-person rule is expressed where the risk is, and solo
 * installs degrade it (`DEC-AUTH-16`) by leaving the entry out until a second administrator exists.
 */
export interface ApprovalPolicy {
    /** The capability the requester lacks and wants exercised. */
    readonly permission: Permission
    /** Distinct people who must say yes. 1 = a second pair of eyes; 2 = two besides the requester. */
    readonly requiredApprovals: number
    /** The longest an approval stays valid. A request may ask for less; it may not ask for more. */
    readonly ttlSec: number
    /**
     * Whether holding `permission` already lets the actor perform the action without an approval.
     * Legacy permission-only policies default to `true`; high-risk action bindings may set `false`
     * so even a capable actor needs a second person.
     */
    readonly allowCapableBypass?: boolean
}

/** A policy keyed by a concrete high-risk `actionType` an approval is bound to. */
export interface ApprovalActionPolicy extends ApprovalPolicy {
    readonly actionType: string
}

/**
 * The protected actions.
 *
 * Deliberately short: an approval is friction, and friction on everything is friction on nothing. Each entry is a
 * DESTRUCTIVE action whose damage is not undone by a retry.
 */
export const APPROVAL_POLICIES: readonly ApprovalPolicy[] = [
    // Deleting an account destroys its data and cannot be reversed.
    { permission: 'user:delete', requiredApprovals: 1, ttlSec: 3_600 },
    // Deleting a project takes every service, environment and deployment under it.
    { permission: 'project:delete', requiredApprovals: 1, ttlSec: 3_600 },
    // Deploying to production puts unreviewed code in front of users.
    { permission: 'deployment:create', requiredApprovals: 1, ttlSec: 3_600 },
    // A shell in a container is a shell next to production data.
    { permission: 'container:exec', requiredApprovals: 1, ttlSec: 3_600 },
]

/**
 * Concrete high-risk actions that require an action-bound approval.
 *
 * Keyed by `actionType`; the canonical `actionHash` is derived from `(actionType, actionId,
 * resourceHash)` so approving one target cannot be replayed for another. Policies that affect
 * enterprise access or mint machine credentials refuse capable-actor bypass: even an owner/admin
 * must have a second person consume the approval. Lower-risk revocation actions keep the
 * capability bypass so an operator can cut off a leaked credential immediately.
 */
export const APPROVAL_ACTION_POLICIES: Readonly<
    Record<string, ApprovalActionPolicy>
> = {
    // Granting/removing an organization role binding changes tenant access; no bypass.
    'organization.role_binding.grant': {
        actionType: 'organization.role_binding.grant',
        permission: 'role:assign',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'organization.role_binding.revoke': {
        actionType: 'organization.role_binding.revoke',
        permission: 'role:assign',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    // Minting or rotating a machine credential is privileged; a capable actor still needs consent.
    'service-account.token.mint': {
        actionType: 'service-account.token.mint',
        permission: 'token:create',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'service-account.token.rotate': {
        actionType: 'service-account.token.rotate',
        permission: 'token:create',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    // Revocation may bypass with the capability so a leak can be stopped urgently.
    'service-account.token.revoke': {
        actionType: 'service-account.token.revoke',
        permission: 'token:revoke',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: true,
    },
    'service-account.revoke': {
        actionType: 'service-account.revoke',
        permission: 'token:revoke',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: true,
    },
    'api_key.revoke': {
        actionType: 'api_key.revoke',
        permission: 'token:revoke',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: true,
    },
    // The existing account-delete guard, usable through the action-bound API as well.
    'user.delete': {
        actionType: 'user.delete',
        permission: 'user:delete',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: true,
    },
    // Elevation grants and break-glass bypasses mint or exercise privilege; no capable bypass.
    'access.elevation.grant': {
        actionType: 'access.elevation.grant',
        permission: 'role:assign',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'access.break_glass': {
        actionType: 'access.break_glass',
        permission: 'deployment:break-glass',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    // MCP writes are model-initiated: no model self-approval and no capable bypass. A different
    // human must approve the exact action hash in the dashboard; the MCP server has no decide tool.
    'mcp.deployments.trigger': {
        actionType: 'mcp.deployments.trigger',
        permission: 'deployment:create',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.deployments.rollback': {
        actionType: 'mcp.deployments.rollback',
        permission: 'deployment:rollback',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.deployments.scale': {
        actionType: 'mcp.deployments.scale',
        permission: 'service:update',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.deployments.cancel': {
        actionType: 'mcp.deployments.cancel',
        permission: 'deployment:cancel',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.deployments.retry': {
        actionType: 'mcp.deployments.retry',
        permission: 'deployment:create',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.deployments.promote': {
        actionType: 'mcp.deployments.promote',
        permission: 'deployment:promote',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.releaseSets.create': {
        actionType: 'mcp.releaseSets.create',
        permission: 'deployment:create',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.releaseSets.rollback': {
        actionType: 'mcp.releaseSets.rollback',
        permission: 'deployment:rollback',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'mcp.runtime.call': {
        actionType: 'mcp.runtime.call',
        permission: 'container:exec',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    // Runtime-app supervised child workloads: creation and exec are high-risk container actions.
    'processes.create': {
        actionType: 'processes.create',
        permission: 'container:write',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'processes.exec': {
        actionType: 'processes.exec',
        permission: 'container:exec',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
}

const BY_PERMISSION = new Map<string, ApprovalPolicy>(
    APPROVAL_POLICIES.map((policy) => [policy.permission, policy])
)

/** The policy for an action, or `null` when it cannot be approved at all. */
export function approvalPolicyFor(permission: string): ApprovalPolicy | null {
    return BY_PERMISSION.get(permission) ?? null
}

/** The action-bound policy for `actionType`, or `null` when it is not a protected action. */
export function approvalActionPolicyFor(
    actionType: string
): ApprovalActionPolicy | null {
    return Object.prototype.hasOwnProperty.call(
        APPROVAL_ACTION_POLICIES,
        actionType
    )
        ? (APPROVAL_ACTION_POLICIES[actionType] ?? null)
        : null
}
