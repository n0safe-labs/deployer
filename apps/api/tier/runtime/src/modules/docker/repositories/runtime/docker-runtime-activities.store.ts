import { desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import {
    dockerEventLogPolicies,
    dockerRuntimeActivities,
} from '@deployer/schema/global/runtime/docker-runtime-activity'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import type {
    RuntimeActivityRow,
    buildRuntimeActivityRecord,
} from './runtime-activity-mapping'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

/** The single policy row the BFF writes and the runtime reads. */
export const DOCKER_EVENT_LOG_POLICY_ID = 'fleet'
export const DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS = 7
export const MIN_DOCKER_EVENT_LOG_RETENTION_DAYS = 1
export const MAX_DOCKER_EVENT_LOG_RETENTION_DAYS = 365

/** Same bounds the BFF enforces for the unified `docker_activity` retention scope. */
export const DOCKER_ACTIVITY_RETENTION_MIN_DAYS = 1
export const DOCKER_ACTIVITY_RETENTION_MAX_DAYS = 3_650

export type DockerActivityRetentionPolicySource =
    'policy' | 'docker_event_log_policy' | 'default'

export type DockerActivityRetentionPolicy = {
    /** False parks pruning without deleting the configured window. */
    readonly enabled: boolean
    /** False means the stored policy is malformed; pruning must not guess. */
    readonly usable: boolean
    /** Null when disabled or unusable; otherwise the effective whole-day window. */
    readonly days: number | null
    /** Why a unified policy row was unusable, or null when accepted. */
    readonly configurationError: string | null
    readonly source: DockerActivityRetentionPolicySource
}

type StoredDockerActivityRetentionPolicy = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly retentionHours: number | null
}

/** Resolve a stored `retention_policies.docker_activity` row. */
export function resolveDockerActivityRetentionPolicy(
    policy: StoredDockerActivityRetentionPolicy
): DockerActivityRetentionPolicy {
    if (!policy.enabled) {
        return {
            enabled: false,
            usable: true,
            days: null,
            configurationError: null,
            source: 'policy',
        }
    }
    const daysValid =
        Number.isSafeInteger(policy.retentionDays) &&
        policy.retentionDays >= DOCKER_ACTIVITY_RETENTION_MIN_DAYS &&
        policy.retentionDays <= DOCKER_ACTIVITY_RETENTION_MAX_DAYS
    const hasHours = (policy.retentionHours ?? null) !== null
    if (!daysValid || hasHours) {
        const message = !daysValid
            ? `retention_days must be a whole number in [${String(DOCKER_ACTIVITY_RETENTION_MIN_DAYS)}, ${String(DOCKER_ACTIVITY_RETENTION_MAX_DAYS)}].`
            : 'retention_hours is only supported for metric_samples.'
        return {
            enabled: true,
            usable: false,
            days: null,
            configurationError: `retention_policies.docker_activity: ${message}`,
            source: 'policy',
        }
    }
    return {
        enabled: true,
        usable: true,
        days: policy.retentionDays,
        configurationError: null,
        source: 'policy',
    }
}

/** A configured retention window is accepted only when it is an integer in 1..365 days. */
export function normalizeDockerEventLogRetentionDays(value: unknown): number {
    if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= MIN_DOCKER_EVENT_LOG_RETENTION_DAYS &&
        value <= MAX_DOCKER_EVENT_LOG_RETENTION_DAYS
    ) {
        return value
    }
    return DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS
}

/** True when the policy table has not been migrated yet, through any nested cause. */
export function isMissingEventLogPolicyTableError(error: unknown): boolean {
    const queue: unknown[] = [error]
    const visited = new Set<unknown>()

    while (queue.length > 0) {
        const current = queue.shift()
        if (current == null || visited.has(current)) {
            continue
        }
        visited.add(current)

        const code =
            typeof current === 'object' && 'code' in current
                ? (current as { code?: unknown }).code
                : null
        if (code === '42P01') {
            return true
        }

        let message = ''
        if (current instanceof Error) {
            message = current.message
        } else if (typeof current === 'string') {
            message = current
        } else if (
            typeof current === 'object' &&
            'message' in current &&
            typeof current.message === 'string'
        ) {
            message = current.message
        }
        const lowered = message.toLowerCase()
        if (
            lowered.includes('42p01') ||
            ((lowered.includes('docker_event_log_policies') ||
                lowered.includes('retention_policies')) &&
                lowered.includes('does not exist'))
        ) {
            return true
        }

        if (typeof current === 'object') {
            const candidate = current as {
                cause?: unknown
                originalError?: unknown
                error?: unknown
            }
            for (const next of [
                candidate.cause,
                candidate.originalError,
                candidate.error,
            ]) {
                if (next !== undefined) {
                    queue.push(next)
                }
            }
        }
    }

    return false
}

