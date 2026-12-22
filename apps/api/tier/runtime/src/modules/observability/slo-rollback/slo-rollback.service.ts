import { Context, Effect } from 'effect'

import type {
    SloRollbackEvaluationResult,
    SloRollbackObjective,
    SloRollbackOutcome,
    SloRollbackPolicy,
    SloRollbackPolicyCreateBody,
    SloRollbackPolicyUpdateBody,
    SloRollbackStatus,
    SloRollbackTrigger,
    SloRollbackWindow,
    SloRollbackWindowStats,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'

import { RuntimeNotFound } from '../../../core/runtime.errors'

import { SloRollbackRefused, sloRollbackRefused } from './slo-rollback.errors'
import { SloRollbackExecutor } from './slo-rollback.executor'
import { SloRollbackDeploymentPort } from './slo-rollback.ports'
import {
    SloRollbackRepository,
    type SloRollbackDeploymentCandidate,
} from './slo-rollback.repository'
import {
    evaluateSloRollbackWindows,
    isSloRollbackCoolingDown,
    validateSloRollbackPolicyConfig,
} from './slo-rollback.rules'

export type SloRollbackServiceOptions = {
    readonly now?: () => Date
}

export type SloRollbackServiceRequirements =
    SloRollbackExecutor | SloRollbackDeploymentPort

export type SloRollbackEnabledEvaluation = {
    readonly evaluated: number
    readonly results: readonly SloRollbackEvaluationResult[]
    readonly failures: readonly {
        readonly policyId: string
        readonly reason: string
    }[]
}

export type SloRollbackServiceShape = {
    readonly listPolicies: (input: {
        readonly organizationId: string
        readonly serviceId: string
        readonly environment?: string | undefined
    }) => Effect.Effect<readonly SloRollbackPolicy[], Error>
    readonly getPolicy: (input: {
        readonly organizationId: string
        readonly policyId: string
    }) => Effect.Effect<SloRollbackPolicy, RuntimeNotFound | Error>
    readonly createPolicy: (
        input: SloRollbackPolicyCreateBody & {
            readonly actorId: string | null
        }
    ) => Effect.Effect<
        SloRollbackPolicy,
        RuntimeNotFound | SloRollbackRefused | Error
    >
    readonly updatePolicy: (
        input: SloRollbackPolicyUpdateBody & {
            readonly policyId: string
            readonly actorId: string | null
        }
    ) => Effect.Effect<
        SloRollbackPolicy,
        RuntimeNotFound | SloRollbackRefused | Error
    >
    readonly deletePolicy: (input: {
        readonly organizationId: string
        readonly policyId: string
    }) => Effect.Effect<{ readonly deleted: true }, RuntimeNotFound | Error>
    readonly evaluate: (input: {
        readonly organizationId: string
        readonly policyId: string
        readonly actorId: string | null
        readonly trigger: SloRollbackTrigger
    }) => Effect.Effect<
        SloRollbackEvaluationResult,
        RuntimeNotFound | Error,
        SloRollbackServiceRequirements
    >
    readonly status: (input: {
        readonly organizationId: string
        readonly policyId: string
        readonly limit?: number
    }) => Effect.Effect<SloRollbackStatus, RuntimeNotFound | Error>
    readonly evaluateEnabled: (input?: {
        readonly limit?: number
    }) => Effect.Effect<
        SloRollbackEnabledEvaluation,
        Error,
        SloRollbackServiceRequirements
    >
}

function errorOf(cause: unknown): Error {
    return cause instanceof Error ? cause : new Error(String(cause))
}

function database<A>(run: () => Promise<A>): Effect.Effect<A, Error> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const value = await run()
            signal.throwIfAborted()
            return value
        },
        catch: errorOf,
    })
}

function evaluationResult(input: {
    readonly policy: SloRollbackPolicy
    readonly status: SloRollbackOutcome
    readonly windows: readonly SloRollbackWindowStats[]
    readonly evaluatedAt: Date
    readonly actionId: string | null
    readonly fromDeploymentId: string | null
    readonly targetDeploymentId: string | null
    readonly rollbackDeploymentId: string | null
    readonly reason: string | null
}): SloRollbackEvaluationResult {
    return {
        organizationId: input.policy.organizationId,
        policyId: input.policy.id,
        serviceId: input.policy.serviceId,
        environment: input.policy.environment,
        status: input.status,
        objective: input.policy.objective,
        windows: [...input.windows],
        evaluatedAt: input.evaluatedAt.toISOString(),
        actionId: input.actionId,
        fromDeploymentId: input.fromDeploymentId,
        targetDeploymentId: input.targetDeploymentId,
        rollbackDeploymentId: input.rollbackDeploymentId,
        reason: input.reason,
    }
}

