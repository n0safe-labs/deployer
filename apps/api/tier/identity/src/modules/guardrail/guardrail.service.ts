import { Context, Effect, Option } from 'effect'

import { Correlation, CurrentActor } from '@n0safe-labs/effect-core'

import {
    PERMISSIONS,
    isPermission,
    type Permission,
    type Risk,
    type Scope,
    type ScopeKind,
} from '@deployer/auth/authz'
import {
    evaluateGuardrails,
    previewGuardrails,
    signPolicyBundle,
    validateGuardrailPolicyDraft,
    validateStoredGuardrailPolicy,
    verifyPolicyBundle as verifySignedPolicyBundle,
    guardrailValidationSummary,
    type GuardrailLimit,
    type GuardrailPolicy,
    type GuardrailPolicyDraft,
    type GuardrailRequirement,
    type GuardrailValidationIssue,
    type PolicyBundlePolicy,
    type StoredGuardrailPolicy,
} from '@deployer/auth/permissions'
import type {
    GuardrailActionDecision,
    GuardrailBundleVerification,
    GuardrailDecisionLogPage,
    GuardrailPolicyView,
    GuardrailSignedBundle,
} from '@deployer/identity-contracts/modules/guardrail/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    PermissionResolverService,
    permissionSnapshotReader,
} from '@identity/modules/authz/permission-resolver.service'

import {
    GuardrailBundleSigningUnavailable,
    GuardrailBuiltinProtected,
    GuardrailInvalid,
    GuardrailNotFound,
    GuardrailRepositoryFailure,
    type GuardrailFailure,
} from './guardrail.errors'
import {
    DECISION_LOG_LIMIT,
    GuardrailRepository,
    type GuardrailDecisionRow,
    type GuardrailPolicyPatch,
    type GuardrailPolicyRow,
} from './guardrail.repository'
import {
    approvalRequirementFor,
    combineGuardrailDecision,
    grantSummaryOf,
    guardrailBundlePolicyOfRow,
    guardrailContextOf,
    guardrailDecisionRecord,
    guardrailPolicyFromRow,
    guardrailPolicyView,
    resolutionRequestOf,
} from './guardrail.rules'

const BUNDLE_SECRET_ENV = 'AUTH_SECRET (or BETTER_AUTH_SECRET)'
const BUNDLE_MANUAL_PATH =
    'Set AUTH_SECRET (or BETTER_AUTH_SECRET) in the identity service environment and restart, then retry GET /authz/policies/bundle; offline, export GET /authz/policies and sign the canonical bundle with purpose deployer:authz-policy-bundle:v1.'

const SCOPE_KINDS: readonly ScopeKind[] = [
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
]
const RISKS: readonly Risk[] = [
    'read',
    'write',
    'destructive',
    'reveal',
    'admin',
]

export type GuardrailPolicyListInput = {
    readonly includeDisabled?: boolean | undefined
}

export type GuardrailPolicyCreateInput =
    | {
          readonly mode: StoredGuardrailPolicy['mode']
          readonly effect: 'deny'
          readonly priority?: number | undefined
          readonly match: unknown
          readonly condition?: unknown
          readonly enabled?: boolean | undefined
          readonly reason: string
      }
    | {
          readonly mode: StoredGuardrailPolicy['mode']
          readonly effect: 'require'
          readonly priority?: number | undefined
          readonly match: unknown
          readonly condition?: unknown
          readonly enabled?: boolean | undefined
          readonly requirements: readonly GuardrailRequirement[]
      }
    | {
          readonly mode: StoredGuardrailPolicy['mode']
          readonly effect: 'limit'
          readonly priority?: number | undefined
          readonly match: unknown
          readonly condition?: unknown
          readonly enabled?: boolean | undefined
          readonly limit: GuardrailLimit
      }

export type GuardrailPolicyPatchInput = {
    readonly mode?: StoredGuardrailPolicy['mode'] | undefined
    readonly effect?: StoredGuardrailPolicy['effect'] | undefined
    readonly priority?: number | undefined
    readonly match?: unknown
    readonly condition?: unknown
    readonly enabled?: boolean | undefined
    readonly reason?: string | undefined
    readonly requirements?: readonly GuardrailRequirement[] | undefined
    readonly limit?: GuardrailLimit | undefined
}