export type DockerRuntimeActivitiesStoreShape = {
    /** Store an activity; one with the same fingerprint is already there and is left alone. */
    readonly insert: (
        record: ReturnType<typeof buildRuntimeActivityRecord>
    ) => Effect.Effect<void, DbError, DbRequirements>
    /** The most recent activities, newest first. */
    readonly listRecent: (
        limit: number
    ) => Effect.Effect<RuntimeActivityRow[], DbError, DbRequirements>
    readonly findById: (
        id: string
    ) => Effect.Effect<RuntimeActivityRow | null, DbError, DbRequirements>
    /** Delete every activity that occurred before `cutoff`; returns how many rows were removed. */
    readonly deleteOlderThan: (
        cutoff: Date
    ) => Effect.Effect<number, DbError, DbRequirements>
    /**
     * The unified `retention_policies.docker_activity` policy when a row exists;
     * otherwise the legacy `docker_event_log_policies` row, else the 7-day default.
     */
    readonly retentionPolicy: () => Effect.Effect<
        DockerActivityRetentionPolicy,
        DbError,
        DbRequirements
    >
    /** Back-compat day window: `retentionPolicy().days ?? 7`. */
    readonly retentionDays: () => Effect.Effect<number, DbError, DbRequirements>
}

type UnifiedPolicyRead =
    StoredDockerActivityRetentionPolicy | 'missing-table' | null

function readUnifiedDockerActivityRetentionPolicy(): Effect.Effect<
    StoredDockerActivityRetentionPolicy | null,
    DbError,
    DbRequirements
> {
    return Effect.flatMap(RuntimeDb, (database) =>
        database.use(async (db) => {
            const rows = await db
                .select({
                    enabled: retentionPolicies.enabled,
                    retentionDays: retentionPolicies.retentionDays,
                    retentionHours: retentionPolicies.retentionHours,
                })
                .from(retentionPolicies)
                .where(eq(retentionPolicies.scope, 'docker_activity'))
                .limit(1)
            return rows[0] ?? null
        })
    )
}

function readLegacyDockerActivityRetentionDays(): Effect.Effect<
    number | null,
    DbError,
    DbRequirements
> {
    return Effect.flatMap(RuntimeDb, (database) =>
        database.use(async (db) => {
            const rows = await db
                .select({
                    retentionDays: dockerEventLogPolicies.retentionDays,
                })
                .from(dockerEventLogPolicies)
                .where(
                    eq(dockerEventLogPolicies.id, DOCKER_EVENT_LOG_POLICY_ID)
                )
                .limit(1)
            return rows[0]?.retentionDays ?? null
        })
    )
}

/** Persisted docker runtime activities; a constant that reads the database from the Effect context when it runs. */
export class DockerRuntimeActivitiesStore extends Context.Service<
    DockerRuntimeActivitiesStore,
    DockerRuntimeActivitiesStoreShape
>()('runtime/DockerRuntimeActivitiesStore') {
    static readonly live = class DockerRuntimeActivitiesStoreImpl implements DockerRuntimeActivitiesStoreShape {
        insert = (record: ReturnType<typeof buildRuntimeActivityRecord>) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    await db
                        .insert(dockerRuntimeActivities)
                        .values(record)
                        .onConflictDoNothing({
                            target: [dockerRuntimeActivities.eventFingerprint],
                        })
                })
            )

        listRecent = (limit: number) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use((db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .orderBy(desc(dockerRuntimeActivities.occurredAt))
                        .limit(limit)
                )
            )

        findById = (id: string) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use((db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .where(eq(dockerRuntimeActivities.id, id))
                        .limit(1)
                        .then((rows) => rows[0] ?? null)
                )
            )

        deleteOlderThan = (cutoff: Date) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    // `rowCount` rather than `returning`: a first prune can remove hundreds of
                    // thousands of rows, and the ids are of no use to the caller.
                    const result = await db
                        .delete(dockerRuntimeActivities)
                        .where(lt(dockerRuntimeActivities.occurredAt, cutoff))
                    return result.rowCount ?? 0
                })
            )

        retentionPolicy = (): Effect.Effect<
            DockerActivityRetentionPolicy,
            DbError,
            DbRequirements
        > =>
            Effect.gen(function* () {
                const unified: UnifiedPolicyRead =
                    yield* readUnifiedDockerActivityRetentionPolicy().pipe(
                        Effect.catchIf(
                            (error: DbError) =>
                                isMissingEventLogPolicyTableError(error),
                            () => Effect.succeed('missing-table' as const)
                        )
                    )
                if (unified !== 'missing-table' && unified !== null) {
                    return resolveDockerActivityRetentionPolicy(unified)
                }

                const legacyDays =
                    yield* readLegacyDockerActivityRetentionDays().pipe(
                        Effect.catchIf(
                            (error: DbError) =>
                                isMissingEventLogPolicyTableError(error),
                            () => Effect.succeed(null)
                        )
                    )
                if (legacyDays === null) {
                    return {
                        enabled: true,
                        usable: true,
                        days: DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS,
                        configurationError: null,
                        source: 'default',
                    }
                }
                return {
                    enabled: true,
                    usable: true,
                    days: normalizeDockerEventLogRetentionDays(legacyDays),
                    configurationError: null,
                    source: 'docker_event_log_policy',
                }
            })

        retentionDays = (): Effect.Effect<number, DbError, DbRequirements> =>
            this.retentionPolicy().pipe(
                Effect.map(
                    (policy) =>
                        policy.days ?? DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS
                )
            )
    }
}