function validatePolicy(
    policy: {
        readonly enabled: boolean
        readonly objective: SloRollbackObjective
        readonly windows: readonly SloRollbackWindow[]
        readonly cooldownSeconds: number
        readonly minRequests: number
        readonly maxRollbacksPerDeployment: number
    },
    environment?: string
): string | null {
    if (
        environment !== undefined &&
        (environment.trim().length === 0 || environment.trim().length > 100)
    ) {
        return 'environment must be 1-100 characters'
    }
    return validateSloRollbackPolicyConfig(policy)
}

/**
 * SLO burn-rate rollback orchestration over persisted policies and ledger rows.
 *
 * Real metric samples are read only from `service_metric_samples` scoped by the
 * policy's organization/service/environment; zero rows is `insufficient_data`,
 * never a healthy zero. Auto-rollback calls the existing runtime rollback path
 * with the current successful deployment and the previous successful deployment
 * (whose sealed manifest is replayed), after cooldown, minRequests and max-one
 * per deployment have been enforced.
 */
export class SloRollbackService extends Context.Service<
    SloRollbackService,
    SloRollbackServiceShape
>()('runtime/SloRollbackService') {
    static readonly live = class SloRollbackServiceImpl implements SloRollbackServiceShape {
        constructor(
            private readonly repository: SloRollbackRepository,
            private readonly options: SloRollbackServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        listPolicies(input: {
            readonly organizationId: string
            readonly serviceId: string
            readonly environment?: string | undefined
        }): ReturnType<SloRollbackServiceShape['listPolicies']> {
            const repository = this.repository
            return database(() => repository.listPolicies(input)).pipe(
                Effect.map((policies) => [...policies])
            )
        }

        getPolicy(input: {
            readonly organizationId: string
            readonly policyId: string
        }): ReturnType<SloRollbackServiceShape['getPolicy']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const policy = yield* database(() =>
                    repository.getPolicy(input)
                )
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `SLO rollback policy '${input.policyId}' not found`,
                        })
                    )
                }
                return policy
            })
        }

        createPolicy(
            input: SloRollbackPolicyCreateBody & {
                readonly actorId: string | null
            }
        ): ReturnType<SloRollbackServiceShape['createPolicy']> {
            const repository = this.repository
            const policy = {
                enabled: input.enabled,
                objective: input.objective,
                windows: input.windows,
                cooldownSeconds: input.cooldownSeconds,
                minRequests: input.minRequests,
                maxRollbacksPerDeployment: input.maxRollbacksPerDeployment,
            }
            const invalid = validatePolicy(policy, input.environment)
            if (invalid !== null) {
                return Effect.fail(
                    sloRollbackRefused('invalid_policy', invalid)
                )
            }
            const now = this.now()
            return database(() =>
                repository.createPolicy({
                    organizationId: input.organizationId,
                    serviceId: input.serviceId,
                    environment: input.environment,
                    ...policy,
                    maxRollbacksPerDeployment: 1,
                    actorId: input.actorId,
                    now,
                })
            ).pipe(
                Effect.flatMap((created) =>
                    created === null
                        ? Effect.fail(
                              sloRollbackRefused(
                                  'policy_exists',
                                  `An SLO rollback policy already exists for service '${input.serviceId}' environment '${input.environment}'`
                              )
                          )
                        : Effect.succeed(created)
                )
            )
        }

        updatePolicy(
            input: SloRollbackPolicyUpdateBody & {
                readonly policyId: string
                readonly actorId: string | null
            }
        ): ReturnType<SloRollbackServiceShape['updatePolicy']> {
            const repository = this.repository
            const now = this.now()
            return Effect.gen(function* () {
                const existing = yield* database(() =>
                    repository.getPolicy({
                        organizationId: input.organizationId,
                        policyId: input.policyId,
                    })
                )
                if (existing === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `SLO rollback policy '${input.policyId}' not found`,
                        })
                    )
                }
                const next = {
                    enabled: input.enabled ?? existing.enabled,
                    objective: input.objective ?? existing.objective,
                    windows: input.windows ?? existing.windows,
                    cooldownSeconds:
                        input.cooldownSeconds ?? existing.cooldownSeconds,
                    minRequests: input.minRequests ?? existing.minRequests,
                    maxRollbacksPerDeployment:
                        input.maxRollbacksPerDeployment ??
                        existing.maxRollbacksPerDeployment,
                }
                const invalid = validatePolicy(next, existing.environment)
                if (invalid !== null) {
                    return yield* Effect.fail(
                        sloRollbackRefused('invalid_policy', invalid)
                    )
                }
                const updated = yield* database(() =>
                    repository.updatePolicy({
                        policyId: existing.id,
                        organizationId: existing.organizationId,
                        serviceId: existing.serviceId,
                        environment: existing.environment,
                        ...next,
                        maxRollbacksPerDeployment: 1,
                        actorId: input.actorId,
                        now,
                    })
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `SLO rollback policy '${input.policyId}' not found`,
                        })
                    )
                }
                return updated
            })
        }

        deletePolicy(input: {
            readonly organizationId: string
            readonly policyId: string
        }): ReturnType<SloRollbackServiceShape['deletePolicy']> {
            const repository = this.repository
            return database(() => repository.deletePolicy(input)).pipe(
                Effect.flatMap((deleted) =>
                    deleted
                        ? Effect.succeed({ deleted: true as const })
                        : Effect.fail(
                              new RuntimeNotFound({
                                  reason: `SLO rollback policy '${input.policyId}' not found`,
                              })
                          )
                )
            )
        }

        status(input: {
            readonly organizationId: string
            readonly policyId: string
            readonly limit?: number
        }): ReturnType<SloRollbackServiceShape['status']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const policy = yield* database(() =>
                    repository.getPolicy({
                        organizationId: input.organizationId,
                        policyId: input.policyId,
                    })
                )
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `SLO rollback policy '${input.policyId}' not found`,
                        })
                    )
                }
                const limit = Math.min(
                    100,
                    Math.max(1, Math.trunc(input.limit ?? 20))
                )
                const actions = yield* database(() =>
                    repository.listActions({
                        organizationId: input.organizationId,
                        policyId: input.policyId,
                        limit,
                    })
                )
                const list = [...actions]
                return {
                    policy,
                    latest: list[0] ?? null,
                    actions: list,
                }
            })
        }

        evaluate(input: {
            readonly organizationId: string
            readonly policyId: string
            readonly actorId: string | null
            readonly trigger: SloRollbackTrigger
        }): ReturnType<SloRollbackServiceShape['evaluate']> {
            const repository = this.repository
            const now = this.now()
            return Effect.gen({ self: this }, function* () {
                const policy = yield* database(() =>
                    repository.getPolicy({
                        organizationId: input.organizationId,
                        policyId: input.policyId,
                    })
                )
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `SLO rollback policy '${input.policyId}' not found`,
                        })
                    )
                }
                const persist = (
                    status: SloRollbackOutcome,
                    reason: string | null,
                    details: Record<string, unknown>,
                    extra: {
                        readonly fromDeploymentId?: string | null
                        readonly targetDeploymentId?: string | null
                        readonly rollbackDeploymentId?: string | null
                    } = {}
                ) =>
                    database(() =>
                        repository.insertAction({
                            organizationId: policy.organizationId,
                            policyId: policy.id,
                            serviceId: policy.serviceId,
                            environment: policy.environment,
                            trigger: input.trigger,
                            status,
                            rollbackAttempt: false,
                            fromDeploymentId: extra.fromDeploymentId ?? null,
                            targetDeploymentId:
                                extra.targetDeploymentId ?? null,
                            rollbackDeploymentId:
                                extra.rollbackDeploymentId ?? null,
                            reason,
                            actorId: input.actorId,
                            details,
                            now,
                        })
                    )

                if (!policy.enabled) {
                    const reason = 'Policy is disabled; evaluation skipped'
                    const action = yield* persist('disabled', reason, {
                        windows: [],
                    })
                    return evaluationResult({
                        policy,
                        status: 'disabled',
                        windows: [],
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: null,
                        targetDeploymentId: null,
                        rollbackDeploymentId: null,
                        reason,
                    })
                }

                const observations: {
                    readonly windowSeconds: number
                    readonly samples: number
                    readonly good: number
                }[] = []
                for (const window of policy.windows) {
                    const from = new Date(
                        now.getTime() - window.windowSeconds * 1000
                    )
                    const stats = yield* database(() =>
                        repository.readWindowStats({
                            organizationId: policy.organizationId,
                            serviceId: policy.serviceId,
                            environment: policy.environment,
                            metric: policy.objective.metric,
                            comparator: policy.objective.comparator,
                            threshold: policy.objective.threshold,
                            from,
                            to: now,
                        })
                    )
                    observations.push({
                        windowSeconds: window.windowSeconds,
                        samples: stats.samples,
                        good: stats.good,
                    })
                }

                const evaluation = evaluateSloRollbackWindows({
                    objective: policy.objective,
                    windows: policy.windows,
                    observations,
                    minRequests: policy.minRequests,
                })

                if (evaluation.decision !== 'breach') {
                    const status: SloRollbackOutcome = evaluation.decision
                    const action = yield* persist(status, evaluation.reason, {
                        windows: evaluation.windows,
                    })
                    return evaluationResult({
                        policy,
                        status,
                        windows: evaluation.windows,
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: null,
                        targetDeploymentId: null,
                        rollbackDeploymentId: null,
                        reason: evaluation.reason,
                    })
                }

                const lastAttempt = yield* database(() =>
                    repository.findLastRollbackAttempt({
                        organizationId: policy.organizationId,
                        policyId: policy.id,
                    })
                )
                const lastAttemptAt =
                    lastAttempt === null
                        ? null
                        : new Date(lastAttempt.createdAt)
                if (
                    isSloRollbackCoolingDown({
                        lastAttemptAt,
                        now,
                        cooldownSeconds: policy.cooldownSeconds,
                    })
                ) {
                    const reason = `Cooldown of ${String(policy.cooldownSeconds)}s is active after the last rollback attempt at ${lastAttempt?.createdAt ?? 'unknown'}`
                    const action = yield* persist('cooldown_active', reason, {
                        windows: evaluation.windows,
                        lastAttemptAt: lastAttempt?.createdAt ?? null,
                    })
                    return evaluationResult({
                        policy,
                        status: 'cooldown_active',
                        windows: evaluation.windows,
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: null,
                        targetDeploymentId: null,
                        rollbackDeploymentId: null,
                        reason,
                    })
                }

                const deployments: readonly SloRollbackDeploymentCandidate[] =
                    yield* database(() =>
                        repository.findLatestSuccessfulDeployments({
                            organizationId: policy.organizationId,
                            serviceId: policy.serviceId,
                            environment: policy.environment,
                            limit: 2,
                        })
                    )
                const current = deployments[0]
                const target = deployments[1]
                if (current === undefined || target === undefined) {
                    const reason =
                        current === undefined
                            ? `Service '${policy.serviceId}' has no successful deployment in environment '${policy.environment}' to roll back from`
                            : `Service '${policy.serviceId}' has no prior successful deployment in environment '${policy.environment}' to roll back to`
                    const action = yield* persist(
                        'no_rollback_target',
                        reason,
                        {
                            windows: evaluation.windows,
                            deployments: deployments.map(
                                (deployment) => deployment.id
                            ),
                        }
                    )
                    return evaluationResult({
                        policy,
                        status: 'no_rollback_target',
                        windows: evaluation.windows,
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: current?.id ?? null,
                        targetDeploymentId: null,
                        rollbackDeploymentId: null,
                        reason,
                    })
                }

                const attempts = yield* database(() =>
                    repository.countRollbackAttempts({
                        organizationId: policy.organizationId,
                        fromDeploymentId: current.id,
                    })
                )
                if (attempts >= policy.maxRollbacksPerDeployment) {
                    const reason = `Deployment '${current.id}' already reached its limit of ${String(policy.maxRollbacksPerDeployment)} rollback attempt(s)`
                    const action = yield* persist(
                        'max_rollbacks_reached',
                        reason,
                        {
                            windows: evaluation.windows,
                            fromDeploymentId: current.id,
                        },
                        { fromDeploymentId: current.id }
                    )
                    return evaluationResult({
                        policy,
                        status: 'max_rollbacks_reached',
                        windows: evaluation.windows,
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: current.id,
                        targetDeploymentId: target.id,
                        rollbackDeploymentId: null,
                        reason,
                    })
                }

                const breachReason = `SLO burn-rate breach: ${evaluation.reason ?? 'burn-rate threshold exceeded'}`
                const claimed = yield* database(() =>
                    repository.claimRollbackAction({
                        organizationId: policy.organizationId,
                        policyId: policy.id,
                        serviceId: policy.serviceId,
                        environment: policy.environment,
                        trigger: input.trigger,
                        status: 'rollback_claimed',
                        rollbackAttempt: true,
                        fromDeploymentId: current.id,
                        targetDeploymentId: target.id,
                        reason: breachReason,
                        actorId: input.actorId,
                        details: { windows: evaluation.windows },
                        now,
                    })
                )
                if (claimed === null) {
                    const reason = `Deployment '${current.id}' was concurrently claimed for a rollback; max one rollback per deployment`
                    const action = yield* persist(
                        'max_rollbacks_reached',
                        reason,
                        {
                            windows: evaluation.windows,
                            fromDeploymentId: current.id,
                        },
                        { fromDeploymentId: current.id }
                    )
                    return evaluationResult({
                        policy,
                        status: 'max_rollbacks_reached',
                        windows: evaluation.windows,
                        evaluatedAt: now,
                        actionId: action.id,
                        fromDeploymentId: current.id,
                        targetDeploymentId: target.id,
                        rollbackDeploymentId: null,
                        reason,
                    })
                }

                const executor = yield* SloRollbackExecutor
                const replay = yield* executor.replay({
                    fromDeploymentId: current.id,
                    targetDeploymentId: target.id,
                    reason: breachReason,
                })
                const finalStatus: SloRollbackOutcome = replay.ok
                    ? 'rollback_queued'
                    : replay.status
                const finalReason = replay.ok
                    ? breachReason
                    : `${replay.status === 'rollback_refused' ? 'Rollback refused' : 'Rollback failed'}: ${replay.reason}`
                const finished = yield* database(() =>
                    repository.finishAction({
                        organizationId: policy.organizationId,
                        actionId: claimed.id,
                        status: finalStatus,
                        rollbackDeploymentId: replay.ok
                            ? replay.rollbackDeploymentId
                            : null,
                        reason: finalReason,
                        details: {
                            windows: evaluation.windows,
                            replay: replay.ok
                                ? {
                                      rollbackDeploymentId:
                                          replay.rollbackDeploymentId,
                                  }
                                : {
                                      status: replay.status,
                                      reason: replay.reason,
                                  },
                        },
                        now,
                    })
                )
                if (finished === null) {
                    return yield* Effect.fail(
                        new Error(
                            `SLO rollback action '${claimed.id}' could not be updated`
                        )
                    )
                }
                return evaluationResult({
                    policy,
                    status: finalStatus,
                    windows: evaluation.windows,
                    evaluatedAt: now,
                    actionId: claimed.id,
                    fromDeploymentId: current.id,
                    targetDeploymentId: target.id,
                    rollbackDeploymentId: replay.ok
                        ? replay.rollbackDeploymentId
                        : null,
                    reason: finalReason,
                })
            })
        }

        evaluateEnabled(input?: {
            readonly limit?: number
        }): ReturnType<SloRollbackServiceShape['evaluateEnabled']> {
            const repository = this.repository
            const limit = Math.min(
                500,
                Math.max(1, Math.trunc(input?.limit ?? 100))
            )
            return Effect.gen({ self: this }, function* () {
                const policies = yield* database(() =>
                    repository.listEnabledPolicies({ limit })
                )
                const results: SloRollbackEvaluationResult[] = []
                const failures: {
                    readonly policyId: string
                    readonly reason: string
                }[] = []
                for (const policy of policies) {
                    const outcome = yield* this.evaluate({
                        organizationId: policy.organizationId,
                        policyId: policy.id,
                        actorId: null,
                        trigger: 'scheduler',
                    }).pipe(Effect.result)
                    if (outcome._tag === 'Success') {
                        results.push(outcome.success)
                    } else {
                        failures.push({
                            policyId: policy.id,
                            reason:
                                outcome.failure instanceof Error
                                    ? outcome.failure.message
                                    : String(outcome.failure),
                        })
                    }
                }
                return {
                    evaluated: results.length,
                    results,
                    failures,
                }
            })
        }
    }
}
