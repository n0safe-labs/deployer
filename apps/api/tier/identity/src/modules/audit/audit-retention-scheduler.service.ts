import { Context, Effect, Result } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type {
    RetentionEnforcementRunRow,
    RetentionEnforcementTrigger,
} from '@deployer/schema/global/platform/retention'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    AUTH_AUDIT_PRUNE_ROW_CAP,
    resolveAuthAuditRetention,
} from './audit-retention/audit-retention'
import { AuditRetentionRepository } from './audit-retention/audit-retention.repository'

export const AUTH_AUDIT_ENFORCEMENT_INTERVAL_ENV =
    'AUTH_AUDIT_ENFORCEMENT_INTERVAL_MS'
export const AUTH_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS = 6 * 60 * 60 * 1000
export const AUTH_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS = 60_000

export type AuthAuditRetentionRequirements =
    AuditRetentionRepository | DatabasePort

export type AuthAuditRetentionEnforceInput = {
    readonly trigger: RetentionEnforcementTrigger
    readonly actorUserId?: string | undefined
}

export type AuthAuditRetentionSchedulerShape =
    ServiceLifecycleShape<AuthAuditRetentionRequirements> & {
        /** One tick, exposed so a spec can run it without a timer. */
        readonly enforceOnce: () => Effect.Effect<
            void,
            never,
            AuthAuditRetentionRequirements
        >
        /**
         * One enforcement attempt that returns the ledger row it wrote. A
         * scheduled tick that loses the lock writes nothing and returns null;
         * a failed run still writes its failed row and returns it.
         */
        readonly enforce: (
            input: AuthAuditRetentionEnforceInput
        ) => Effect.Effect<
            RetentionEnforcementRunRow | null,
            never,
            AuthAuditRetentionRequirements
        >
    }

export type AuthAuditRetentionSchedulerOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
}

/**
 * Parse the worker interval.
 *
 * Same rule as the platform-audit worker: an unparsable value is the default,
 * a parseable value below the floor is raised to it. A typo must not turn a
 * six-hour sweep into a once-a-minute delete loop.
 */
export function readAuthAuditEnforcementIntervalMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env[AUTH_AUDIT_ENFORCEMENT_INTERVAL_ENV]
    if (raw === undefined) return AUTH_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return AUTH_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS
    }
    return Math.max(value, AUTH_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS)
}

function messageOf(cause: unknown): string {
    const raw =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' &&
                cause !== null &&
                'message' in cause &&
                typeof (cause as { readonly message?: unknown }).message ===
                    'string'
              ? (cause as { readonly message: string }).message
              : String(cause)
    const text = raw.trim() === '' ? String(cause) : raw
    return text.length > 1000 ? `${text.slice(0, 1000)}…` : text
}

/**
 * The scheduled auth-audit retention worker.
 *
 * ── WHY IT LIVES IN IDENTITY ────────────────────────────────────────────────
 * Identity owns `auth_audit_events`; the BFF must not prune another service's
 * table. The run ledger is global and explicitly allows the owning service to
 * write its own scope.
 *
 * ── WHY A FAILED TICK IS RECORDED, NOT THROWN ───────────────────────────────
 * The loop must survive a transient database failure; the next interval retries.
 * The failed run row is the visible record, and the log line names the same
 * message. A prune that deletes nothing but reports success would be worse than
 * the failure.
 *
 * ── WHY THE LOCK IS A TRY-LOCK ──────────────────────────────────────────────
 * Two identity replicas both tick. The prune transaction takes a PostgreSQL
 * advisory lock; the loser skips the tick without writing a row, because the
 * winner is about to write the evidence for that interval. A manual/dry-run
 * request takes the blocking lock instead, so it always has a row to return.
 */
export class AuthAuditRetentionScheduler extends Context.Service<
    AuthAuditRetentionScheduler,
    AuthAuditRetentionSchedulerShape
