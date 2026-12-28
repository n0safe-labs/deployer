import { Cause, Context, Effect, Result } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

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
    | AuditRetentionRepository
    | DatabasePort
    | PlatformControlStore

export type AuthAuditRetentionSchedulerShape =
    ServiceLifecycleShape<AuthAuditRetentionRequirements> & {
        /** One tick, exposed so a spec can run it without a timer. */
        readonly enforceOnce: () => Effect.Effect<
            void,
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
    const squashed = Cause.isCause(cause) ? Cause.squash(cause) : cause
    const raw =
        squashed instanceof Error
            ? squashed.message
            : typeof squashed === 'object' &&
                squashed !== null &&
                'message' in squashed &&
                typeof (squashed as { readonly message?: unknown }).message ===
                    'string'
              ? (squashed as { readonly message: string }).message
              : String(squashed)
    const text = raw.trim() === '' ? String(squashed) : raw
    const cleaned = text
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s"'`]+/gi, '$1***')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
            '$1=***'
        )
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned.length > 1_000 ? `${cleaned.slice(0, 1_000)}…` : cleaned
}

/**
 * The scheduled auth-audit retention worker.
 *
 * ── WHY IT LIVES IN IDENTITY ────────────────────────────────────────────────
 * Identity owns `auth_audit_events`; the BFF must not prune another service's
 * table. The platform is the sole physical writer of the retention policy,
 * legal-hold and enforcement-run ledger tables: identity reaches them only
 * through `PlatformControlStore` (remote orchestrator contract for split
 * identity) and records only its own `auth_audit` scope.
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
 * winner is about to write the evidence for that interval.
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
            const intervalMs =
                this.options.intervalMs ?? readAuthAuditEnforcementIntervalMs()
            return Effect.gen({ self: this }, function* () {
                yield* Effect.logInfo(
                    `Auth audit retention scheduler started (intervalMs: ${String(intervalMs)})`
                )
                yield* Effect.forever(
                    this.enforceOnce()
                        .pipe(
                            Effect.catchCause((cause) =>
                                Cause.hasInterrupts(cause)
                                    ? Effect.failCause(
                                          cause as Cause.Cause<never>
                                      )
                                    : Effect.logWarning(
                                          `Auth audit retention tick failed: ${messageOf(cause)}`
                                      )
                            )
                        )
                        .pipe(Effect.andThen(Effect.sleep(intervalMs)))
                )
            })
        }

        enforceOnce(): ReturnType<
            AuthAuditRetentionSchedulerShape['enforceOnce']
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AuditRetentionRepository
                const startedAt = this.options.now?.() ?? new Date()
                const startedMs = Date.now()

                const loaded = yield* Effect.result(repository.policy())
                if (Result.isFailure(loaded)) {
                    yield* this.recordFailure(
                        repository,
                        startedAt,
                        `Could not read the auth_audit retention policy: ${messageOf(loaded.failure)}`
                    )
                    return
                }

                const resolution = resolveAuthAuditRetention(
                    loaded.success,
                    startedAt
                )
                if (!resolution.enabled) {
                    yield* repository
                        .recordRun({
                            trigger: 'scheduled',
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
                                    `Auth audit disabled-policy run could not be recorded: ${messageOf(cause)}`
                                )
                            )
                        )
                    yield* Effect.logInfo(
                        `Auth audit retention run completed (status: succeeded, eligible: 0, deleted: 0, blockedByHold: 0, durationMs: ${String(Date.now() - startedMs)}, disabled: true)`
                    )
                    return
                }
                if (
                    !resolution.usable ||
                    resolution.cutoff === null ||
                    resolution.days === null
                ) {
                    yield* this.recordFailure(
                        repository,
                        startedAt,
                        resolution.configurationError ??
                            'Auth audit retention is not usable.'
                    )
                    return
                }

                const pruned = yield* Effect.result(
                    repository.prune({
                        cutoff: resolution.cutoff,
                        rowCap: AUTH_AUDIT_PRUNE_ROW_CAP,
                        skipIfLocked: true,
                    })
                )
                if (Result.isFailure(pruned)) {
                    yield* this.recordFailure(
                        repository,
                        startedAt,
                        messageOf(pruned.failure)
                    )
                    return
                }
                if (pruned.success.skippedByLock) return

                const status =
                    pruned.success.blockedByHold > 0 || pruned.success.truncated
                        ? ('partial' as const)
                        : ('succeeded' as const)
                yield* repository
                    .recordRun({
                        trigger: 'scheduled',
                        status,
                        cutoff: resolution.cutoff,
                        eligible: pruned.success.eligible,
                        deleted: pruned.success.deleted,
                        blockedByHold: pruned.success.blockedByHold,
                        error: null,
                        startedAt,
                        finishedAt: this.now(),
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Auth audit retention run could not be recorded: ${messageOf(cause)}`
                            )
                        )
                    )
                yield* Effect.logInfo(
                    `Auth audit retention run completed (status: ${status}, eligible: ${String(pruned.success.eligible)}, deleted: ${String(pruned.success.deleted)}, blockedByHold: ${String(pruned.success.blockedByHold)}, durationMs: ${String(Date.now() - startedMs)})`
                )
            })
        }

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private recordFailure(
            repository: AuditRetentionRepository['Service'],
            startedAt: Date,
            reason: string
        ): Effect.Effect<void, never, PlatformControlStore> {
            return Effect.gen({ self: this }, function* () {
                yield* Effect.logWarning(
                    `Auth audit retention failed: ${reason}`
                )
                yield* repository
                    .recordRun({
                        trigger: 'scheduled',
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
                                `Auth audit retention run could not be recorded: ${messageOf(cause)}`
                            )
                        )
                    )
            })
        }
    }
}
