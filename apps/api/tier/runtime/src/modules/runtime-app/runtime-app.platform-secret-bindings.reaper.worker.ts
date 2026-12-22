import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { RuntimeAppPlatformSecretBindingsRepository } from './runtime-app.platform-secret-bindings.repository'

import type { RuntimePlatformSecretBindingExpiredRecord } from './runtime-app.platform-secret-bindings.repository'

export const RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_LEASE =
    'runtime/platform-secret-binding-reaper'
export const RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_INTERVAL_MS = 60_000
export const RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_BATCH_LIMIT = 100
export const RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_MAX_BATCH_LIMIT = 1_000

export type RuntimeAppPlatformSecretBindingReaperConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchLimit: number
}

export type RuntimeAppPlatformSecretBindingReaperWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type RuntimeAppPlatformSecretBindingReaperTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly expired: number
    readonly expiredBindingIds: readonly string[]
    readonly error: string | null
}

export type RuntimeAppPlatformSecretBindingReaperRequirements =
    RuntimeAppPlatformSecretBindingsRepository | ControlPlaneLeaderService

export type RuntimeAppPlatformSecretBindingReaperWorkerShape =
    ServiceLifecycleShape<RuntimeAppPlatformSecretBindingReaperRequirements> & {
        readonly config: RuntimeAppPlatformSecretBindingReaperConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppPlatformSecretBindingReaperTickResult,
            never,
            RuntimeAppPlatformSecretBindingReaperRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppPlatformSecretBindingReaperRequirements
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

/** Env-configurable schedule and batch bound for the expired binding reaper. */
export function resolveRuntimeAppPlatformSecretBindingReaperConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppPlatformSecretBindingReaperConfig {
    const enabledRaw = trimmedEnv(
        env.RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_ENABLED
    )
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_INTERVAL_MS,
            RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_INTERVAL_MS
        ),
        batchLimit: Math.min(
            RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_MAX_BATCH_LIMIT,
            positiveInt(
                env.RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_BATCH_LIMIT,
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_BATCH_LIMIT
            )
        ),
    }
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

function expiryAuditEvent(
    row: RuntimePlatformSecretBindingExpiredRecord,
    now: Date
) {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        action: 'secret_binding.expire',
        resourceType: 'secret_binding',
        resourceId: row.id,
        outcome: 'allowed' as const,
        reason: 'binding_expired',
        requestId: null,
        traceparent: null,
        leaseId: null,
        metadata: {
            platformSecretKey: row.platformSecretKey,
            expiresAt: row.expiresAt.toISOString(),
        },
        createdAt: now,
    }
}

/**
 * Sleep-first worker that marks due active platform-secret bindings expired in
 * bounded batches under the named control-plane lease. Audit/log failures are
 * reported without crashing the loop; unleased replicas skip their tick.
 */
export class RuntimeAppPlatformSecretBindingReaperWorker extends Context.Service<
    RuntimeAppPlatformSecretBindingReaperWorker,
    RuntimeAppPlatformSecretBindingReaperWorkerShape
>()('runtime/RuntimeAppPlatformSecretBindingReaperWorker') {
    static readonly live = class RuntimeAppPlatformSecretBindingReaperWorkerImpl implements RuntimeAppPlatformSecretBindingReaperWorkerShape {
        readonly config: RuntimeAppPlatformSecretBindingReaperConfig
        private readonly now: () => Date

        constructor(
            options: RuntimeAppPlatformSecretBindingReaperWorkerOptions = {}
        ) {
            this.config = resolveRuntimeAppPlatformSecretBindingReaperConfig(
                options.env
            )
            this.now = options.now ?? (() => new Date())
        }

        onModuleInit(): Effect.Effect<void> {
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            return Effect.void
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<
            RuntimeAppPlatformSecretBindingReaperWorkerShape['tick']
        > {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        expired: 0,
                        expiredBindingIds: [],
                        error: null,
                    }
                }
                const now = input?.now ?? this.now()
                const leader = yield* ControlPlaneLeaderService
                const acquired = yield* leader
                    .tryAcquire(
                        RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_LEASE
                    )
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
                        `platform secret binding reaper lease failed: ${acquired.error}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        expired: 0,
                        expiredBindingIds: [],
                        error: acquired.error,
                    }
                }
                if (!acquired.value) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'lease_held',
                        expired: 0,
                        expiredBindingIds: [],
                        error: null,
                    }
                }
                const repository =
                    yield* RuntimeAppPlatformSecretBindingsRepository
                if (repository.expireExpiredBindings === undefined) {
                    yield* Effect.logWarning(
                        'platform secret binding reaper repository method is unavailable'
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        expired: 0,
                        expiredBindingIds: [],
                        error: 'reaper_unavailable',
                    }
                }
                const expiredResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result: RuntimePlatformSecretBindingExpiredRecord[] =
                                await (repository.expireExpiredBindings?.({
                                    now,
                                    limit: this.config.batchLimit,
                                }) ?? [])
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => causeText(cause),
                    })
                )
                if (expiredResult._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `platform secret binding reaper tick failed: ${expiredResult.failure}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        expired: 0,
                        expiredBindingIds: [],
                        error: expiredResult.failure,
                    }
                }
                const rows = expiredResult.success
                for (const row of rows) {
                    yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            await repository.recordAudit(
                                expiryAuditEvent(row, now)
                            )
                            signal.throwIfAborted()
                        },
                        catch: (cause) => causeText(cause),
                    }).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `platform secret binding expiry audit failed: ${causeText(cause)}`
                            )
                        )
                    )
                }
                if (rows.length > 0) {
                    yield* Effect.logInfo(
                        `platform secret binding reaper expired ${String(rows.length)} binding(s)`
                    )
                }
                return {
                    ran: true,
                    skipped: false,
                    reason: null,
                    expired: rows.length,
                    expiredBindingIds: rows.map((row) => row.id),
                    error: null,
                }
            })
        }

        run(): ReturnType<
            RuntimeAppPlatformSecretBindingReaperWorkerShape['run']
        > {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime-app platform secret binding reaper worker is disabled'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `platform secret binding reaper tick failed: ${causeText(cause)}`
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