export type GuardrailEvaluateInput = {
    readonly permission: string
    readonly scope?:
        | {
              readonly kind: ScopeKind
              readonly id?: string | null | undefined
          }
        | undefined
    readonly risk?: Risk | undefined
    readonly facts?: Readonly<Record<string, unknown>> | undefined
    readonly actionType?: string | undefined
    readonly actionId?: string | undefined
    readonly resourceHash?: string | undefined
}

export type GuardrailDecisionLogInput = {
    readonly limit?: number | undefined
}

export type GuardrailPolicyServiceShape = {
    readonly listPolicies: (
        input?: GuardrailPolicyListInput
    ) => Effect.Effect<
        GuardrailPolicyView[],
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly getPolicy: (
        id: string
    ) => Effect.Effect<
        GuardrailPolicyView,
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly createPolicy: (
        input: GuardrailPolicyCreateInput
    ) => Effect.Effect<
        GuardrailPolicyView,
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly updatePolicy: (
        id: string,
        patch: GuardrailPolicyPatchInput
    ) => Effect.Effect<
        GuardrailPolicyView,
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly deletePolicy: (
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly evaluate: (
        input: GuardrailEvaluateInput
    ) => Effect.Effect<
        GuardrailActionDecision,
        GuardrailFailure,
        GuardrailRepository | DatabasePort | CurrentActor
    >
    readonly explain: (
        input: GuardrailEvaluateInput
    ) => Effect.Effect<
        GuardrailActionDecision,
        GuardrailFailure,
        GuardrailRepository | DatabasePort | CurrentActor
    >
    readonly signedPolicyBundle: (input?: {
        readonly issuedAt?: string | undefined
    }) => Effect.Effect<
        GuardrailSignedBundle,
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
    readonly verifyPolicyBundle: (
        bundle: unknown
    ) => Effect.Effect<GuardrailBundleVerification, GuardrailFailure>
    readonly decisionLog: (
        input?: GuardrailDecisionLogInput
    ) => Effect.Effect<
        GuardrailDecisionLogPage,
        GuardrailFailure,
        GuardrailRepository | DatabasePort
    >
}

function invalidPolicy(
    prefix: string,
    issues: readonly GuardrailValidationIssue[]
): GuardrailInvalid {
    return new GuardrailInvalid({
        reason: `${prefix}: ${guardrailValidationSummary(issues)}`,
        issues,
    })
}

function validateDraft(
    input: unknown,
    prefix = 'invalid guardrail policy'
): Effect.Effect<GuardrailPolicyDraft, GuardrailInvalid> {
    const result = validateGuardrailPolicyDraft(input)
    return result.ok
        ? Effect.succeed(result.value)
        : Effect.fail(invalidPolicy(prefix, result.issues))
}

function storedOfRow(
    row: GuardrailPolicyRow
): Effect.Effect<StoredGuardrailPolicy, GuardrailInvalid> {
    const result = validateStoredGuardrailPolicy(row)
    return result.ok
        ? Effect.succeed(result.value)
        : Effect.fail(
              invalidPolicy(
                  `stored guardrail policy "${row.id}" is malformed`,
                  result.issues
              )
          )
}

function viewOfStored(
    stored: StoredGuardrailPolicy,
    row: GuardrailPolicyRow
): GuardrailPolicyView {
    return guardrailPolicyView({
        ...stored,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    })
}

function createDraftInput(
    input: GuardrailPolicyCreateInput
): Record<string, unknown> {
    const base = {
        mode: input.mode,
        effect: input.effect,
        priority: input.priority ?? 100,
        match: input.match,
        condition: input.condition ?? null,
        enabled: input.enabled ?? true,
    }
    if (input.effect === 'deny') {
        return {
            ...base,
            requirements: { reason: input.reason },
            limit: null,
        }
    }
    if (input.effect === 'require') {
        return {
            ...base,
            requirements: { requirements: input.requirements },
            limit: null,
        }
    }
    return {
        ...base,
        requirements: null,
        limit: input.limit,
    }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validateEvaluationInput(input: GuardrailEvaluateInput): Effect.Effect<
    {
        readonly permission: Permission
        readonly scope: Scope
        readonly risk: Risk
        readonly facts?: Readonly<Record<string, unknown>>
        readonly actionType?: string
        readonly actionId?: string
        readonly resourceHash?: string
    },
    GuardrailInvalid
> {
    if (!isPermission(input.permission)) {
        return Effect.fail(
            new GuardrailInvalid({
                reason: `"${input.permission}" is not a permission this platform declares`,
            })
        )
    }
    const rawScope = input.scope ?? { kind: 'platform' as const }
    if (!SCOPE_KINDS.includes(rawScope.kind)) {
        return Effect.fail(
            new GuardrailInvalid({
                reason: `scope kind "${String(rawScope.kind)}" is not valid`,
            })
        )
    }
    const scopeId = rawScope.id
    if (
        scopeId !== undefined &&
        scopeId !== null &&
        (typeof scopeId !== 'string' ||
            scopeId.trim().length === 0 ||
            scopeId.length > 128)
    ) {
        return Effect.fail(
            new GuardrailInvalid({
                reason: 'scope id must be a non-empty string no longer than 128 characters',
            })
        )
    }
    const scope: Scope =
        typeof scopeId === 'string' && scopeId.length > 0
            ? { kind: rawScope.kind, id: scopeId }
            : { kind: rawScope.kind }
    if (input.risk !== undefined && !RISKS.includes(input.risk)) {
        return Effect.fail(
            new GuardrailInvalid({
                reason: `risk "${String(input.risk)}" is not valid`,
            })
        )
    }
    if (input.facts !== undefined && !isPlainRecord(input.facts)) {
        return Effect.fail(
            new GuardrailInvalid({ reason: 'facts must be an object' })
        )
    }
    const checkBinding = (
        value: string | undefined,
        label: string,
        max: number
    ): GuardrailInvalid | null => {
        if (value === undefined) return null
        const trimmed = value.trim()
        if (trimmed.length === 0 || trimmed.length > max) {
            return new GuardrailInvalid({
                reason: `${label} must be a non-empty string no longer than ${String(max)} characters`,
            })
        }
        return null
    }
    for (const [value, label, max] of [
        [input.actionType, 'actionType', 128],
        [input.actionId, 'actionId', 512],
        [input.resourceHash, 'resourceHash', 256],
    ] as const) {
        const failure = checkBinding(value, label, max)
        if (failure !== null) return Effect.fail(failure)
    }
    return Effect.succeed({
        permission: input.permission,
        scope,
        risk: input.risk ?? PERMISSIONS[input.permission].risk,
        ...(input.facts === undefined ? {} : { facts: input.facts }),
        ...(input.actionType === undefined
            ? {}
            : { actionType: input.actionType.trim() }),
        ...(input.actionId === undefined
            ? {}
            : { actionId: input.actionId.trim() }),
        ...(input.resourceHash === undefined
            ? {}
            : { resourceHash: input.resourceHash.trim() }),
    })
}

function signingSecret(): Effect.Effect<
    string,
    GuardrailBundleSigningUnavailable
> {
    return Effect.suspend(() => {
        const secret = process.env.AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET
        if (secret === undefined || secret.trim().length === 0) {
            return Effect.fail(
                new GuardrailBundleSigningUnavailable({
                    env: BUNDLE_SECRET_ENV,
                    manualPath: BUNDLE_MANUAL_PATH,
                    reason: 'guardrail_bundle_signing_unavailable: the platform secret is not set',
                })
            )
        }
        return Effect.succeed(secret)
    })
}

/**
 * The guardrail policy platform (`SEC-069`, `SEC-082`, `SEC-036`).
 *
 * Policies are stored in `authz_policies`; evaluation is the same pure engine the presets use.
 * Off/disabled policies are excluded, shadow policies are reported and never enforced, enforced
 * deny blocks, require/limit are returned, and every request-path evaluation writes one bounded
 * decision-log row in `authz_decisions`.
 */
export class GuardrailPolicyService extends Context.Service<
    GuardrailPolicyService,
    GuardrailPolicyServiceShape
>()('identity/GuardrailPolicyService') {
    static readonly live = class GuardrailPolicyServiceImpl implements GuardrailPolicyServiceShape {
        listPolicies(
            input: GuardrailPolicyListInput = {}
        ): ReturnType<GuardrailPolicyServiceShape['listPolicies']> {
            return Effect.gen(function* () {
                const repository = yield* GuardrailRepository
                const rows = yield* repository.list()
                const visible = input.includeDisabled
                    ? rows
                    : rows.filter((row) => row.enabled)
                const views: GuardrailPolicyView[] = []
                for (const row of visible) {
                    const stored = yield* storedOfRow(row)
                    views.push(viewOfStored(stored, row))
                }
                return views
            })
        }

        getPolicy(
            id: string
        ): ReturnType<GuardrailPolicyServiceShape['getPolicy']> {
            return Effect.gen(function* () {
                const repository = yield* GuardrailRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* Effect.fail(new GuardrailNotFound({ id }))
                }
                const stored = yield* storedOfRow(row)
                return viewOfStored(stored, row)
            })
        }

        createPolicy(
            input: GuardrailPolicyCreateInput
        ): ReturnType<GuardrailPolicyServiceShape['createPolicy']> {
            return Effect.gen(function* () {
                const draft = yield* validateDraft(createDraftInput(input))
                const repository = yield* GuardrailRepository
                const row = yield* repository.create({
                    mode: draft.mode,
                    effect: draft.effect,
                    priority: draft.priority,
                    match: draft.match,
                    condition: draft.condition,
                    requirements: draft.requirements,
                    limit: draft.limit,
                    enabled: draft.enabled,
                    builtin: false,
                })
                const stored = yield* storedOfRow(row)
                return viewOfStored(stored, row)
            })
        }

        updatePolicy(
            id: string,
            patch: GuardrailPolicyPatchInput
        ): ReturnType<GuardrailPolicyServiceShape['updatePolicy']> {
            return Effect.gen(function* () {
                const repository = yield* GuardrailRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* Effect.fail(new GuardrailNotFound({ id }))
                }
                const existing = yield* storedOfRow(row)
                const presentKeys = Object.entries(patch)
                    .filter(([, value]) => value !== undefined)
                    .map(([key]) => key)
                if (existing.builtin) {
                    const forbidden = presentKeys.filter(
                        (key) => key !== 'mode'
                    )
                    if (forbidden.length > 0) {
                        return yield* Effect.fail(
                            new GuardrailBuiltinProtected({
                                id,
                                action: 'update',
                                reason: `built-in guardrail policy "${id}" may only change mode`,
                            })
                        )
                    }
                    const nextDraft = yield* validateDraft({
                        mode: patch.mode ?? existing.mode,
                        effect: existing.effect,
                        priority: existing.priority,
                        match: existing.match,
                        condition: existing.condition,
                        requirements: existing.requirements,
                        limit: existing.limit,
                        enabled: existing.enabled,
                    })
                    const updated = yield* repository.update(id, {
                        mode: nextDraft.mode,
                    })
                    if (updated === null) {
                        return yield* Effect.fail(new GuardrailNotFound({ id }))
                    }
                    const stored = yield* storedOfRow(updated)
                    return viewOfStored(stored, updated)
                }

                const nextEffect = patch.effect ?? existing.effect
                if (patch.reason !== undefined && nextEffect !== 'deny') {
                    return yield* Effect.fail(
                        new GuardrailInvalid({
                            reason: 'reason only applies to a deny policy',
                        })
                    )
                }
                if (
                    patch.requirements !== undefined &&
                    nextEffect !== 'require'
                ) {
                    return yield* Effect.fail(
                        new GuardrailInvalid({
                            reason: 'requirements only apply to a require policy',
                        })
                    )
                }
                if (patch.limit !== undefined && nextEffect !== 'limit') {
                    return yield* Effect.fail(
                        new GuardrailInvalid({
                            reason: 'limit only applies to a limit policy',
                        })
                    )
                }

                let requirements: unknown = existing.requirements
                let limit: unknown = existing.limit
                if (nextEffect === 'deny') {
                    limit = null
                    if (patch.reason !== undefined) {
                        requirements = { reason: patch.reason }
                    } else if (existing.effect !== 'deny') {
                        requirements = null
                    }
                } else if (nextEffect === 'require') {
                    limit = null
                    if (patch.requirements !== undefined) {
                        requirements = { requirements: patch.requirements }
                    } else if (existing.effect !== 'require') {
                        requirements = null
                    }
                } else {
                    requirements = null
                    if (patch.limit !== undefined) {
                        limit = patch.limit
                    } else if (existing.effect !== 'limit') {
                        limit = null
                    }
                }

                const draft = yield* validateDraft({
                    mode: patch.mode ?? existing.mode,
                    effect: nextEffect,
                    priority: patch.priority ?? existing.priority,
                    match:
                        patch.match !== undefined
                            ? patch.match
                            : existing.match,
                    condition:
                        patch.condition !== undefined
                            ? patch.condition
                            : existing.condition,
                    requirements,
                    limit,
                    enabled: patch.enabled ?? existing.enabled,
                })
                const repoPatch: GuardrailPolicyPatch = {
                    mode: draft.mode,
                    effect: draft.effect,
                    priority: draft.priority,
                    match: draft.match,
                    condition: draft.condition,
                    requirements: draft.requirements,
                    limit: draft.limit,
                    enabled: draft.enabled,
                }
                const updated = yield* repository.update(id, repoPatch)
                if (updated === null) {
                    return yield* Effect.fail(new GuardrailNotFound({ id }))
                }
                const stored = yield* storedOfRow(updated)
                return viewOfStored(stored, updated)
            })
        }

        deletePolicy(
            id: string
        ): ReturnType<GuardrailPolicyServiceShape['deletePolicy']> {
            return Effect.gen(function* () {
                const repository = yield* GuardrailRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* Effect.fail(new GuardrailNotFound({ id }))
                }
                if (row.builtin) {
                    return yield* Effect.fail(
                        new GuardrailBuiltinProtected({
                            id,
                            action: 'delete',
                            reason: `built-in guardrail policy "${id}" cannot be deleted; change its mode to off instead`,
                        })
                    )
                }
                const deleted = yield* repository.delete(id)
                if (!deleted) {
                    return yield* Effect.fail(new GuardrailNotFound({ id }))
                }
                return { deleted: true as const }
            })
        }

        private evaluateRequest(
            input: GuardrailEvaluateInput,
            preview: boolean
        ): Effect.Effect<
            GuardrailActionDecision,
            GuardrailFailure,
            GuardrailRepository | DatabasePort | CurrentActor
        > {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                const normalized = yield* validateEvaluationInput(input)
                const repository = yield* GuardrailRepository
                const rows = yield* repository.list()
                const policies: GuardrailPolicy[] = []
                for (const row of rows) {
                    const mapped = guardrailPolicyFromRow(row)
                    if (mapped.policy !== null) policies.push(mapped.policy)
                }
                const now = Date.now()
                const context = guardrailContextOf({
                    actor,
                    permission: normalized.permission,
                    risk: normalized.risk,
                    scope: normalized.scope,
                    facts: normalized.facts,
                    actionType: normalized.actionType,
                    actionId: normalized.actionId,
                    resourceHash: normalized.resourceHash,
                    now,
                })
                const evaluation = preview
                    ? previewGuardrails(policies, context)
                    : evaluateGuardrails(policies, context)

                const resolverOption = yield* Effect.serviceOption(
                    PermissionResolverService
                )
                const request = resolutionRequestOf({
                    actorId: actor.id,
                    permission: normalized.permission,
                    scope: normalized.scope,
                    facts: normalized.facts,
                    now,
                })
                const decide = Option.isSome(resolverOption)
                    ? resolverOption.value.decide({
                          ...request,
                          permission: normalized.permission,
                      })
                    : Effect.gen(function* () {
                          const { db } = yield* DatabasePort
                          const resolver = new PermissionResolverService.live(
                              permissionSnapshotReader(db)
                          )
                          return yield* resolver.decide({
                              ...request,
                              permission: normalized.permission,
                          })
                      })
                const grant = yield* decide.pipe(
                    Effect.mapError(
                        (cause) =>
                            new GuardrailRepositoryFailure({
                                cause,
                                reason: 'the permission snapshot is unavailable',
                            })
                    )
                )
                const approval = approvalRequirementFor({
                    permission: normalized.permission,
                    grantAllowed: grant.allowed,
                    actionType: normalized.actionType,
                })
                const decision = combineGuardrailDecision({
                    grant: grantSummaryOf(grant),
                    evaluation,
                    approval,
                    preview,
                })
                if (!preview) {
                    const correlationOption =
                        yield* Effect.serviceOption(Correlation)
                    const correlationId = Option.isSome(correlationOption)
                        ? correlationOption.value.id
                        : null
                    const record = guardrailDecisionRecord({
                        actor,
                        permission: normalized.permission,
                        scope: normalized.scope,
                        decision,
                        correlationId,
                    })
                    yield* repository.appendDecisions([record])
                }
                return decision
            })
        }

        evaluate(
            input: GuardrailEvaluateInput
        ): ReturnType<GuardrailPolicyServiceShape['evaluate']> {
            return this.evaluateRequest(input, false)
        }

        explain(
            input: GuardrailEvaluateInput
        ): ReturnType<GuardrailPolicyServiceShape['explain']> {
            return this.evaluateRequest(input, true)
        }

        signedPolicyBundle(
            input: {
                readonly issuedAt?: string | undefined
            } = {}
        ): ReturnType<GuardrailPolicyServiceShape['signedPolicyBundle']> {
            return Effect.gen(function* () {
                const secret = yield* signingSecret()
                const repository = yield* GuardrailRepository
                const rows = yield* repository.list()
                const policies: PolicyBundlePolicy[] = []
                for (const row of rows) {
                    if (!row.enabled || row.mode === 'off') continue
                    const stored = yield* storedOfRow(row)
                    if (!stored.enabled || stored.mode === 'off') continue
                    policies.push(guardrailBundlePolicyOfRow(stored))
                }
                const issuedAt = input.issuedAt ?? new Date().toISOString()
                return yield* Effect.try({
                    try: () =>
                        signPolicyBundle(
                            {
                                version: 1,
                                issuedAt,
                                policies,
                            },
                            secret
                        ) as unknown as GuardrailSignedBundle,
                    catch: (cause) =>
                        new GuardrailInvalid({
                            reason:
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause),
                        }),
                })
            })
        }

        verifyPolicyBundle(
            bundle: unknown
        ): ReturnType<GuardrailPolicyServiceShape['verifyPolicyBundle']> {
            return Effect.gen(function* () {
                const secret = yield* signingSecret()
                const result = verifySignedPolicyBundle(bundle, secret)
                if (result.ok) {
                    return {
                        valid: true,
                        digest: result.digest,
                        reason: null,
                    }
                }
                return {
                    valid: false,
                    digest: null,
                    reason: result.reason,
                }
            })
        }

        decisionLog(
            input: GuardrailDecisionLogInput = {}
        ): ReturnType<GuardrailPolicyServiceShape['decisionLog']> {
            return Effect.gen(function* () {
                const limit = input.limit ?? 50
                if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
                    return yield* Effect.fail(
                        new GuardrailInvalid({
                            reason: 'limit must be an integer between 1 and 200',
                        })
                    )
                }
                const repository = yield* GuardrailRepository
                const rows = yield* repository.recentDecisions(limit)
                return {
                    items: rows.map((row: GuardrailDecisionRow) => ({
                        id: row.id,
                        at: row.at.toISOString(),
                        actorKind: row.actorKind,
                        actorId: row.actorId,
                        actorRole: row.actorRole,
                        permission: row.permission,
                        resource: row.resource,
                        action: row.action,
                        scopeKind: row.scopeKind,
                        scopeId: row.scopeId,
                        decision: row.decision,
                        mode: row.mode,
                        enforced: row.enforced,
                        wouldStatus: row.wouldStatus,
                        reason: row.reason,
                        undeclared: row.undeclared,
                        correlationId: row.correlationId,
                    })),
                    bounded: DECISION_LOG_LIMIT,
                }
            })
        }
    }
}
