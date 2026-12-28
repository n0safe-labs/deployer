import { Context, Effect, Result } from 'effect'

import type {
    PlatformAuditPruneResult,
    RetentionEnforcementRun,
} from '@deployer/bff-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { RetentionEnforcementRunRow } from '@deployer/schema/global/platform/retention'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { PlatformAuditEnforcementFailedError } from '../platform-audit.enforcement-failed.error'
import { PlatformAuditRetentionRepository } from '../repositories/platform-audit-retention.repository'
import { PlatformAuditRepository } from '../repositories/platform-audit.repository'

import {
    PLATFORM_AUDIT_RETENTION_SCOPE,
    resolvePlatformAuditRetention,
} from './platform-audit.retention'
import {
    PlatformAuditService,
    type PlatformAuditActor,
} from './platform-audit.service'

/** The tick interval; six hours is frequent enough to bound growth without churn. */
export const PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_ENV =
    'PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MS'
export const PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS = 6 * 60 * 60 * 1000
export const PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS = 60_000

/** The actor a scheduled run records; no person asked for that tick. */
const SYSTEM_ACTOR: PlatformAuditActor = {
    userId: null,
    label: 'System',
}

export type PlatformAuditRetentionEnforcementRequirements =
    | PlatformAuditRepository
    | PlatformAuditRetentionRepository
    | PlatformAuditService

export type PlatformAuditRetentionEnforcementShape =
    ServiceLifecycleShape<PlatformAuditRetentionEnforcementRequirements> & {
        /**
         * Run the same path the scheduler runs and return the ledger row.
         *
         * Returns null only for a scheduled tick that found another replica
         * holding the advisory lock. A manual run waits for the lock and always
         * returns a row.
         */
        readonly enforce: (input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
        }) => Effect.Effect<
            RetentionEnforcementRun | null,
            PlatformAuditEnforcementFailedError | StorageFailure,
            PlatformAuditRetentionEnforcementRequirements
        >
        /** One scheduled tick with the system actor; failures are logged, never thrown. */
        readonly enforceOnce: () => Effect.Effect<
            void,
            never,
            PlatformAuditRetentionEnforcementRequirements
        >
    }

export type PlatformAuditRetentionEnforcementOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
}

/**
 * Parse the worker interval.
 *
 * An unparsable value falls back to the default rather than the minimum: a
 * typo must not turn a six-hour sweep into a once-a-minute delete loop. A
 * parseable value below the minimum is raised to it, because the floor is a
 * safety bound, not a suggestion.
 */
export function readPlatformAuditEnforcementIntervalMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env[PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_ENV]
    if (raw === undefined) return PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS
    }
    return Math.max(value, PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS)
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

function toRun(row: RetentionEnforcementRunRow): RetentionEnforcementRun {
    return {
        id: row.id,
        scope: row.scope,
        trigger: row.trigger,
        status: row.status,
        cutoff: row.cutoff === null ? null : row.cutoff.toISOString(),
        eligible: row.eligible,
        deleted: row.deleted,
        blockedByHold: row.blockedByHold,
        checkpointId: row.checkpointId,
        error: row.error,
        startedAt: row.startedAt.toISOString(),
        finishedAt:
            row.finishedAt === null ? null : row.finishedAt.toISOString(),
    }
}

/** The summary sentence carries the counts; metadata is the closed request shape. */
function enforcedSummary(result: PlatformAuditPruneResult): string {
    return `Deleted ${String(result.deleted)} platform audit events (${String(result.blockedByHold)} blocked by a legal hold)`
}

/**
 * The scheduled retention worker for the platform audit.
 *
 * ── WHY A LEDGER ROW PER ATTEMPT ────────────────────────────────────────────
 * "Configured" and "ran" are different facts. A successful disabled policy, a
 * prune that deleted nothing and a replica that skipped its tick must not look
 * the same on the panel. The run row is written for every executed attempt,
 * including a failure, and the status endpoint reports the newest row and the
 * newest failed row.
 *
 * ── WHY A FAILURE IS RETURNED, NOT SWALLOWED ────────────────────────────────
 * The manual endpoint gets a typed error after the failed row and the audit
 * row are written; the scheduled tick (`enforceOnce`, run by the standalone
 * platform worker) logs the same error and swallows it, so one bad tick cannot
 * stop the worker. A failure that only lived in a log line would be invisible
 * to the next operator.
 *
 * ── WHY THE LOCK IS A TRY-LOCK ──────────────────────────────────────────────
 * Two BFF replicas both tick. The prune transaction takes a PostgreSQL
 * advisory lock with `pg_try_advisory_xact_lock`; the replica that loses skips
 * the tick and writes no row, because the winner is about to write the evidence
 * for that interval. A manual run takes the blocking form and waits.
 */
export class PlatformAuditRetentionEnforcement extends Context.Service<
    PlatformAuditRetentionEnforcement,
    PlatformAuditRetentionEnforcementShape
