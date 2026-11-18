import type { DeploymentApproval } from '@deployer/runtime-contracts/modules/deployment/approval'

/**
 * PROJ-089/DEPLOY-009 — WHEN a production deploy must be parked, and for how long.
 *
 * The gate is the project setting `requireApprovalForProduction`, resolved into the
 * deployment's effective config. It only ever governs the production environment: a
 * preview, staging or ephemeral target keeps its normal flow.
 */
export const DEPLOYMENT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000

/**
 * A parked job is a durable queue row whose `availableAt` is this sentinel: the worker
 * claims only rows whose `availableAt` is due, so this holds the run without a second
 * status column. Approval rewrites `availableAt` to "now"; nothing else may.
 */
export const APPROVAL_JOB_HOLD_AVAILABLE_AT = '9999-12-31T23:59:59.000Z'

export function requiresProductionApproval(input: {
    /** The legacy environment the attempt resolves to (`production`, `staging`, `preview`). */
    environment: string
    /** The resolved `deployment.requireApprovalForProduction` flag. */
    requireApprovalForProduction: boolean | undefined
}): boolean {
    return (
        input.environment === 'production' &&
        input.requireApprovalForProduction === true
    )
}

/** An approval can be decided only before its deadline. */
export function isApprovalExpired(
    approval: Pick<DeploymentApproval, 'status' | 'expiresAt'>,
    now: Date = new Date()
): boolean {
    if (approval.status === 'expired') return true
    if (approval.status !== 'pending') return false
    return new Date(approval.expiresAt).getTime() <= now.getTime()
}

/** The deadline a newly parked attempt gets. */
export function approvalExpiryFrom(
    now: Date = new Date(),
    ttlMs: number = DEPLOYMENT_APPROVAL_TTL_MS
): Date {
    return new Date(now.getTime() + ttlMs)
}

/**
 * Who may decide a request, given the project role the caller resolved to.
 * A deployer or member can request a production deploy but never approve one.
 */
export function canDecideDeploymentApproval(input: {
    role: 'owner' | 'maintainer' | 'deployer' | 'member' | null
    /** True only when the caller is the project's sole member (owner, no collaborators). */
    soleProjectMember: boolean
    /** The caller triggered this attempt. */
    isRequester: boolean
}): boolean {
    const role = input.role
    if (role !== 'owner' && role !== 'maintainer') return false
    // No self-approval: the point of the gate is a second person. A one-person
    // project has no second person, so its owner is the documented exception.
    if (input.isRequester && !input.soleProjectMember) return false
    return true
}
