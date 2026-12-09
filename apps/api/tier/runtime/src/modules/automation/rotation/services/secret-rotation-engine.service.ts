import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    attemptNumber,
    evaluateRotationHealth,
    leaseExpiresAt,
    nextAttemptAt,
    nextRotationAt,
    parseRotationTarget,
    SECRET_ROTATION_STALE_GRACE_SECONDS,
    unsupportedKindReason,
    type RotationHealthDecision,
    type RotationHealthStatus,
    type RotationTarget,
} from '../rotation.rules'
import {
    SecretRotationRepository,
    type SecretLease,
    type SecretRotationPolicy,
    type SecretRotationRun,
    type SecretRotationState,
} from '../repositories/secret-rotation.repository'
import { ApiKeyRotationTarget } from '../targets/api-key-rotation.target'
import { EnvironmentVariableRotationTarget } from '../targets/environment-variable-rotation.target'
import { ManagedDatabaseRotationTarget } from '../targets/managed-database-rotation.target'
import { ProviderCredentialRotationTarget } from '../targets/provider-credential-rotation.target'
import { rotationReason } from '../targets/rotation-target.types'

import { SecretRotationNotifier } from './secret-rotation.notifier'

import type { RotationTargetResult } from '../targets/rotation-target.types'

export type SecretRotationEngineDeps =
    | SecretRotationRepository
    | EnvironmentVariableRotationTarget
    | ApiKeyRotationTarget
    | ManagedDatabaseRotationTarget
    | ProviderCredentialRotationTarget
    | SecretRotationNotifier
    | DockerEngine
    | PlatformSecret
    | ServiceClient
    | RuntimeDb
    | RuntimeDatabasePort

export type RotationTrigger = 'schedule' | 'manual'

export type RotationHealthView = {
    readonly decision: RotationHealthDecision
    readonly state: SecretRotationState | null
    readonly graceSeconds: number
    readonly overduePolicies: number
    readonly stalePolicies: number
}

export type SecretRotationEngineShape = {
    /**
     * Run ONE rotation for a policy. The run row is opened `running` and always
     * reaches a terminal state: succeeded, failed (with bounded backoff),
     * unsupported (terminal, leaves the retry loop) or skipped.
     */
    readonly rotatePolicy: (
        policyId: string,
        options: {
            readonly trigger: RotationTrigger
            readonly now: Date
            readonly actorId?: string | null
        }
    ) => Effect.Effect<
        SecretRotationRun | null,
        RuntimeNotFound | RuntimeConflict,
        SecretRotationEngineDeps
    >
    /**
     * Expire leases whose time passed and alert once per newly stale credential.
     * A policy with an expired newest lease and no replacement is STALE, not
     * healthy: the scheduler ticking is not proof the credential is current.
     */
    readonly sweepExpiredLeases: (now: Date) => Effect.Effect<
        {
            readonly expired: readonly SecretLease[]
            readonly stale: number
        },
        never,
        SecretRotationEngineDeps
    >
    readonly health: (
        now: Date
    ) => Effect.Effect<RotationHealthView, never, SecretRotationEngineDeps>
}

/** The scheduler's view when its state row has never been written. */
const emptyState: SecretRotationState = {
    id: 'default',
    leaseOwner: null,
    leaseExpiresAt: null,
    lastTickAt: null,
    lastSuccessAt: null,
    lastError: null,
    updatedAt: new Date(0),
}

/**
 * The rotation engine.
 *
 * It owns the DECISION, not the credential: an adapter rotates and the engine
 * records the lease, the policy's next due time and the run's terminal outcome.
 * A failure is never a thrown defect — it is a `failed` run with a bounded
 * backoff, and an unsupported target is terminal so it cannot spin forever.
 */
export class SecretRotationEngine extends Context.Service<
    SecretRotationEngine,
    SecretRotationEngineShape
