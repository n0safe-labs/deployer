import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { ManagedDatabaseNonDockerRepository } from './managed-database-non-docker.repository'
import { ManagedDatabaseNonDockerLifecycleService } from './managed-database-non-docker.service'

import type {
    ManagedDatabaseRuntimeOperationStatus,
    ManagedDatabaseRuntimeProvider,
    ManagedDatabaseRuntimeResourceStatus,
} from './managed-database-non-docker.rules'

export const MANAGED_DATABASE_NON_DOCKER_RECONCILE_LEASE =
    'runtime/managed-database-non-docker-reconcile'
export const MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_INTERVAL_MS =
    5 * 60 * 1000
export const MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_BATCH_SIZE = 25
export const MANAGED_DATABASE_NON_DOCKER_RECONCILE_MAX_BATCH_SIZE = 100

export type ManagedDatabaseNonDockerReconcileConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchSize: number
}

export type ManagedDatabaseNonDockerReconcileWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type ManagedDatabaseNonDockerReconcileItemResult = {
    readonly managedDatabaseId: string
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly idempotencyKey: string
    readonly operationId: string | null
    readonly operationStatus: ManagedDatabaseRuntimeOperationStatus | null
    readonly resourceStatus: ManagedDatabaseRuntimeResourceStatus | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
}

export type ManagedDatabaseNonDockerReconcileTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly bucket: number | null
    readonly examined: number
    readonly succeeded: number
    readonly failed: number
    readonly refused: number
    readonly items: readonly ManagedDatabaseNonDockerReconcileItemResult[]
    readonly error: string | null
}

export type ManagedDatabaseNonDockerReconcileWorkerRequirements =
    | ManagedDatabaseNonDockerRepository
    | ManagedDatabaseNonDockerLifecycleService
    | ControlPlaneLeaderService

export type ManagedDatabaseNonDockerReconcileWorkerShape =
    ServiceLifecycleShape<ManagedDatabaseNonDockerReconcileWorkerRequirements> & {
        readonly config: ManagedDatabaseNonDockerReconcileConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            ManagedDatabaseNonDockerReconcileTickResult,
            never,
            ManagedDatabaseNonDockerReconcileWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            ManagedDatabaseNonDockerReconcileWorkerRequirements
        >
    }

const trimmedEnv = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const next = value.trim()
    return next.length > 0 ? next : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmedEnv(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Env-configurable cadence/batch policy for the reconcile worker. */
export function resolveManagedDatabaseNonDockerReconcileConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): ManagedDatabaseNonDockerReconcileConfig {
    const enabledRaw = trimmedEnv(
        env.MANAGED_DATABASE_NON_DOCKER_RECONCILE_ENABLED
    )
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.MANAGED_DATABASE_NON_DOCKER_RECONCILE_INTERVAL_MS,
            MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_INTERVAL_MS
        ),
        batchSize: Math.min(
            MANAGED_DATABASE_NON_DOCKER_RECONCILE_MAX_BATCH_SIZE,
            positiveInt(
                env.MANAGED_DATABASE_NON_DOCKER_RECONCILE_BATCH_SIZE,
                MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_BATCH_SIZE
            )
        ),
    }
}

/** Deterministic per-bucket idempotency key; replays within a window never re-run the adapter. */
export function managedDatabaseNonDockerReconcileKey(bucket: number): string {
    return `non-docker-reconcile:${String(bucket)}`
}

function causeText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return causeText(squashed)
    }
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function failureText(cause: unknown): string {
    const text = causeText(cause)
    return text.length > 0 ? text : 'Managed database runtime reconcile failed'
}

function skippedResult(
    reason: string,
    bucket: number | null = null
): ManagedDatabaseNonDockerReconcileTickResult {
    return {
        ran: false,
        skipped: true,
        reason,
        bucket,
        examined: 0,
        succeeded: 0,
        failed: 0,
        refused: 0,
        items: [],
        error: null,
    }
}

function errorResult(
    error: string,
    bucket: number | null
): ManagedDatabaseNonDockerReconcileTickResult {
    return {
        ran: false,
        skipped: false,
        reason: null,
        bucket,
        examined: 0,
        succeeded: 0,
        failed: 0,
        refused: 0,
        items: [],
        error,
    }
}

/**
 * Sleep-first non-Docker managed database reconcile worker.
 *
 * Each tick takes the named control-plane lease, reads a bounded batch of
 * active/provisioning/failed resources that already have a persisted operation
 * and calls the lifecycle service's `reconcile` with a deterministic
 * per-resource-per-window idempotency key. Refusals, failures and store errors
 * are recorded in the result and logged; they never crash the host loop.
 */
export class ManagedDatabaseNonDockerReconcileWorker extends Context.Service<
    ManagedDatabaseNonDockerReconcileWorker,
    ManagedDatabaseNonDockerReconcileWorkerShape
