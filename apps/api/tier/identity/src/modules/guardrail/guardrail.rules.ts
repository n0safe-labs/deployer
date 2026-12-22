import { createHash } from 'node:crypto'

import type { Actor as CurrentActor } from '@n0safe-labs/effect-core'

import {
    isPermission,
    type EnvironmentKind,
    type Facts,
    type Risk,
    type Scope,
} from '@deployer/auth/authz'
import {
    combineGuardrailVerdicts,
    expandPermissionPattern,
    guardrailValidationSummary,
    validateStoredGuardrailPolicy,
    type GuardrailContext,
    type GuardrailEvaluation,
    type GuardrailLimit,
    type GuardrailPolicy,
    type GuardrailRequirement,
    type GuardrailVerdict,
    type PolicyBundlePolicy,
    type ResolutionRequest,
    type StoredGuardrailPolicy,
} from '@deployer/auth/permissions'
import type { DFilter } from '@deployer/auth/rules'
import type {
    GuardrailActionDecision,
    GuardrailPolicyView,
} from '@deployer/identity-contracts/modules/guardrail/index'

import {
    approvalActionPolicyFor,
    approvalPolicyFor,
    type ApprovalPolicy,
} from '../approval/approval.policy'

import type { NewGuardrailDecisionRow } from './guardrail.repository'

/** A stored row plus its persistence timestamps, as the repository returns it. */
export type GuardrailStoredRow = StoredGuardrailPolicy & {
    readonly createdAt: Date
    readonly updatedAt: Date
}

