import { desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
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

        const message =
            current instanceof Error ? current.message : String(current)
        const lowered = message.toLowerCase()
        if (
            lowered.includes('42p01') ||
            (lowered.includes('docker_event_log_policies') &&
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
    /** The configured retention window in days, or 7 when absent, invalid or the policy table is not migrated. */
    readonly retentionDays: () => Effect.Effect<number, DbError, DbRequirements>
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

        retentionDays = () =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const rows = await db
                        .select({
                            retentionDays: dockerEventLogPolicies.retentionDays,
                        })
                        .from(dockerEventLogPolicies)
                        .where(
                            eq(
                                dockerEventLogPolicies.id,
                                DOCKER_EVENT_LOG_POLICY_ID
                            )
                        )
                        .limit(1)
                    return normalizeDockerEventLogRetentionDays(
                        rows[0]?.retentionDays
                    )
                })
            ).pipe(
                Effect.catchIf(
                    (error: DbError) =>
                        isMissingEventLogPolicyTableError(error),
                    () =>
                        Effect.succeed(DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS)
                )
            )
    }
}