>()('runtime/ManagedDatabaseNonDockerReconcileWorker') {
    static readonly live = class ManagedDatabaseNonDockerReconcileWorkerImpl implements ManagedDatabaseNonDockerReconcileWorkerShape {
        readonly config: ManagedDatabaseNonDockerReconcileConfig
        private readonly now: () => Date

        constructor(
            options: ManagedDatabaseNonDockerReconcileWorkerOptions = {}
        ) {
            this.config = resolveManagedDatabaseNonDockerReconcileConfig(
                options.env
            )
            this.now = options.now ?? (() => new Date())
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<ManagedDatabaseNonDockerReconcileWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return skippedResult('disabled')
                }
                const now = input?.now ?? this.now()
                const bucket = Math.floor(
                    now.getTime() / this.config.intervalMs
                )
                const leader = yield* ControlPlaneLeaderService
                const acquired = yield* leader
                    .tryAcquire(MANAGED_DATABASE_NON_DOCKER_RECONCILE_LEASE)
                    .pipe(
                        Effect.map((value) => ({ ok: true as const, value })),
                        Effect.catchCause((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                error: causeText(cause),
                            })
                        )
                    )
                if (!acquired.ok) {
                    yield* Effect.logWarning(
                        `managed database non-Docker reconcile lease failed: ${acquired.error}`
                    )
                    return errorResult(acquired.error, bucket)
                }
                if (!acquired.value) {
                    return skippedResult('lease_held', bucket)
                }

                const repository = yield* ManagedDatabaseNonDockerRepository
                const listed = yield* Effect.tryPromise({
                    try: (signal) => {
                        signal.throwIfAborted()
                        return repository
                            .listReconcileCandidates({
                                limit: this.config.batchSize,
                            })
                            .then((candidates) => {
                                signal.throwIfAborted()
                                return candidates
                            })
                    },
                    catch: (cause) => causeText(cause),
                }).pipe(
                    Effect.map((candidates) => ({
                        ok: true as const,
                        candidates,
                    })),
                    Effect.catch((error) =>
                        Effect.succeed({ ok: false as const, error })
                    )
                )
                if (!listed.ok) {
                    yield* Effect.logWarning(
                        `managed database non-Docker reconcile candidate read failed: ${listed.error}`
                    )
                    return errorResult(listed.error, bucket)
                }

                const service = yield* ManagedDatabaseNonDockerLifecycleService
                const idempotencyKey =
                    managedDatabaseNonDockerReconcileKey(bucket)
                const items: ManagedDatabaseNonDockerReconcileItemResult[] = []
                let succeeded = 0
                let failed = 0
                let refused = 0

                for (const resource of listed.candidates) {
                    const outcome = yield* service
                        .reconcile({
                            organizationId: resource.organizationId,
                            managedDatabaseId: resource.managedDatabaseId,
                            provider: resource.provider,
                            idempotencyKey,
                            ...(resource.clusterId === null
                                ? {}
                                : { clusterId: resource.clusterId }),
                            ...(resource.namespace === null
                                ? {}
                                : { namespace: resource.namespace }),
                        })
                        .pipe(
                            Effect.map((value) => ({
                                ok: true as const,
                                value,
                            })),
                            Effect.catchCause((cause) =>
                                Effect.succeed({
                                    ok: false as const,
                                    error: failureText(cause),
                                })
                            )
                        )
                    if (!outcome.ok) {
                        failed += 1
                        items.push({
                            managedDatabaseId: resource.managedDatabaseId,
                            provider: resource.provider,
                            idempotencyKey,
                            operationId: null,
                            operationStatus: null,
                            resourceStatus: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                            error: outcome.error,
                        })
                        yield* Effect.logWarning(
                            `managed database non-Docker reconcile failed: database=${resource.managedDatabaseId} provider=${resource.provider} error=${outcome.error}`
                        )
                        continue
                    }
                    const operation = outcome.value.operation
                    const updated = outcome.value.resource
                    const refusalCode =
                        operation.refusalCode ?? updated?.refusalCode ?? null
                    const dependency =
                        operation.dependency ?? updated?.dependency ?? null
                    const manualPath =
                        operation.manualPath ?? updated?.manualPath ?? null
                    const resourceStatus = updated?.status ?? null
                    const error =
                        operation.status === 'refused'
                            ? (operation.error ??
                              'Managed database runtime operation was refused')
                            : operation.status === 'failed' ||
                                resourceStatus === 'failed'
                              ? (updated?.error ??
                                operation.error ??
                                'Provider reported failed status')
                              : null
                    const item: ManagedDatabaseNonDockerReconcileItemResult = {
                        managedDatabaseId: resource.managedDatabaseId,
                        provider: resource.provider,
                        idempotencyKey,
                        operationId: operation.id,
                        operationStatus: operation.status,
                        resourceStatus,
                        refusalCode,
                        dependency,
                        manualPath,
                        error,
                    }
                    items.push(item)
                    if (operation.status === 'refused') {
                        refused += 1
                        yield* Effect.logWarning(
                            `managed database non-Docker reconcile refused: database=${resource.managedDatabaseId} provider=${resource.provider} refusalCode=${refusalCode ?? 'none'} dependency=${dependency ?? 'none'} manualPath=${manualPath ?? 'none'} error=${error ?? ''}`
                        )
                    } else if (
                        operation.status === 'failed' ||
                        resourceStatus === 'failed'
                    ) {
                        failed += 1
                        yield* Effect.logWarning(
                            `managed database non-Docker reconcile reported failure: database=${resource.managedDatabaseId} provider=${resource.provider} status=${resourceStatus ?? operation.status} error=${error ?? ''}`
                        )
                    } else {
                        succeeded += 1
                    }
                }

                return {
                    ran: true,
                    skipped: false,
                    reason: null,
                    bucket,
                    examined: listed.candidates.length,
                    succeeded,
                    failed,
                    refused,
                    items,
                    error: null,
                }
            })
        }

        run(): ReturnType<ManagedDatabaseNonDockerReconcileWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'managed database non-Docker reconcile worker is disabled'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `managed database non-Docker reconcile tick failed: ${causeText(cause)}`
                                )
                            )
                        )
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}
