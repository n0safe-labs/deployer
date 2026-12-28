/**
 * FEAT-051 — cleanup runs stored in the existing `docker_runtime_activities`
 * table.
 *
 * A dedicated table would need a migration and would duplicate the activity
 * feed that already exists. Each run is one row: a cleanup-specific `action`
 * (`cleanup.run.scheduled` / `cleanup.run.manual`), the structured run record in
 * `payload`, and standard status/severity columns so the row behaves exactly
 * like every other activity. Nothing secret is stored: image/volume/network
 * names and byte counts only.
 */

import { and, desc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dockerRuntimeActivities } from '@deployer/schema/global/runtime/docker-runtime-activity'
import {
    dockerCleanupRunSchema,
    type DockerCleanupRun,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

type CleanupActivityRow = typeof dockerRuntimeActivities.$inferSelect

export const DOCKER_CLEANUP_ACTION_SCHEDULED = 'cleanup.run.scheduled'
export const DOCKER_CLEANUP_ACTION_MANUAL = 'cleanup.run.manual'
export const DOCKER_CLEANUP_ACTIONS = [
    DOCKER_CLEANUP_ACTION_SCHEDULED,
    DOCKER_CLEANUP_ACTION_MANUAL,
] as const

const actionFor = (run: DockerCleanupRun): string =>
    run.trigger === 'manual'
        ? DOCKER_CLEANUP_ACTION_MANUAL
        : DOCKER_CLEANUP_ACTION_SCHEDULED

const statusFor = (
    run: DockerCleanupRun
): 'running' | 'completed' | 'error' | 'info' => {
    switch (run.status) {
        case 'running':
            return 'running'
        case 'error':
            return 'error'
        case 'skipped':
            return 'info'
        case 'completed':
            return 'completed'
    }
}

const severityFor = (run: DockerCleanupRun): 'info' | 'warning' | 'error' => {
    switch (run.status) {
        case 'error':
            return 'error'
        case 'skipped':
            return 'warning'
        default:
            return 'info'
    }
}

const messageFor = (run: DockerCleanupRun): string => {
    if (run.status === 'running') {
        return `Docker cleanup started (${run.trigger}${run.dryRun ? ', dry-run' : ''})`
    }
    if (run.status === 'error') {
        return `Docker cleanup failed: ${run.error ?? 'unknown error'}`
    }
    if (run.status === 'skipped') {
        return `Docker cleanup skipped: ${run.reason ?? 'no reason recorded'}`
    }
    return `Docker cleanup finished: reclaimed ${String(run.reclaimedBytes)} byte(s), removed ${String(
        run.counts.images.removed +
            run.counts.containers.removed +
            run.counts.volumes.removed +
            run.counts.networks.removed
    )} resource(s)${run.dryRun ? ' (dry-run)' : ''}`
}

/** The row to insert when a run starts. */
export function toCleanupActivityRecord(
    run: DockerCleanupRun,
    actorId: string | null
): typeof dockerRuntimeActivities.$inferInsert {
    return {
        id: run.id,
        eventFingerprint: `docker-cleanup:${run.id}`,
        eventId: run.id,
        flowId: 'docker-cleanup',
        source: 'daemon',
        action: actionFor(run),
        actorId,
        status: statusFor(run),
        category: 'runtime-event',
        severity: severityFor(run),
        message: messageFor(run),
        actorAttributes: {
            trigger: run.trigger,
            dryRun: String(run.dryRun),
            status: run.status,
        },
        payload: run,
        raw: run,
        occurredAt: new Date(run.startedAt),
        createdAt: new Date(run.startedAt),
        updatedAt: new Date(run.finishedAt ?? run.startedAt),
    }
}

/** The row after a run finishes: status, message and the full record move together. */
export function toCleanupActivityFinish(
    run: DockerCleanupRun
): Partial<typeof dockerRuntimeActivities.$inferInsert> {
    return {
        status: statusFor(run),
        severity: severityFor(run),
        message: messageFor(run),
        payload: run,
        raw: run,
        updatedAt: new Date(run.finishedAt ?? run.startedAt),
    }
}

/** A stored row as the contract run, or null when the payload is not one we wrote. */
export function fromCleanupActivityRow(
    row: Pick<CleanupActivityRow, 'payload'>
): DockerCleanupRun | null {
    const parsed = dockerCleanupRunSchema.safeParse(row.payload)
    return parsed.success ? parsed.data : null
}

export type DockerCleanupRunsStoreShape = {
    readonly start: (
        run: DockerCleanupRun,
        actorId: string | null
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly finish: (
        run: DockerCleanupRun
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listRecent: (
        limit: number
    ) => Effect.Effect<DockerCleanupRun[], StorageFailure, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<DockerCleanupRun | null, StorageFailure, DatabasePort>
    /** When the newest scheduled attempt started; used to honour the interval after a restart. */
    readonly latestScheduledStartedAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        DatabasePort
    >
}

export class DockerCleanupRunsStore extends Context.Service<
    DockerCleanupRunsStore,
    DockerCleanupRunsStoreShape
>()('runtime/DockerCleanupRunsStore') {
    static readonly live = class DockerCleanupRunsStoreImpl implements DockerCleanupRunsStoreShape {
        start(
            run: DockerCleanupRun,
            actorId: string | null
        ): ReturnType<DockerCleanupRunsStoreShape['start']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(dockerRuntimeActivities)
                        .values(toCleanupActivityRecord(run, actorId))
                ).pipe(Effect.asVoid)
            })
        }

        finish(
            run: DockerCleanupRun
        ): ReturnType<DockerCleanupRunsStoreShape['finish']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(dockerRuntimeActivities)
                        .set(toCleanupActivityFinish(run))
                        .where(eq(dockerRuntimeActivities.id, run.id))
                ).pipe(Effect.asVoid)
            })
        }

        listRecent(
            limit: number
        ): ReturnType<DockerCleanupRunsStoreShape['listRecent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .where(
                            and(
                                eq(dockerRuntimeActivities.source, 'daemon'),
                                inArray(dockerRuntimeActivities.action, [
                                    ...DOCKER_CLEANUP_ACTIONS,
                                ])
                            )
                        )
                        .orderBy(desc(dockerRuntimeActivities.occurredAt))
                        .limit(limit)
                )
                return rows.flatMap((row) => {
                    const run = fromCleanupActivityRow(row)
                    return run === null ? [] : [run]
                })
            })
        }

        findById(
            id: string
        ): ReturnType<DockerCleanupRunsStoreShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .where(
                            and(
                                eq(dockerRuntimeActivities.id, id),
                                eq(dockerRuntimeActivities.source, 'daemon'),
                                inArray(dockerRuntimeActivities.action, [
                                    ...DOCKER_CLEANUP_ACTIONS,
                                ])
                            )
                        )
                        .limit(1)
                )
                return rows[0] === undefined
                    ? null
                    : fromCleanupActivityRow(rows[0])
            })
        }

        latestScheduledStartedAt(): ReturnType<
            DockerCleanupRunsStoreShape['latestScheduledStartedAt']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            occurredAt: dockerRuntimeActivities.occurredAt,
                        })
                        .from(dockerRuntimeActivities)
                        .where(
                            and(
                                eq(dockerRuntimeActivities.source, 'daemon'),
                                eq(
                                    dockerRuntimeActivities.action,
                                    DOCKER_CLEANUP_ACTION_SCHEDULED
                                )
                            )
                        )
                        .orderBy(desc(dockerRuntimeActivities.occurredAt))
                        .limit(1)
                )
                return rows[0]?.occurredAt ?? null
            })
        }
    }
}
