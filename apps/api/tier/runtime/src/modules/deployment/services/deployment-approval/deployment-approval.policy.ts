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
    /**
     * Optional per-environment approver configuration, keyed by environment
     * name/slug. Either an allow-list, or `{ approvers, allowList }`.
     */
    readonly environmentApproversSetting?: unknown
    /**
     * Delegated approvals: `{ delegateUserId: approverUserId | approverUserIds[] }`.
     * A delegate may decide where the delegator could, except their own request.
     */
    readonly delegationsSetting?: unknown
}

export type DeploymentApprovalPolicy = {
    readonly required: boolean
    /** How many distinct deciders must approve; 0 when no approval is required. */
    readonly approvers: number
    readonly sources: readonly DeploymentApprovalSource[]
    readonly requiredRole: 'owner' | 'maintainer'
    /**
     * The resolved per-environment allow-list. Empty means "any eligible role",
     * which is the historical rule; a non-empty list narrows it to those users.
     */
    readonly allowList: readonly string[]
    /** `delegateUserId → approverUserIds`; resolved from the same settings. */
    readonly delegations: Readonly<Record<string, readonly string[]>>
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

/**
 * The settings column stores a parsed value or, when written through a text
 * control, its JSON string. Accept both: an unparseable string is kept as-is so
 * the caller's "unknown shape" fallback still applies.
 */
function jsonSetting(value: unknown): unknown {
    if (typeof value !== 'string') return value
    const trimmed = value.trim()
    if (
        trimmed === '' ||
        (!trimmed.startsWith('{') && !trimmed.startsWith('['))
    ) {
        return value
    }
    try {
        return JSON.parse(trimmed)
    } catch {
        return value
    }
}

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

function stringIds(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return [
        ...new Set(
            value.filter(
                (entry): entry is string =>
                    typeof entry === 'string' && entry.trim().length > 0
            )
        ),
    ]
}

/** The per-environment slice of an approver setting, by name or slug. */
function environmentSettingOf(
    value: unknown,
    environmentName: string
): unknown {
    value = jsonSetting(value)
    if (!isRecord(value)) return undefined
    if (value[environmentName] !== undefined) return value[environmentName]
    const environments = value.environments
    if (!isRecord(environments)) return undefined
    return environments[environmentName]
}

/** An allow-list from a bare array or an object's `allowList`/`approvers` list. */
function allowListOf(value: unknown): string[] {
    value = jsonSetting(value)
    if (Array.isArray(value)) return stringIds(value)
    if (!isRecord(value)) return []
    return [
        ...stringIds(value.allowList),
        ...stringIds(value.approvers),
        ...stringIds(value.users),
    ]
}

/** The approver count a per-environment value may override, when it names one. */
function environmentApproversOf(value: unknown): number | null {
    if (isRecord(value)) {
        return (
            approversFrom(value.approvers) ??
            approversFrom(value.count) ??
            approversFrom(value.requiredApprovals)
        )
    }
    return approversFrom(value)
}

function resolveAllowList(input: {
    environmentName: string
    approversSetting: unknown
    environmentApproversSetting: unknown
}): readonly string[] {
    const perEnvironment = environmentSettingOf(
        input.environmentApproversSetting,
        input.environmentName
    )
    const fromSetting = [
        ...allowListOf(perEnvironment),
        ...allowListOf(
            environmentSettingOf(input.approversSetting, input.environmentName)
        ),
        ...allowListOf(input.environmentApproversSetting),
        ...allowListOf(input.approversSetting),
    ]
    return [...new Set(fromSetting)]
}

/**
 * Delegations are `{ delegate: approver | approver[] }`. Both directions are
 * common in an operator's head, so an explicit `delegatedBy`/`delegates` key is
 * also accepted; the map is normalised to `delegate → approvers`.
 */
function resolveDelegations(
    value: unknown
): Readonly<Record<string, readonly string[]>> {
    value = jsonSetting(value)
    if (!isRecord(value)) return {}
    const out: Record<string, string[]> = {}
    for (const [key, raw] of Object.entries(value)) {
        const ids =
            typeof raw === 'string' && raw.trim().length > 0
                ? [raw.trim()]
                : stringIds(raw)
        if (ids.length === 0) continue
        out[key] = [...new Set([...(out[key] ?? []), ...ids])]
    }
    return out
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
    const perEnvironmentApprovers =
        environmentApproversOf(
            environmentSettingOf(
                input.environmentApproversSetting,
                input.environmentName
            )
        ) ??
        environmentApproversOf(
            environmentSettingOf(input.approversSetting, input.environmentName)
        )
    return {
        required,
        approvers: required
            ? (perEnvironmentApprovers ??
              parseApprovers(input.approversSetting))
            : 0,
        sources,
        requiredRole: 'maintainer',
        allowList: resolveAllowList({
            environmentName: input.environmentName,
            approversSetting: input.approversSetting,
            environmentApproversSetting: input.environmentApproversSetting,
        }),
        delegations: resolveDelegations(input.delegationsSetting),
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
    /** The resolved per-environment allow-list; empty means any eligible role. */
    allowList?: readonly string[] | undefined
    /** `delegateUserId → approverUserIds`. */
    delegations?: Readonly<Record<string, readonly string[]>> | undefined
    /** The caller, when the allow-list or a delegation must be resolved. */
    userId?: string | null | undefined
}): boolean {
    const role = input.role
    const allowList = input.allowList ?? []
    const delegatedFrom = input.userId
        ? (input.delegations?.[input.userId] ?? [])
        : []
    const hasRole = role === 'owner' || role === 'maintainer'
    const delegated =
        delegatedFrom.length > 0 &&
        (allowList.length === 0 ||
            delegatedFrom.some((approver) => allowList.includes(approver)))
    // An allow-list narrows the eligible population; a delegation can carry a
    // named approver's authority to someone who is not a project owner.
    if (!hasRole && !delegated) return false
    if (
        allowList.length > 0 &&
        !delegated &&
        (input.userId === null ||
            input.userId === undefined ||
            !allowList.includes(input.userId))
    ) {
        return false
    }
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
    allowList?: readonly string[] | undefined
    delegations?: Readonly<Record<string, readonly string[]>> | undefined
    userId?: string | null | undefined
}): string | null {
    if (input.alreadyDecided) {
        return 'This deployment approval has already been decided'
    }
    if (
        !canDecideDeploymentApproval({
            role: input.role,
            soleProjectMember: input.soleProjectMember,
            isRequester: input.isRequester,
            allowList: input.allowList,
            delegations: input.delegations,
            userId: input.userId,
        })
    ) {
        const allowList = input.allowList ?? []
        const delegatedFrom = input.userId
            ? (input.delegations?.[input.userId] ?? [])
            : []
        const delegated =
            delegatedFrom.length > 0 &&
            (allowList.length === 0 ||
                delegatedFrom.some((approver) => allowList.includes(approver)))
        if (
            allowList.length > 0 &&
            !delegated &&
            (input.userId === null ||
                input.userId === undefined ||
                !allowList.includes(input.userId))
        ) {
            return 'Only an approver named for this environment (or their delegate) can decide this deployment approval'
        }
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
 * A plain, serialisable notification for the shared event outbox.
 *
 * The notifications catalogue already names `approval.requested` and
 * `approval.expiring`; the deployment gate is their producer. Keeping the
 * envelope here means the requested and expiring events cannot disagree about
 * the aggregate or the ids the notification links to.
 */
export type DeploymentApprovalNotification = {
    readonly eventType: 'approval.requested' | 'approval.expiring'
    readonly aggregateType: 'approval'
    readonly aggregateId: string
    readonly occurredAt: string
    readonly payload: {
        readonly approvalId: string
        readonly deploymentId: string
        readonly serviceId: string
        readonly environment: string
        readonly requestedBy: string | null
        readonly expiresAt: string
        readonly requiredApprovals: number
        readonly approvals: number
    }
}

export function deploymentApprovalNotification(input: {
    eventType: 'approval.requested' | 'approval.expiring'
    approval: Pick<
        DeploymentApproval,
        | 'id'
        | 'deploymentId'
        | 'requestedBy'
        | 'expiresAt'
        | 'requiredApprovals'
        | 'approvals'
    >
    serviceId: string
    environment: string
    now?: Date
}): DeploymentApprovalNotification {
    return {
        eventType: input.eventType,
        aggregateType: 'approval',
        aggregateId: input.approval.id,
        occurredAt: (input.now ?? new Date()).toISOString(),
        payload: {
            approvalId: input.approval.id,
            deploymentId: input.approval.deploymentId,
            serviceId: input.serviceId,
            environment: input.environment,
            requestedBy: input.approval.requestedBy,
            expiresAt: input.approval.expiresAt,
            requiredApprovals: input.approval.requiredApprovals,
            approvals: input.approval.approvals,
        },
    }
}

/**
 * Whether a pending request is close enough to its deadline that the expiring
 * notification should fire. One hour is the window the catalogue's wording
 * implies; an already-notified request is filtered by the caller.
 */
export function isApprovalExpiringSoon(
    approval: Pick<DeploymentApproval, 'status' | 'expiresAt'>,
    now: Date = new Date(),
    windowMs: number = 60 * 60 * 1000
): boolean {
    if (approval.status !== 'pending') return false
    const expiresAt = new Date(approval.expiresAt).getTime()
    const remaining = expiresAt - now.getTime()
    return remaining > 0 && remaining <= windowMs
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
