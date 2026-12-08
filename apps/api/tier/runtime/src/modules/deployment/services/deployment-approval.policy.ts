import { isRecord } from '@n0safe-labs/type-guards'

import type { DeploymentApproval } from '@deployer/runtime-contracts/modules/deployment/approval'

/**
 * PROJ-089/DEPLOY-009 — WHEN a deploy must be parked, and for how long.
 *
 * The gate used to be the project setting `requireApprovalForProduction` alone,
 * which only ever governed the production environment. The same resolution now
 * also honours the environment's own `requireApproval` flag and the group
 * setting `releases.approvals`, so a staging environment or a whole group can be
 * gated without pretending to be production.
 */
export const DEPLOYMENT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000

/**
 * A parked job is a durable queue row whose `availableAt` is this sentinel: the worker
 * claims only rows whose `availableAt` is due, so this holds the run without a second
 * status column. Approval rewrites `availableAt` to "now"; nothing else may.
 */
export const APPROVAL_JOB_HOLD_AVAILABLE_AT = '9999-12-31T23:59:59.000Z'

/** A capability a caller may hold in addition to its project role. */
export const DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY =
    'deployment:break-glass'

/** The source that asked for an approval; all that fired are reported. */
export type DeploymentApprovalSource = 'environment' | 'group' | 'project'

/** The project role a decider needs. An owner satisfies it too. */
export type DeploymentApprovalRole =
    'owner' | 'maintainer' | 'deployer' | 'member'

export type DeploymentApprovalPolicyInput = {
    /** The environment the deployment targets. */
    readonly environmentName: string
    readonly isProduction: boolean
    /** The environment row's own `requireApproval` flag, when the row was read. */
    readonly environmentRequireApproval: boolean | null | undefined
    /** The resolved `deployment.requireApprovalForProduction` flag. */
    readonly projectRequireApprovalForProduction: boolean | undefined
    /** The group/service setting `releases.approvals`. */
    readonly approvalSetting: unknown
    /** The setting `releases.approvers`: 1-10, a numeric string, or an object. */
    readonly approversSetting: unknown
}

export type DeploymentApprovalPolicy = {
    readonly required: boolean
    /** How many distinct deciders must approve; 0 when no approval is required. */
    readonly approvers: number
    readonly sources: readonly DeploymentApprovalSource[]
    readonly requiredRole: 'owner' | 'maintainer'
}

export type DeploymentBreakGlassAuditEvent = {
    readonly action: 'deployment.break_glass'
    readonly scope: 'approval' | 'freeze'
    readonly deploymentId: string | null
    readonly actorId: string | null
    readonly reason: string
    readonly at: string
}

const MIN_APPROVERS = 1
const MAX_APPROVERS = 10

function clampApprovers(value: number): number {
    return Math.min(MAX_APPROVERS, Math.max(MIN_APPROVERS, Math.trunc(value)))
}

/** A finite number or numeric string, clamped into the supported range. */
function approversFrom(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return clampApprovers(value)
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value.trim())
        return Number.isFinite(parsed) ? clampApprovers(parsed) : null
    }
    return null
}

/**
 * The number of distinct approvals a required gate needs.
 *
 * The settings column has changed shape over time: an integer, a numeric string,
 * an object (`approvers`, `count` or `requiredApprovals`) and the legacy boolean
 * `true` are all accepted. An unreadable value keeps the historical default of 1
 * rather than turning the gate off.
 */
function parseApprovers(value: unknown): number {
    if (value === true) return 1
    if (isRecord(value)) {
        return (
            approversFrom(value.approvers) ??
            approversFrom(value.count) ??
            approversFrom(value.requiredApprovals) ??
            MIN_APPROVERS
        )
    }
    return approversFrom(value) ?? MIN_APPROVERS
}

/** Whether the group/service `releases.approvals` setting turns the gate on. */
function approvalSettingRequiresApproval(value: unknown): boolean {
    if (value === true) return true
    if (typeof value === 'number') return Number.isFinite(value) && value > 0
    if (isRecord(value)) return value.required === true
    return false
}

/**
 * The one place the three approval sources are resolved.
 *
 * - The environment row's `requireApproval` gates that environment, whatever its name.
 * - The group/service `releases.approvals` setting gates any environment (`true`, a
 *   positive count, or `{ required: true }`).
 * - The legacy project flag `requireApprovalForProduction` still gates production only.
 */