>()('bff/PlatformAuditRetentionEnforcement') {
    static readonly live = class PlatformAuditRetentionEnforcementImpl implements PlatformAuditRetentionEnforcementShape {
        constructor(
            private readonly options: PlatformAuditRetentionEnforcementOptions = {}
        ) {}

        run(): Effect.Effect<
            void,
            unknown,
            PlatformAuditRetentionEnforcementRequirements
        > {
            return Effect.forever(
                this.enforceOnce().pipe(
                    Effect.andThen(
                        Effect.sleep(
                            this.options.intervalMs ??
                                readPlatformAuditEnforcementIntervalMs()
                        )
                    )
                )
            )
        }

        enforceOnce(): ReturnType<
            PlatformAuditRetentionEnforcementShape['enforceOnce']
        > {
            return this.enforce({
                trigger: 'scheduled',
                actor: SYSTEM_ACTOR,
            }).pipe(
                Effect.asVoid,
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Platform audit retention enforcement failed: ${String(cause)}`
                    )
                )
            )
        }

        enforce(input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
        }): ReturnType<PlatformAuditRetentionEnforcementShape['enforce']> {
            return Effect.gen({ self: this }, function* () {
                const retentionRepository =
                    yield* PlatformAuditRetentionRepository
                const audit = yield* PlatformAuditService
                const startedAt = this.options.now?.() ?? new Date()

                // Resolve the policy before taking the prune lock: a disabled or
                // invalid window is a decision that must be recorded even when
                // another replica is pruning.
                const loaded = yield* Effect.result(
                    retentionRepository.policy(PLATFORM_AUDIT_RETENTION_SCOPE)
                )
                if (Result.isFailure(loaded)) {
                    const reason = messageOf(loaded.failure)
                    const run = yield* retentionRepository.recordRun({
                        scope: PLATFORM_AUDIT_RETENTION_SCOPE,
                        trigger: input.trigger,
                        status: 'failed',
                        cutoff: null,
                        eligible: null,
                        deleted: null,
                        blockedByHold: null,
                        checkpointId: null,
                        error: reason,
                        startedAt,
                        finishedAt: this.now(),
                    })
                    yield* audit.recordQuietly({
                        actorUserId: input.actor.userId,
                        actorLabel: input.actor.label,
                        action: 'retention.enforcement-failed',
                        resourceType: 'retention_policy',
                        resourceId: null,
                        summary: `Retention enforcement failed: ${reason}`,
                        metadata: { status: 500 },
                    })
                    return yield* new PlatformAuditEnforcementFailedError({
                        runId: run.id,
                        reason,
                    })
                }
                const policy = loaded.success
                const config = resolvePlatformAuditRetention({
                    policy,
                    env: process.env,
                    now: startedAt,
                })

                if (!config.enabled) {
                    const run = yield* retentionRepository.recordRun({
                        scope: PLATFORM_AUDIT_RETENTION_SCOPE,
                        trigger: input.trigger,
                        status: 'succeeded',
                        cutoff: null,
                        eligible: 0,
                        deleted: 0,
                        blockedByHold: 0,
                        checkpointId: null,
                        error: null,
                        startedAt,
                        finishedAt: this.now(),
                    })
                    return toRun(run)
                }

                if (
                    !config.usable ||
                    config.cutoff === null ||
                    config.retentionDays === null
                ) {
                    const reason =
                        config.configurationError ??
                        'Platform audit retention is not usable.'
                    const run = yield* retentionRepository.recordRun({
                        scope: PLATFORM_AUDIT_RETENTION_SCOPE,
                        trigger: input.trigger,
                        status: 'failed',
                        cutoff: null,
                        eligible: 0,
                        deleted: 0,
                        blockedByHold: 0,
                        checkpointId: null,
                        error: reason.slice(0, 1000),
                        startedAt,
                        finishedAt: this.now(),
                    })
                    yield* audit.recordQuietly({
                        actorUserId: input.actor.userId,
                        actorLabel: input.actor.label,
                        action: 'retention.enforcement-failed',
                        resourceType: 'retention_policy',
                        resourceId: null,
                        summary: `Retention enforcement failed: ${reason}`,
                        metadata: { status: 500 },
                    })
                    return yield* new PlatformAuditEnforcementFailedError({
                        runId: run.id,
                        reason,
                    })
                }

                const attempted = yield* Effect.result(
                    audit.prune(
                        { dryRun: false, confirm: true },
                        { skipIfLocked: input.trigger === 'scheduled' }
                    )
                )

                if (Result.isFailure(attempted)) {
                    const reason = messageOf(attempted.failure)
                    const run = yield* retentionRepository.recordRun({
                        scope: PLATFORM_AUDIT_RETENTION_SCOPE,
                        trigger: input.trigger,
                        status: 'failed',
                        cutoff: config.cutoff,
                        eligible: null,
                        deleted: null,
                        blockedByHold: null,
                        checkpointId: null,
                        error: reason,
                        startedAt,
                        finishedAt: this.now(),
                    })
                    yield* audit.recordQuietly({
                        actorUserId: input.actor.userId,
                        actorLabel: input.actor.label,
                        action: 'retention.enforcement-failed',
                        resourceType: 'retention_policy',
                        resourceId: null,
                        summary: `Retention enforcement failed: ${reason}`,
                        metadata: { status: 500 },
                    })
                    return yield* new PlatformAuditEnforcementFailedError({
                        runId: run.id,
                        reason,
                    })
                }

                const result = attempted.success
                if (result.skippedByLock) return null

                const status =
                    result.blockedByHold > 0
                        ? ('partial' as const)
                        : ('succeeded' as const)
                const run = yield* retentionRepository.recordRun({
                    scope: PLATFORM_AUDIT_RETENTION_SCOPE,
                    trigger: input.trigger,
                    status,
                    cutoff: new Date(result.cutoff),
                    eligible: result.eligible,
                    deleted: result.deleted,
                    blockedByHold: result.blockedByHold,
                    checkpointId: result.checkpoint?.id ?? null,
                    error: null,
                    startedAt,
                    finishedAt: this.now(),
                })
                yield* audit.recordQuietly({
                    actorUserId: input.actor.userId,
                    actorLabel: input.actor.label,
                    action: 'retention.enforced',
                    resourceType: 'retention_policy',
                    resourceId: null,
                    summary: enforcedSummary(result),
                    metadata: { status: 200 },
                })
                return toRun(run)
            })
        }

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }
    }
}