const ENVIRONMENT_KINDS: readonly EnvironmentKind[] = [
    'production',
    'staging',
    'preview',
    'dev',
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const factString = (
    facts: Readonly<Record<string, unknown>> | undefined,
    key: string
): string | undefined => {
    const value = facts?.[key]
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

const factNumber = (
    facts: Readonly<Record<string, unknown>> | undefined,
    key: string
): number | undefined => {
    const value = facts?.[key]
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

const scalarList = (value: unknown): readonly string[] =>
    typeof value === 'string'
        ? [value]
        : Array.isArray(value)
          ? value.filter((entry): entry is string => typeof entry === 'string')
          : []

function matchesValue(
    stored: unknown,
    key: string,
    expandedPermissions = false
): Record<string, unknown> | null {
    if (stored === undefined) return null
    const list = scalarList(stored)
    if (expandedPermissions) {
        const expanded = [
            ...new Set(
                list.flatMap((pattern) => expandPermissionPattern(pattern))
            ),
        ]
        if (expanded.length === 0) return { [key]: { _in: [] } }
        return expanded.length === 1
            ? { [key]: { _eq: expanded[0] } }
            : { [key]: { _in: expanded } }
    }
    if (Array.isArray(stored)) {
        return list.length === 0
            ? { [key]: { _in: [] } }
            : { [key]: { _in: list } }
    }
    if (typeof stored === 'string') return { [key]: { _eq: stored } }
    return null
}

/**
 * Translate a stored `match` row and its optional DFilter into one guardrail condition.
 *
 * Match dimensions are ANDed; a condition is ANDed with them. An empty match with no condition
 * yields `undefined`, meaning the policy always applies.
 */
export function storedMatchToWhen(
    match: Readonly<Record<string, unknown>>,
    condition: DFilter | null
): DFilter | undefined {
    const clauses: Record<string, unknown>[] = []
    const permission = matchesValue(match.permission, 'permission', true)
    if (permission !== null) clauses.push(permission)
    for (const key of [
        'risk',
        'scopeKind',
        'credential',
        'principal',
        'environmentKind',
    ]) {
        const clause = matchesValue(match[key], key)
        if (clause !== null) clauses.push(clause)
    }
    for (const key of Object.keys(match)) {
        if (
            key !== 'permission' &&
            key !== 'risk' &&
            key !== 'scopeKind' &&
            key !== 'credential' &&
            key !== 'principal' &&
            key !== 'environmentKind'
        ) {
            const clause = matchesValue(match[key], key)
            if (clause !== null) clauses.push(clause)
        }
    }
    const when = condition
    if (clauses.length === 0) return when ?? undefined
    if (clauses.length === 1 && when === null) {
        return clauses[0] as DFilter
    }
    return {
        _and: [...clauses, ...(when === null ? [] : [when])],
    } as DFilter
}

function verdictOf(row: StoredGuardrailPolicy): GuardrailVerdict {
    if (row.effect === 'deny') {
        const reason =
            row.requirements !== null && 'reason' in row.requirements
                ? row.requirements.reason
                : 'denied by guardrail policy'
        return { kind: 'deny', reason }
    }
    if (row.effect === 'require') {
        const requirements =
            row.requirements !== null && 'requirements' in row.requirements
                ? row.requirements.requirements
                : []
        return { kind: 'require', requirements }
    }
    const limits: readonly GuardrailLimit[] =
        row.limit === null ? [] : [row.limit]
    return limits.length === 0 ? { kind: 'pass' } : { kind: 'limit', limits }
}

/** Map one already-validated stored policy to the pure evaluator type. `off` policies are excluded. */
export function guardrailPolicyFromStored(
    row: StoredGuardrailPolicy
): GuardrailPolicy | null {
    if (row.mode === 'off') return null
    const when = storedMatchToWhen(row.match, row.condition)
    return {
        id: row.id,
        mode: row.mode,
        ...(when === undefined ? {} : { when }),
        verdict: verdictOf(row),
    }
}

export type GuardrailRowMapping = {
    readonly policy: GuardrailPolicy | null
    readonly issue: string | null
}

/**
 * Defensive read mapping for rows that came straight from the database.
 *
 * A disabled/off policy is excluded. A malformed enabled policy fails CLOSED as an
 * enforcing deny instead of being skipped, because skipping an unreadable policy is the
 * one failure mode that turns a bad row into a bypass.
 */
export function guardrailPolicyFromRow(row: unknown): GuardrailRowMapping {
    const validated = validateStoredGuardrailPolicy(row)
    if (!validated.ok) {
        const rawId =
            isRecord(row) && typeof row.id === 'string' && row.id.length > 0
                ? row.id
                : 'invalid-guardrail-policy'
        const rawMode = isRecord(row) ? row.mode : undefined
        if (rawMode === 'off') return { policy: null, issue: null }
        return {
            policy: {
                id: rawId,
                mode: 'enforce',
                verdict: {
                    kind: 'deny',
                    reason: `guardrail policy "${rawId}" is malformed and fails closed`,
                },
            },
            issue: guardrailValidationSummary(validated.issues),
        }
    }
    const stored = validated.value
    if (!stored.enabled || stored.mode === 'off') {
        return { policy: null, issue: null }
    }
    return { policy: guardrailPolicyFromStored(stored), issue: null }
}

export interface GuardrailPolicyViewSource {
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** Contract view of a validated stored row: normalize requirements/limit/reason for callers. */
export function guardrailPolicyView(
    row: GuardrailStoredPolicyView
): GuardrailPolicyView {
    const requirements =
        row.requirements !== null && 'requirements' in row.requirements
            ? [...row.requirements.requirements]
            : null
    const reason =
        row.requirements !== null && 'reason' in row.requirements
            ? row.requirements.reason
            : null
    return {
        id: row.id,
        mode: row.mode,
        effect: row.effect,
        priority: row.priority,
        match: { ...row.match } as GuardrailPolicyView['match'],
        condition: row.condition as GuardrailPolicyView['condition'],
        requirements: requirements as GuardrailPolicyView['requirements'],
        limit: row.limit === null ? null : { ...row.limit },
        reason,
        builtin: row.builtin,
        enabled: row.enabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type GuardrailStoredPolicyView = StoredGuardrailPolicy &
    GuardrailPolicyViewSource

/** Canonical bundle policy projection: provider metadata and timestamps stay out of the signed bytes. */
export function guardrailBundlePolicyOfRow(
    row: StoredGuardrailPolicy
): PolicyBundlePolicy {
    return {
        id: row.id,
        mode: row.mode,
        effect: row.effect,
        priority: row.priority,
        match: row.match,
        condition: row.condition,
        requirements: row.requirements,
        limit: row.limit,
        enabled: row.enabled,
    }
}

export interface GuardrailContextInput {
    readonly actor: CurrentActor
    readonly permission: string
    readonly risk: Risk
    readonly scope: Scope
    readonly facts?: Readonly<Record<string, unknown>>
    readonly actionType?: string | undefined
    readonly actionId?: string | undefined
    readonly resourceHash?: string | undefined
    readonly now: number
}

/** Build the evaluator context; the actor identity always comes from `CurrentActor`. */
export function guardrailContextOf(
    input: GuardrailContextInput
): GuardrailContext {
    const facts: Record<string, unknown> = { ...(input.facts ?? {}) }
    if (input.actionType !== undefined) facts.actionType = input.actionType
    if (input.actionId !== undefined) facts.actionId = input.actionId
    if (input.resourceHash !== undefined) {
        facts.resourceHash = input.resourceHash
    }
    const actor = input.actor
    const credential =
        factString(facts, 'credential') ??
        (actor.kind === 'user' ? 'session' : 'system')
    const aal = factNumber(facts, 'aal') ?? 0
    const stepUpAgeSec = factNumber(facts, 'stepUpAgeSec')
    return {
        permission: input.permission as GuardrailContext['permission'],
        risk: input.risk,
        scope: input.scope,
        actor: {
            id: actor.id,
            principal: actor.kind === 'user' ? 'user' : 'system',
            credential,
            aal,
            ...(stepUpAgeSec === undefined ? {} : { stepUpAgeSec }),
        },
        facts,
        now: input.now,
    }
}

/** Build the resolver request for a permission decision over the request scope and its platform ancestor. */
export function resolutionRequestOf(input: {
    readonly actorId: string
    readonly permission: string
    readonly scope: Scope
    readonly facts?: Readonly<Record<string, unknown>>
    readonly now: number
}): ResolutionRequest {
    const lineage: Scope[] =
        input.scope.kind === 'platform'
            ? [input.scope]
            : [input.scope, { kind: 'platform' }]
    const facts: Partial<
        Pick<Facts, 'ownerId' | 'environmentKind' | 'ip' | 'now'>
    > = {
        now: input.now,
    }
    const factsRecord = input.facts
    if (factsRecord !== undefined) {
        const ownerId = factsRecord.ownerId
        if (typeof ownerId === 'string' || ownerId === null) {
            facts.ownerId = ownerId
        }
        const environmentKind = factsRecord.environmentKind
        if (
            typeof environmentKind === 'string' &&
            ENVIRONMENT_KINDS.includes(environmentKind as EnvironmentKind)
        ) {
            facts.environmentKind = environmentKind as EnvironmentKind
        }
        const ip = factsRecord.ip
        if (typeof ip === 'string' && ip.length > 0) facts.ip = ip
    }
    return {
        subjectId: input.actorId,
        scope: input.scope,
        lineage,
        facts,
    }
}

export interface GuardrailGrantSummary {
    readonly allowed: boolean
    readonly code: string | null
    readonly reason: string
}

export function grantSummaryOf(decision: {
    readonly allowed: boolean
    readonly code: string
    readonly reason: string
}): GuardrailGrantSummary {
    return {
        allowed: decision.allowed,
        code: decision.code,
        reason: decision.reason,
    }
}

export interface ApprovalRequirementSummary {
    readonly policy: ApprovalPolicy | null
    readonly requirement: GuardrailRequirement | null
}

/** Derive the approval requirement from the action-bound or permission approval policy. */
export function approvalRequirementFor(input: {
    readonly permission: string
    readonly grantAllowed: boolean
    readonly actionType?: string | undefined
}): ApprovalRequirementSummary {
    const policy =
        (input.actionType !== undefined
            ? approvalActionPolicyFor(input.actionType)
            : null) ?? approvalPolicyFor(input.permission)
    if (policy === null) return { policy: null, requirement: null }
    if (policy.allowCapableBypass !== false && input.grantAllowed) {
        return { policy, requirement: null }
    }
    return {
        policy,
        requirement: {
            kind: 'approval',
            count: policy.requiredApprovals,
            ttlSec: policy.ttlSec,
            excludeRequester: true,
        },
    }
}

export interface CombineGuardrailDecisionInput {
    readonly grant: GuardrailGrantSummary
    readonly evaluation: GuardrailEvaluation
    readonly approval: ApprovalRequirementSummary
    readonly preview: boolean
}

function requirementKinds(verdict: GuardrailVerdict): string {
    if (verdict.kind === 'require') {
        return verdict.requirements
            .map((requirement) => requirement.kind)
            .join(', ')
    }
    if (verdict.kind === 'limit') {
        return verdict.limits.map((limit) => limit.key).join(', ')
    }
    return verdict.kind
}

function decisionReason(input: {
    readonly grant: GuardrailGrantSummary
    readonly evaluation: GuardrailEvaluation
    readonly approval: ApprovalRequirementSummary
    readonly verdict: GuardrailVerdict
    readonly allowed: boolean
}): string {
    if (input.evaluation.verdict.kind === 'deny') {
        return input.evaluation.verdict.reason
    }
    if (!input.grant.allowed) {
        const granted = input.grant.reason
        return input.approval.requirement === null
            ? granted
            : `${granted}; approval policy makes a second-person request available`
    }
    if (input.verdict.kind === 'require') {
        const approvalOnly =
            input.approval.requirement !== null &&
            input.evaluation.verdict.kind === 'pass'
        return approvalOnly
            ? 'approval_required: a second person must approve this action'
            : `guardrail requirements: ${requirementKinds(input.verdict)}`
    }
    if (input.verdict.kind === 'limit') {
        return `guardrail limit: ${requirementKinds(input.verdict)}`
    }
    const shadowBlocking = input.evaluation.shadow.find(
        (entry) =>
            entry.verdict.kind === 'deny' || entry.verdict.kind === 'require'
    )
    if (shadowBlocking !== undefined) {
        return shadowBlocking.verdict.kind === 'deny'
            ? `shadow guardrail "${shadowBlocking.policyId}" would deny: ${shadowBlocking.verdict.reason}`
            : `shadow guardrail "${shadowBlocking.policyId}" would require: ${requirementKinds(shadowBlocking.verdict)}`
    }
    if (input.allowed) return 'allowed'
    return 'denied'
}

/**
 * Combine the capability decision, the approval policy requirement and the guardrail evaluation
 * into one action decision. Enforced guardrail deny always wins; shadow verdicts never alter it.
 */
export function combineGuardrailDecision(
    input: CombineGuardrailDecisionInput
): GuardrailActionDecision {
    const approvalVerdict: GuardrailVerdict =
        input.approval.requirement === null
            ? { kind: 'pass' }
            : {
                  kind: 'require',
                  requirements: [input.approval.requirement],
              }
    const verdict = combineGuardrailVerdicts([
        approvalVerdict,
        input.evaluation.verdict,
    ])
    const allowed =
        input.grant.allowed && input.evaluation.verdict.kind !== 'deny'
    const hasEnforcePolicy = input.evaluation.trace.some(
        (entry) => entry.mode === 'enforce'
    )
    const mode: 'shadow' | 'enforce' =
        input.preview || !hasEnforcePolicy ? 'shadow' : 'enforce'
    const enforced = !input.preview && mode === 'enforce'
    const decision: GuardrailActionDecision = {
        allowed,
        decision: allowed ? 'allow' : 'deny',
        wouldStatus: allowed ? 200 : 403,
        mode,
        enforced,
        reason: scrubGuardrailReason(
            decisionReason({
                grant: input.grant,
                evaluation: input.evaluation,
                approval: input.approval,
                verdict,
                allowed,
            })
        ),
        verdict: verdict as GuardrailActionDecision['verdict'],
        guardrail: {
            verdict: input.evaluation
                .verdict as GuardrailActionDecision['verdict'],
            shadow: input.evaluation
                .shadow as GuardrailActionDecision['guardrail']['shadow'],
            trace: input.evaluation
                .trace as GuardrailActionDecision['guardrail']['trace'],
        },
        approval: {
            required: input.approval.requirement !== null,
            requirement: input.approval
                .requirement as GuardrailActionDecision['approval']['requirement'],
        },
        grant: {
            allowed: input.grant.allowed,
            code: input.grant.code,
            reason: input.grant.reason,
        },
        preview: input.preview,
    }
    return decision
}

/** Hash the actor id so the decision log is not a second account directory. */
export function redactGuardrailActorId(actorId: string): string {
    return `sha256:${createHash('sha256').update(actorId).digest('hex').slice(0, 16)}`
}

/** Remove token-shaped values and bound the reason before writing the decision log. */
export function scrubGuardrailReason(reason: string): string {
    return reason.replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').slice(0, 300)
}

/** Map one evaluated decision to the persisted `authz_decisions` row. */
export function guardrailDecisionRecord(input: {
    readonly actor: CurrentActor
    readonly permission: string
    readonly scope: Scope
    readonly decision: GuardrailActionDecision
    readonly correlationId?: string | null
}): NewGuardrailDecisionRow {
    const separator = input.permission.indexOf(':')
    return {
        actorKind: input.actor.kind,
        actorId: redactGuardrailActorId(input.actor.id),
        actorRole: input.actor.kind === 'user' ? input.actor.role : null,
        permission: input.permission,
        resource:
            separator < 0
                ? input.permission
                : input.permission.slice(0, separator),
        action:
            separator < 0 ? 'evaluate' : input.permission.slice(separator + 1),
        scopeKind: input.scope.kind,
        scopeId: input.scope.id ?? null,
        decision: input.decision.decision,
        mode: input.decision.mode,
        enforced: input.decision.enforced,
        wouldStatus: input.decision.wouldStatus,
        reason: scrubGuardrailReason(input.decision.reason),
        undeclared: !isPermission(input.permission),
        correlationId: input.correlationId ?? null,
    }
}