>()('runtime/SecretRotationEngine') {
    static readonly live = class SecretRotationEngineImpl implements SecretRotationEngineShape {
        /** Dispatch one target to its adapter, turning a defect into a typed failure. */
        private dispatch(
            target: RotationTarget,
            policy: SecretRotationPolicy,
            runId: string
        ): Effect.Effect<
            RotationTargetResult,
            never,
            SecretRotationEngineDeps
        > {
            const context = {
                target,
                policyId: policy.id,
                policyName: policy.name,
                organizationId: policy.organizationId,
                runId,
            }
            const run = Effect.gen(function* () {
                switch (target.kind) {
                    case 'environment_variable': {
                        const adapter = yield* EnvironmentVariableRotationTarget
                        return yield* adapter.rotate({
                            ...context,
                            target,
                        })
                    }
                    case 'api_key': {
                        const adapter = yield* ApiKeyRotationTarget
                        return yield* adapter.rotate({ ...context, target })
                    }
                    case 'managed_database_user': {
                        const adapter = yield* ManagedDatabaseRotationTarget
                        return yield* adapter.rotate({ ...context, target })
                    }
                    case 'provider_credential': {
                        const adapter = yield* ProviderCredentialRotationTarget
                        return yield* adapter.rotate({ ...context, target })
                    }
                }
            })
            return run.pipe(
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        status: 'failed' as const,
                        reason: `the rotation adapter crashed: ${rotationReason(
                            cause
                        )}`,
                    })
                )
            )
        }

        rotatePolicy(
            policyId: string,
            options: {
                readonly trigger: RotationTrigger
                readonly now: Date
                readonly actorId?: string | null
            }
        ): ReturnType<SecretRotationEngineShape['rotatePolicy']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* SecretRotationRepository
                const notifier = yield* SecretRotationNotifier

                const policy = yield* repository.findPolicyById(policyId)
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${policyId}" was not found`,
                        })
                    )
                }
                if (
                    options.trigger === 'schedule' &&
                    (policy.status !== 'active' || !policy.enabled)
                ) {
                    // A paused/unsupported policy is not due; the scheduler only
                    // asks for active ones, and a peer that raced a pause skips.
                    return null
                }

                const parsed = parseRotationTarget(
                    policy.targetKind,
                    policy.targetRef
                )
                const terminalReason =
                    unsupportedKindReason(policy.targetKind) ??
                    (parsed.ok ? null : parsed.reason)

                const latest = yield* repository.latestRun(policy.id)
                const attempt =
                    latest !== null &&
                    latest.status === 'failed' &&
                    latest.attempt > 0
                        ? attemptNumber(latest.attempt)
                        : 1

                const detail: Record<string, unknown> = {
                    trigger: options.trigger,
                    targetKind: policy.targetKind,
                    attempt,
                    ...(options.actorId === null ||
                    options.actorId === undefined
                        ? {}
                        : { actorId: options.actorId }),
                }
                if (parsed.ok) detail.target = parsed.target

                const run = yield* repository.startRun({
                    policyId: policy.id,
                    attempt,
                    detail,
                })

                if (terminalReason !== null) {
                    yield* repository.markUnsupported(policy.id, terminalReason)
                    const notified = yield* notifier.notify({
                        event: 'secret-rotation.unsupported',
                        policyId: policy.id,
                        policyName: policy.name,
                        targetKind: policy.targetKind,
                        message: terminalReason,
                        dedupeKey: run.id,
                    })
                    const finished = yield* repository.finishRun(run.id, {
                        status: 'unsupported',
                        error: terminalReason,
                        detail: {
                            ...detail,
                            notified,
                            retry: false,
                        },
                    })
                    return finished
                }
                if (!parsed.ok) {
                    // Unreachable: the parse failure is folded into terminalReason.
                    return null
                }

                const result = yield* this.dispatch(
                    parsed.target,
                    policy,
                    run.id
                )

                if (result.status === 'unsupported') {
                    yield* repository.markUnsupported(policy.id, result.reason)
                    const notified = yield* notifier.notify({
                        event: 'secret-rotation.unsupported',
                        policyId: policy.id,
                        policyName: policy.name,
                        targetKind: policy.targetKind,
                        message: result.reason,
                        dedupeKey: run.id,
                    })
                    return yield* repository.finishRun(run.id, {
                        status: 'unsupported',
                        error: result.reason,
                        detail: { ...detail, notified, retry: false },
                    })
                }

                if (result.status === 'failed') {
                    const retryAt = nextAttemptAt(options.now, attempt)
                    yield* repository.markFailed(policy.id, {
                        reason: result.reason,
                        nextRotationAt: retryAt,
                    })
                    const notified = yield* notifier.notify({
                        event: 'secret-rotation.failed',
                        policyId: policy.id,
                        policyName: policy.name,
                        targetKind: policy.targetKind,
                        attempt,
                        message: result.reason,
                        dedupeKey: run.id,
                    })
                    return yield* repository.finishRun(run.id, {
                        status: 'failed',
                        error: result.reason,
                        detail: {
                            ...detail,
                            notified,
                            retryAt: retryAt.toISOString(),
                        },
                    })
                }

                const expiresAt = leaseExpiresAt(
                    options.now,
                    policy.intervalSeconds,
                    policy.leaseTtlSeconds
                )

                // The new credential is recorded BEFORE the previous lease is
                // superseded: a failed insert must leave the old credential in
                // place, not erase the only lease the policy has.
                const issued = yield* repository
                    .issueLease({
                        policyId: policy.id,
                        organizationId: policy.organizationId,
                        targetKind: policy.targetKind,
                        targetRef: policy.targetRef,
                        issuedAt: options.now,
                        expiresAt,
                        credential: result.credential ?? null,
                    })
                    .pipe(Effect.result)
                if (issued._tag === 'Failure') {
                    const retryAt = nextAttemptAt(options.now, attempt)
                    yield* repository
                        .markFailed(policy.id, {
                            reason: issued.failure.publicMessage(),
                            nextRotationAt: retryAt,
                        })
                        .pipe(Effect.ignore)
                    const reason = result.credential
                        ? `the rotated credential could not be sealed into a lease (${issued.failure.publicMessage()}); the replacement returned by the owner must be revoked, because the platform cannot recover it`
                        : `the rotated credential could not be recorded (${issued.failure.publicMessage()})`
                    const notified = yield* notifier.notify({
                        event: 'secret-rotation.failed',
                        policyId: policy.id,
                        policyName: policy.name,
                        targetKind: policy.targetKind,
                        attempt,
                        message: reason,
                        dedupeKey: run.id,
                    })
                    return yield* repository.finishRun(run.id, {
                        status: 'failed',
                        error: reason,
                        detail: {
                            ...detail,
                            notified,
                            retryAt: retryAt.toISOString(),
                            adapterDetail: result.detail,
                        },
                    })
                }

                const superseded = yield* repository
                    .supersedeActiveLeases(
                        policy.id,
                        options.now,
                        issued.success.id
                    )
                    .pipe(Effect.catch(() => Effect.succeed(0)))

                yield* repository.markRotated(policy.id, {
                    rotatedAt: options.now,
                    nextRotationAt: nextRotationAt(
                        options.now,
                        policy.intervalSeconds
                    ),
                })

                return yield* repository.finishRun(run.id, {
                    status: 'succeeded',
                    leaseId: issued.success.id,
                    detail: {
                        ...detail,
                        leaseId: issued.success.id,
                        leaseExpiresAt: expiresAt.toISOString(),
                        supersededLeases: superseded,
                        ...result.detail,
                    },
                })
            })
        }

        sweepExpiredLeases(
            now: Date
        ): ReturnType<SecretRotationEngineShape['sweepExpiredLeases']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const notifier = yield* SecretRotationNotifier
                const expired = yield* repository
                    .expireLeases(now)
                    .pipe(Effect.catch(() => Effect.succeed([])))

                let stale = 0
                for (const lease of expired) {
                    const replacement = yield* repository
                        .activeLease(lease.policyId)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (replacement !== null) continue
                    stale += 1

                    const policy = yield* repository
                        .findPolicyById(lease.policyId)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    const message = policy
                        ? `the lease for "${policy.name}" expired at ${lease.expiresAt.toISOString()} and no replacement was issued`
                        : `a rotation lease expired at ${lease.expiresAt.toISOString()} and no replacement was issued`

                    const notified = yield* notifier.notify({
                        event: 'secret-rotation.stale',
                        policyId: lease.policyId,
                        policyName: policy?.name ?? null,
                        targetKind: lease.targetKind,
                        message,
                        dedupeKey: lease.id,
                    })
                    yield* repository
                        .recordLeaseEvent({
                            policyId: lease.policyId,
                            leaseId: lease.id,
                            detail: {
                                event: 'lease_expired',
                                expiredAt: lease.expiresAt.toISOString(),
                                notified,
                            },
                        })
                        .pipe(Effect.ignore)
                }

                return { expired, stale }
            })
        }

        health(now: Date): ReturnType<SecretRotationEngineShape['health']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const state = yield* repository
                    .readState()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                const decision = evaluateRotationHealth(
                    state ?? emptyState,
                    now,
                    SECRET_ROTATION_STALE_GRACE_SECONDS
                )
                const due = yield* repository
                    .duePolicies(now, 500)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const stalePolicies = yield* repository
                    .stalePolicies(now)
                    .pipe(Effect.catch(() => Effect.succeed(0)))
                return {
                    decision,
                    state,
                    graceSeconds: SECRET_ROTATION_STALE_GRACE_SECONDS,
                    overduePolicies: due.length,
                    stalePolicies,
                }
            })
        }
    }
}

/** The health status a scheduler should remember across ticks. */
export const healthStatusOf = (
    decision: RotationHealthDecision
): RotationHealthStatus => decision.status
