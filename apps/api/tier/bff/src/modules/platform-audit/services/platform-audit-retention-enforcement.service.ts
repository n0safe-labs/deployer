import { Context, Effect, Result } from 'effect'

import type {
    BffRetentionScope,
    PlatformAuditPruneResult,
    RetentionEnforcementRun,
} from '@deployer/bff-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { RetentionEnforcementRunRow } from '@deployer/schema/global/platform/retention'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditEnforcementFailedError } from '../platform-audit.enforcement-failed.error'
import { PlatformAuditRetentionRepository } from '../repositories/platform-audit-retention.repository'
import { PlatformAuditRepository } from '../repositories/platform-audit.repository'
import {
    BFF_RETENTION_SCOPES,
    isMissingRelationFailure,
    resolveDayRetentionScope,
    RETENTION_SCOPE_TARGET_TABLE,
    type DayRetentionScope,
    type PrunableRetentionScope,
} from '../retention-scopes'

import {
    METRIC_ROLLUPS_RETENTION_SCOPE,
    METRIC_SAMPLES_RETENTION_SCOPE,
    metricRetentionCutoff,
    resolveMetricRollupsRetention,
    resolveMetricSamplesRetention,
} from '../../platform-metrics/observability/metric-retention'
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

const DAY_MS = 86_400_000

export type PlatformAuditRetentionEnforcementRequirements =
    | PlatformAuditRepository
    | PlatformAuditRetentionRepository
    | PlatformAuditService
    | DatabasePort

export type PlatformAuditRetentionEnforcementShape =
    ServiceLifecycleShape<PlatformAuditRetentionEnforcementRequirements> & {
        /**
         * Run one BFF-owned scope. Defaults to `platform_audit` so the existing
         * manual endpoint keeps its behaviour. A degraded run (missing target
         * table) is returned as a ledger row, never as a clean success.
         */
        readonly enforce: (input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
            readonly scope?: BffRetentionScope
        }) => Effect.Effect<
            RetentionEnforcementRun | null,
            PlatformAuditEnforcementFailedError | StorageFailure,
            PlatformAuditRetentionEnforcementRequirements
        >

        /**
         * Run every BFF-owned scope sequentially and return one ledger row per
         * scope, including failed/degraded rows. Never touches `auth_audit` or
         * `runtime_logs` (identity/runtime owned).
         */
        readonly enforceAll: (input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
        }) => Effect.Effect<
            { readonly runs: RetentionEnforcementRun[] },
            StorageFailure,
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
        notChecked: [...(row.notChecked ?? [])],
        startedAt: row.startedAt.toISOString(),
        finishedAt:
            row.finishedAt === null ? null : row.finishedAt.toISOString(),
    }
}

/** The summary sentence carries the counts; metadata is the closed request shape. */
function enforcedSummary(result: PlatformAuditPruneResult): string {
    return `Deleted ${String(result.deleted)} platform audit events (${String(result.blockedByHold)} blocked by a legal hold)`
}

type ScopeOutcome =
    | { readonly kind: 'skipped' }
    | { readonly kind: 'run'; readonly run: RetentionEnforcementRun }
    | {
          readonly kind: 'failed'
          readonly run: RetentionEnforcementRun
          readonly reason: string
      }