export function resolveDeploymentApprovalPolicy(
    input: DeploymentApprovalPolicyInput
): DeploymentApprovalPolicy {
    const sources: DeploymentApprovalSource[] = []
    if (input.environmentRequireApproval === true) sources.push('environment')
    if (approvalSettingRequiresApproval(input.approvalSetting)) {
        sources.push('group')
    }
    if (
        input.isProduction &&
        input.projectRequireApprovalForProduction === true
    ) {
        sources.push('project')
    }
    const required = sources.length > 0
    return {
        required,
        approvers: required ? parseApprovers(input.approversSetting) : 0,
        sources,
        requiredRole: 'maintainer',
    }
}

export function requiresProductionApproval(input: {
    /** The legacy environment the attempt resolves to (`production`, `staging`, `preview`). */
    environment: string
    /** The resolved `deployment.requireApprovalForProduction` flag. */
    requireApprovalForProduction: boolean | undefined
}): boolean {
    return resolveDeploymentApprovalPolicy({
        environmentName: input.environment,
        isProduction: input.environment === 'production',
        environmentRequireApproval: undefined,
        projectRequireApprovalForProduction: input.requireApprovalForProduction,
        approvalSetting: undefined,
        approversSetting: undefined,
    }).required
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
    role: DeploymentApprovalRole | null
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

/**
 * Why a decision must be refused, or null when it may proceed. The state check
 * (already decided) comes before the permission check so a second decider learns
 * the request is settled rather than that they lack a role.
 */
export function approvalDecisionProblem(input: {
    role: DeploymentApprovalRole | null
    soleProjectMember: boolean
    isRequester: boolean
    alreadyDecided: boolean
}): string | null {
    if (input.alreadyDecided) {
        return 'This deployment approval has already been decided'
    }
    if (
        !canDecideDeploymentApproval({
            role: input.role,
            soleProjectMember: input.soleProjectMember,
            isRequester: input.isRequester,
        })
    ) {
        if (input.role !== 'owner' && input.role !== 'maintainer') {
            return 'Only a project owner or maintainer can decide a deployment approval'
        }
        return 'You cannot decide a deployment approval you requested'
    }
    return null
}

/**
 * Why the resolved approval policy can never be satisfied, or null when it can.
 *
 * `eligibleApprovers` is the number of people who may actually decide this
 * request: the project's owners/maintainers, minus the requester when
 * self-approval is forbidden (a one-person project keeps its owner). The caller
 * computes it from the membership rows it already reads; the policy stays pure.
 * A gate that can never reach its count must be refused at request time with a
 * named reason, not parked until it expires.
 */
export function approvalPolicyProblem(input: {
    readonly approvers: number
    readonly eligibleApprovers: number
    readonly soleProjectMember: boolean
}): string | null {
    if (input.approvers <= 1) return null
    if (input.soleProjectMember) {
        return `This project has one member, so ${String(input.approvers)} distinct approvers can never be satisfied; add a collaborator or lower 'Approvers required'.`
    }
    if (input.eligibleApprovers < input.approvers) {
        return `${String(input.approvers)} distinct approvals are required, but only ${String(input.eligibleApprovers)} project member(s) can decide this request; add collaborators or lower 'Approvers required'.`
    }
    return null
}

/**
 * Break glass is an explicit capability, with the project owner as the fallback
 * because a one-person project has no other person to ask.
 */
export function canUseDeploymentBreakGlass(input: {
    capability: string | null | undefined
    role: DeploymentApprovalRole | null
}): boolean {
    return (
        input.capability === DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY ||
        input.role === 'owner'
    )
}

/**
 * A plain, serialisable record of a break-glass release. It is deliberately not a
 * log call: the caller persists it with the deployment it bypassed.
 */
export function breakGlassAuditEvent(input: {
    deploymentId?: string | null
    actorId?: string | null
    scope: 'approval' | 'freeze'
    reason: string
    at: string | Date
}): DeploymentBreakGlassAuditEvent {
    return {
        action: 'deployment.break_glass',
        scope: input.scope,
        deploymentId: input.deploymentId ?? null,
        actorId: input.actorId ?? null,
        reason: input.reason,
        at: typeof input.at === 'string' ? input.at : input.at.toISOString(),
    }
}