>()('identity/AuthAuditRetentionScheduler') {
    static readonly live = class AuthAuditRetentionSchedulerImpl implements AuthAuditRetentionSchedulerShape {
        constructor(
            private readonly options: AuthAuditRetentionSchedulerOptions = {}
        ) {}

        run(): Effect.Effect<void, unknown, AuthAuditRetentionRequirements> {
            return Effect.forever(
                this.enforceOnce()
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Auth audit retention tick failed: ${String(cause)}`
                            )
                        )
                    )
                    .pipe(
                        Effect.andThen(
                            Effect.sleep(
                                this.options.intervalMs ??
                                    readAuthAuditEnforcementIntervalMs()
                            )
                        )
                    )
            )
        }

        enforceOnce(): ReturnType<
            AuthAuditRetentionSchedulerShape['enforceOnce']
        > {
            return this.enforce({ trigger: 'scheduled' }).pipe(Effect.asVoid)
        }

        enforce(
            input: AuthAuditRetentionEnforceInput
        ): ReturnType<AuthAuditRetentionSchedulerShape['enforce']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AuditRetentionRepository
                const startedAt = this.options.now?.() ?? new Date()
                const trigger = input.trigger

                const loaded = yield* Effect.result(repository.policy())
                if (Result.isFailure(loaded)) {
                    return yield* this.recordFailure(
                        repository,
                        trigger,
                        startedAt,
                        `Could not read the auth_audit retention policy: ${messageOf(loaded.failure)}`
                    )
                }

                const resolution = resolveAuthAuditRetention(
                    loaded.success,
                    startedAt
                )
                if (!resolution.enabled) {
                    return yield* repository
                        .recordRun({
                            trigger,
                            status: 'succeeded',
                            cutoff: null,
                            eligible: 0,
                            deleted: 0,
                            blockedByHold: 0,
                            error: null,
                            startedAt,
                            finishedAt: this.now(),
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Auth audit disabled-policy run could not be recorded: ${String(cause)}`
                                ).pipe(Effect.as(null))
                            )
                        )
                }
                if (
                    !resolution.usable ||
                    resolution.cutoff === null ||
                    resolution.days === null
                ) {
                    return yield* this.recordFailure(
                        repository,
                        trigger,
                        startedAt,
                        resolution.configurationError ??
                            'Auth audit retention is not usable.'
                    )
                }

                const pruned = yield* Effect.result(
                    repository.prune({
                        cutoff: resolution.cutoff,
                        rowCap: AUTH_AUDIT_PRUNE_ROW_CAP,
                        skipIfLocked: trigger === 'scheduled',
                        ...(trigger === 'dry_run' ? { dryRun: true } : {}),
                    })
                )
                if (Result.isFailure(pruned)) {
                    return yield* this.recordFailure(
                        repository,
                        trigger,
                        startedAt,
                        messageOf(pruned.failure)
                    )
                }
                if (pruned.success.skippedByLock) return null

                const status =
                    pruned.success.blockedByHold > 0 || pruned.success.truncated
                        ? ('partial' as const)
                        : ('succeeded' as const)
                return yield* repository
                    .recordRun({
                        trigger,
                        status,
                        cutoff: resolution.cutoff,
                        eligible: pruned.success.eligible,
                        deleted:
                            trigger === 'dry_run' ? 0 : pruned.success.deleted,
                        blockedByHold: pruned.success.blockedByHold,
                        error: null,
                        startedAt,
                        finishedAt: this.now(),
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Auth audit retention run could not be recorded: ${String(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
            })
        }

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private recordFailure(
            repository: AuditRetentionRepository['Service'],
            trigger: RetentionEnforcementTrigger,
            startedAt: Date,
            reason: string
        ): Effect.Effect<
            RetentionEnforcementRunRow | null,
            never,
            DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                yield* Effect.logWarning(
                    `Auth audit retention failed: ${reason}`
                )
                return yield* repository
                    .recordRun({
                        trigger,
                        status: 'failed',
                        cutoff: null,
                        eligible: null,
                        deleted: null,
                        blockedByHold: null,
                        error: reason.slice(0, 1000),
                        startedAt,
                        finishedAt: this.now(),
                    })
                    .pipe(
                        // The database that refused the prune may also refuse
                        // the ledger row; the log line is the fallback, never a
                        // crash loop.
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Auth audit retention run could not be recorded: ${String(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
            })
        }
    }
}