/**
 * The scheduled retention worker for the BFF-owned scopes.
 *
 * ── WHY A LEDGER ROW PER ATTEMPT ────────────────────────────────────────────
 * "Configured" and "ran" are different facts. A successful disabled policy, a
 * prune that deleted nothing, a missing target table and a replica that skipped
 * its tick must not look the same on the panel. The run row is written for every
 * executed attempt, including a failure and a degraded run, and the status
 * endpoint reports the newest row and the newest failed row.
 *
 * ── WHY DEGRADED IS ITS OWN STATUS ──────────────────────────────────────────
 * A missing target table (PostgreSQL 42P01) means the scope was not checked,
 * not that zero rows were pruned. The run records `degraded` with `notChecked`
 * naming `${scope}:${table}` and an error identifying the missing dependency.
 *
 * ── WHY A FAILURE IS RETURNED, NOT SWALLOWED ────────────────────────────────
 * A manual single-scope call gets a typed error after the failed row and the
 * audit row are written; `enforceAll` returns the failed/degraded ledger rows
 * so one bad scope cannot hide the others, and the scheduled loop logs and
 * keeps ticking. A failure that only lived in a log line would be invisible.
 *
 * ── WHY THE LOCK IS A TRY-LOCK ──────────────────────────────────────────────
 * For `platform_audit`, two BFF replicas both tick. The prune transaction takes
 * a PostgreSQL advisory lock with `pg_try_advisory_xact_lock`; the replica that
 * loses skips that scope and writes no row, because the winner writes the
 * evidence for that interval. Non-audit scopes are simple bounded deletes.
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
                this.enforceAll({
                    trigger: 'scheduled',
                    actor: SYSTEM_ACTOR,
                }).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Retention enforcement failed: ${String(cause)}`
                        )
                    ),
                    Effect.andThen(
                        Effect.sleep(
                            this.options.intervalMs ??
                                readPlatformAuditEnforcementIntervalMs()
                        )
                    )
                )
            )
        }

        enforce(input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
            readonly scope?: BffRetentionScope
        }): ReturnType<PlatformAuditRetentionEnforcementShape['enforce']> {
            const scope = input.scope ?? PLATFORM_AUDIT_RETENTION_SCOPE
            return Effect.gen({ self: this }, function* () {
                const outcome = yield* this.enforceScope(scope, input)
                if (outcome.kind === 'skipped') return null
                if (outcome.kind === 'failed') {
                    return yield* new PlatformAuditEnforcementFailedError({
                        runId: outcome.run.id,
                        reason: outcome.reason,
                    })
                }
                return outcome.run
            })
        }

        enforceAll(input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
        }): ReturnType<PlatformAuditRetentionEnforcementShape['enforceAll']> {
            return Effect.gen({ self: this }, function* () {
                const runs: RetentionEnforcementRun[] = []
                for (const scope of BFF_RETENTION_SCOPES) {
                    if (input.trigger === 'scheduled') {
                        const attempted = yield* Effect.result(
                            this.enforceScope(scope, input)
                        )
                        if (Result.isFailure(attempted)) {
                            yield* Effect.logWarning(
                                `Retention enforcement failed for ${scope}: ${String(attempted.failure)}`
                            )
                            continue
                        }
                        const outcome = attempted.success
                        if (outcome.kind === 'run') runs.push(outcome.run)
                        if (outcome.kind === 'failed') runs.push(outcome.run)
                        continue
                    }
                    const outcome = yield* this.enforceScope(scope, input)
                    if (outcome.kind !== 'skipped') runs.push(outcome.run)
                }
                return { runs }
            })
        }

        private enforceScope(
            scope: BffRetentionScope,
            input: {
                readonly trigger: 'scheduled' | 'manual'
                readonly actor: PlatformAuditActor
            }
        ): Effect.Effect<
            ScopeOutcome,
            StorageFailure,
            PlatformAuditRetentionEnforcementRequirements
        > {
            return scope === PLATFORM_AUDIT_RETENTION_SCOPE
                ? this.enforcePlatformAudit(input)
                : this.enforcePrunableScope(scope, input)
        }

        private recordFailed(
            scope: BffRetentionScope,
            input: {
                readonly trigger: 'scheduled' | 'manual'
                readonly actor: PlatformAuditActor
            },
            facts: {
                readonly cutoff: Date | null
                readonly eligible: number | null
                readonly deleted: number | null
                readonly blockedByHold: number | null
                readonly error: string
            },
            startedAt: Date
        ): Effect.Effect<
            ScopeOutcome,
            StorageFailure,
            | PlatformAuditRepository
            | PlatformAuditRetentionRepository
            | PlatformAuditService
            | DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const retentionRepository =
                    yield* PlatformAuditRetentionRepository
                const audit = yield* PlatformAuditService
                const reason = facts.error.slice(0, 1000)
                const run = yield* retentionRepository.recordRun({
                    scope,
                    trigger: input.trigger,
                    status: 'failed',
                    cutoff: facts.cutoff,
                    eligible: facts.eligible,
                    deleted: facts.deleted,
                    blockedByHold: facts.blockedByHold,
                    checkpointId: null,
                    error: reason,
                    notChecked: [],
                    startedAt,
                    finishedAt: this.now(),
                })
                yield* audit.recordQuietly({
                    actorUserId: input.actor.userId,
                    actorLabel: input.actor.label,
                    action: 'retention.enforcement-failed',
                    resourceType: 'retention_policy',
                    resourceId: null,
                    summary: `Retention enforcement failed for ${scope}: ${reason}`,
                    metadata: { status: 500 },
                })
                return {
                    kind: 'failed' as const,
                    run: toRun(run),
                    reason,
                }
            })
        }

        private enforcePlatformAudit(input: {
            readonly trigger: 'scheduled' | 'manual'
            readonly actor: PlatformAuditActor
        }): Effect.Effect<
            ScopeOutcome,
            StorageFailure,
            PlatformAuditRetentionEnforcementRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const retentionRepository =
                    yield* PlatformAuditRetentionRepository
                const audit = yield* PlatformAuditService
                const startedAt = this.now()
                const scope = PLATFORM_AUDIT_RETENTION_SCOPE

                // Resolve the policy before taking the prune lock: a disabled or
                // invalid window is a decision that must be recorded even when
                // another replica is pruning.
                const loaded = yield* Effect.result(
                    retentionRepository.policy(scope)
                )
                if (Result.isFailure(loaded)) {
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff: null,
                            eligible: null,
                            deleted: null,
                            blockedByHold: null,
                            error: messageOf(loaded.failure),
                        },
                        startedAt
                    )
                }
                const policy = loaded.success
                const config = resolvePlatformAuditRetention({
                    policy,
                    env: process.env,
                    now: startedAt,
                })

                if (!config.enabled) {
                    const run = yield* retentionRepository.recordRun({
                        scope,
                        trigger: input.trigger,
                        status: 'succeeded',
                        cutoff: null,
                        eligible: 0,
                        deleted: 0,
                        blockedByHold: 0,
                        checkpointId: null,
                        error: null,
                        notChecked: [],
                        startedAt,
                        finishedAt: this.now(),
                    })
                    return { kind: 'run' as const, run: toRun(run) }
                }

                if (
                    !config.usable ||
                    config.cutoff === null ||
                    config.retentionDays === null
                ) {
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff: null,
                            eligible: 0,
                            deleted: 0,
                            blockedByHold: 0,
                            error:
                                config.configurationError ??
                                'Platform audit retention is not usable.',
                        },
                        startedAt
                    )
                }

                const attempted = yield* Effect.result(
                    audit.prune(
                        { dryRun: false, confirm: true },
                        { skipIfLocked: input.trigger === 'scheduled' }
                    )
                )

                if (Result.isFailure(attempted)) {
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff: config.cutoff,
                            eligible: null,
                            deleted: null,
                            blockedByHold: null,
                            error: messageOf(attempted.failure),
                        },
                        startedAt
                    )
                }

                const result = attempted.success
                if (result.skippedByLock) return { kind: 'skipped' as const }

                const status =
                    result.blockedByHold > 0
                        ? ('partial' as const)
                        : ('succeeded' as const)
                const run = yield* retentionRepository.recordRun({
                    scope,
                    trigger: input.trigger,
                    status,
                    cutoff: new Date(result.cutoff),
                    eligible: result.eligible,
                    deleted: result.deleted,
                    blockedByHold: result.blockedByHold,
                    checkpointId: result.checkpoint?.id ?? null,
                    error: null,
                    notChecked: [],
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
                return { kind: 'run' as const, run: toRun(run) }
            })
        }

        private enforcePrunableScope(
            scope: PrunableRetentionScope,
            input: {
                readonly trigger: 'scheduled' | 'manual'
                readonly actor: PlatformAuditActor
            }
        ): Effect.Effect<
            ScopeOutcome,
            StorageFailure,
            PlatformAuditRetentionEnforcementRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const retentionRepository =
                    yield* PlatformAuditRetentionRepository
                const audit = yield* PlatformAuditService
                const startedAt = this.now()

                const loaded = yield* Effect.result(
                    retentionRepository.policy(scope)
                )
                if (Result.isFailure(loaded)) {
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff: null,
                            eligible: null,
                            deleted: null,
                            blockedByHold: null,
                            error: messageOf(loaded.failure),
                        },
                        startedAt
                    )
                }
                const policy = loaded.success

                let enabled = true
                let cutoff: Date | null = null
                let configurationError: string | null = null

                if (scope === METRIC_SAMPLES_RETENTION_SCOPE) {
                    const resolved = resolveMetricSamplesRetention({
                        policy,
                        env: process.env,
                    })
                    enabled = resolved.enabled
                    configurationError = resolved.configurationError
                    if (configurationError === null) {
                        cutoff = metricRetentionCutoff(resolved, startedAt)
                    }
                } else if (scope === METRIC_ROLLUPS_RETENTION_SCOPE) {
                    const resolved = resolveMetricRollupsRetention({
                        policy,
                        env: process.env,
                    })
                    enabled = resolved.enabled
                    configurationError = resolved.configurationError
                    if (configurationError === null) {
                        cutoff = metricRetentionCutoff(resolved, startedAt)
                    }
                } else {
                    const resolved = resolveDayRetentionScope({
                        scope: scope as DayRetentionScope,
                        policy,
                    })
                    enabled = resolved.enabled
                    configurationError = resolved.configurationError
                    if (
                        configurationError === null &&
                        resolved.retentionDays !== null
                    ) {
                        cutoff = new Date(
                            startedAt.getTime() -
                                resolved.retentionDays * DAY_MS
                        )
                    }
                }

                if (!enabled) {
                    const run = yield* retentionRepository.recordRun({
                        scope,
                        trigger: input.trigger,
                        status: 'succeeded',
                        cutoff: null,
                        eligible: 0,
                        deleted: 0,
                        blockedByHold: 0,
                        checkpointId: null,
                        error: null,
                        notChecked: [],
                        startedAt,
                        finishedAt: this.now(),
                    })
                    yield* audit.recordQuietly({
                        actorUserId: input.actor.userId,
                        actorLabel: input.actor.label,
                        action: 'retention.enforced',
                        resourceType: 'retention_policy',
                        resourceId: null,
                        summary: `${scope} retention is disabled; prune parked`,
                        metadata: { status: 200 },
                    })
                    return { kind: 'run' as const, run: toRun(run) }
                }

                if (configurationError !== null || cutoff === null) {
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff: null,
                            eligible: 0,
                            deleted: 0,
                            blockedByHold: 0,
                            error:
                                configurationError ??
                                `${scope} retention is not usable.`,
                        },
                        startedAt
                    )
                }

                const attempted = yield* Effect.result(
                    retentionRepository.pruneScope({ scope, cutoff })
                )
                if (Result.isFailure(attempted)) {
                    const table = RETENTION_SCOPE_TARGET_TABLE[scope]
                    if (isMissingRelationFailure(attempted.failure, table)) {
                        const error =
                            `Retention target table ${table} is missing; ${scope} was not checked: ${messageOf(attempted.failure)}`.slice(
                                0,
                                1000
                            )
                        const run = yield* retentionRepository.recordRun({
                            scope,
                            trigger: input.trigger,
                            status: 'degraded',
                            cutoff,
                            eligible: null,
                            deleted: null,
                            blockedByHold: null,
                            checkpointId: null,
                            error,
                            notChecked: [`${scope}:${table}`],
                            startedAt,
                            finishedAt: this.now(),
                        })
                        yield* audit.recordQuietly({
                            actorUserId: input.actor.userId,
                            actorLabel: input.actor.label,
                            action: 'retention.enforcement-degraded',
                            resourceType: 'retention_policy',
                            resourceId: null,
                            summary: `Retention enforcement degraded for ${scope}: ${table} is missing`,
                            metadata: { status: 503 },
                        })
                        return { kind: 'run' as const, run: toRun(run) }
                    }
                    return yield* this.recordFailed(
                        scope,
                        input,
                        {
                            cutoff,
                            eligible: null,
                            deleted: null,
                            blockedByHold: null,
                            error: messageOf(attempted.failure),
                        },
                        startedAt
                    )
                }

                const deleted = attempted.success.deleted
                const run = yield* retentionRepository.recordRun({
                    scope,
                    trigger: input.trigger,
                    status: 'succeeded',
                    cutoff,
                    eligible: deleted,
                    deleted,
                    blockedByHold: 0,
                    checkpointId: null,
                    error: null,
                    notChecked: [],
                    startedAt,
                    finishedAt: this.now(),
                })
                yield* audit.recordQuietly({
                    actorUserId: input.actor.userId,
                    actorLabel: input.actor.label,
                    action: 'retention.enforced',
                    resourceType: 'retention_policy',
                    resourceId: null,
                    summary: `Deleted ${String(deleted)} ${scope} rows`,
                    metadata: { status: 200 },
                })
                return { kind: 'run' as const, run: toRun(run) }
            })
        }

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }
    }
}
