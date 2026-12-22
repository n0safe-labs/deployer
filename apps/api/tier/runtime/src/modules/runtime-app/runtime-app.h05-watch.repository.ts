import { randomBytes } from 'node:crypto'

import { and, asc, desc, eq, gt, sql } from 'drizzle-orm'

import {
    runtimeAppWatchCursors,
    runtimeAppWatchEvents,
    runtimeAppWatchHeads,
    type RuntimeAppWatchKind,
} from '@deployer/schema/global/runtime/runtime-app-h05-watch'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RUNTIME_APP_WATCH_PRUNE_BATCH_LIMIT_DEFAULT,
    normalizeChangedKeys,
    resolveWatchMaxEventsPerScope,
    resolveWatchRetentionHours,
    type RuntimeAppWatchScopeDescriptor,
} from './runtime-app.h05-watch.rules'

export type RuntimeAppWatchHead = {
    readonly scopeKey: string
    readonly kind: RuntimeAppWatchKind
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly subjectKey: string
    readonly revision: string
    readonly etag: string
    readonly lastModified: Date
    readonly sequence: number
}

export type RuntimeAppWatchEventRecord = {
    readonly id: number
    readonly scopeKey: string
    readonly kind: RuntimeAppWatchKind
    readonly organizationId: string
    readonly sequence: number
    readonly revision: string
    readonly etag: string
    readonly changedKeys: string[]
    readonly event: Record<string, unknown>
    readonly lastModified: Date
    readonly createdAt: Date
}

export type RuntimeAppWatchCursorRecord = {
    readonly id: string
    readonly kind: RuntimeAppWatchKind
    readonly scopeKey: string
    readonly organizationId: string
    readonly lastSequence: number
    readonly createdAt: Date
    readonly expiresAt: Date
}

export type RuntimeAppWatchCommitInput = {
    readonly scope: RuntimeAppWatchScopeDescriptor
    readonly revision: string
    readonly etag: string
    readonly lastModified: Date
    readonly now: Date
    readonly event: Record<string, unknown>
    readonly initialChangedKeys: readonly string[]
    readonly diff: (previousEvent: Record<string, unknown>) => readonly string[]
    readonly maxEventsPerScope: number
    readonly retentionHours: number
    readonly pruneBatchLimit?: number
}

export type RuntimeAppWatchCommitResult = {
    readonly head: RuntimeAppWatchHead
    readonly event: RuntimeAppWatchEventRecord | null
    readonly created: boolean
}

export type RuntimeAppWatchPruneOptions = {
    readonly retentionHours: number
    readonly maxEventsPerScope: number
    readonly batchLimit?: number
}

export type RuntimeAppWatchPruneResult = {
    readonly eventsDeleted: number
    readonly cursorsDeleted: number
}

/**
 * Persistence contract for durable config/flags watch state. The repository
 * implementation backs the live runtime; tests share an in-memory store with
 * identical semantics across multiple service instances.
 */
export type RuntimeAppWatchPersistence = {
    readonly watchHead: (
        scopeKey: string
    ) => Promise<RuntimeAppWatchHead | null>
    readonly latestWatchEvent: (
        scopeKey: string
    ) => Promise<RuntimeAppWatchEventRecord | null>
    readonly latestWatchEventAfter: (
        scopeKey: string,
        afterSequence: number
    ) => Promise<RuntimeAppWatchEventRecord | null>
    readonly listWatchEventsAfter: (
        scopeKey: string,
        afterSequence: number,
        limit: number
    ) => Promise<RuntimeAppWatchEventRecord[]>
    readonly oldestWatchEventSequence: (
        scopeKey: string
    ) => Promise<number | null>
    readonly commitWatchSnapshot: (
        input: RuntimeAppWatchCommitInput
    ) => Promise<RuntimeAppWatchCommitResult>
    readonly createWatchCursor: (input: {
        readonly kind: RuntimeAppWatchKind
        readonly scopeKey: string
        readonly organizationId: string
        readonly lastSequence: number
        readonly now: Date
        readonly ttlSeconds: number
    }) => Promise<RuntimeAppWatchCursorRecord>
    readonly getWatchCursor: (
        id: string
    ) => Promise<RuntimeAppWatchCursorRecord | null>
    readonly pruneWatch: (
        now: Date,
        options: RuntimeAppWatchPruneOptions
    ) => Promise<RuntimeAppWatchPruneResult>
    /** Convenience prune using env/default retention and per-scope bounds. */
    readonly prune: (
        now: Date,
        options?: Partial<RuntimeAppWatchPruneOptions>
    ) => Promise<RuntimeAppWatchPruneResult>
}

function numberValue(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'bigint') return Number(value)
    if (typeof value === 'string') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) return parsed
    }
    return 0
}

function dateValue(value: unknown): Date {
    if (value instanceof Date) return value
    if (typeof value === 'string' || typeof value === 'number') {
        return new Date(value)
    }
    return new Date(0)
}

function headFromRow(
    row: typeof runtimeAppWatchHeads.$inferSelect
): RuntimeAppWatchHead {
    return {
        scopeKey: row.scopeKey,
        kind: row.kind,
        organizationId: row.organizationId,
        projectId: row.projectId ?? null,
        environmentId: row.environmentId ?? null,
        environment: row.environment ?? null,
        serviceId: row.serviceId ?? null,
        deploymentId: row.deploymentId ?? null,
        workloadId: row.workloadId ?? null,
        subjectKey: row.subjectKey,
        revision: row.revision,
        etag: row.etag,
        lastModified: dateValue(row.lastModified),
        sequence: numberValue(row.sequence),
    }
}

function eventFromRow(
    row: typeof runtimeAppWatchEvents.$inferSelect
): RuntimeAppWatchEventRecord {
    const event =
        typeof row.event === 'object' &&
        row.event !== null &&
        !Array.isArray(row.event)
            ? (row.event as Record<string, unknown>)
            : {}
    const changedKeys = Array.isArray(row.changedKeys)
        ? row.changedKeys.filter(
              (key): key is string => typeof key === 'string'
          )
        : []
    return {
        id: numberValue(row.id),
        scopeKey: row.scopeKey,
        kind: row.kind,
        organizationId: row.organizationId,
        sequence: numberValue(row.sequence),
        revision: row.revision,
        etag: row.etag,
        changedKeys,
        event,
        lastModified: dateValue(row.lastModified),
        createdAt: dateValue(row.createdAt),
    }
}

function cursorFromRow(
    row: typeof runtimeAppWatchCursors.$inferSelect
): RuntimeAppWatchCursorRecord {
    return {
        id: row.id,
        kind: row.kind,
        scopeKey: row.scopeKey,
        organizationId: row.organizationId,
        lastSequence: numberValue(row.lastSequence),
        createdAt: dateValue(row.createdAt),
        expiresAt: dateValue(row.expiresAt),
    }
}

function rowCountOf(result: unknown): number {
    const value = result as {
        readonly rowCount?: unknown
        readonly rows?: readonly unknown[]
    }
    if (typeof value.rowCount === 'number') return value.rowCount
    return Array.isArray(value.rows) ? value.rows.length : 0
}

function cursorId(): string {
    return `wcur_${randomBytes(18).toString('base64url')}`
}

/** Live Drizzle/PostgreSQL implementation of the durable watch store. */
export class RuntimeAppWatchRepositoryLive implements RuntimeAppWatchPersistence {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async watchHead(scopeKey: string): Promise<RuntimeAppWatchHead | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppWatchHeads)
            .where(eq(runtimeAppWatchHeads.scopeKey, scopeKey))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : headFromRow(row)
    }

    async latestWatchEvent(
        scopeKey: string
    ): Promise<RuntimeAppWatchEventRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppWatchEvents)
            .where(eq(runtimeAppWatchEvents.scopeKey, scopeKey))
            .orderBy(desc(runtimeAppWatchEvents.sequence))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : eventFromRow(row)
    }

    async latestWatchEventAfter(
        scopeKey: string,
        afterSequence: number
    ): Promise<RuntimeAppWatchEventRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppWatchEvents)
            .where(
                and(
                    eq(runtimeAppWatchEvents.scopeKey, scopeKey),
                    gt(runtimeAppWatchEvents.sequence, afterSequence)
                )
            )
            .orderBy(desc(runtimeAppWatchEvents.sequence))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : eventFromRow(row)
    }

    async listWatchEventsAfter(
        scopeKey: string,
        afterSequence: number,
        limit: number
    ): Promise<RuntimeAppWatchEventRecord[]> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppWatchEvents)
            .where(
                and(
                    eq(runtimeAppWatchEvents.scopeKey, scopeKey),
                    gt(runtimeAppWatchEvents.sequence, afterSequence)
                )
            )
            .orderBy(asc(runtimeAppWatchEvents.sequence))
            .limit(Math.max(1, Math.trunc(limit)))
        return rows.map(eventFromRow)
    }

    async oldestWatchEventSequence(scopeKey: string): Promise<number | null> {
        const rows = await this.databaseService.db
            .select({ sequence: runtimeAppWatchEvents.sequence })
            .from(runtimeAppWatchEvents)
            .where(eq(runtimeAppWatchEvents.scopeKey, scopeKey))
            .orderBy(asc(runtimeAppWatchEvents.sequence))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : numberValue(row.sequence)
    }

    async commitWatchSnapshot(
        input: RuntimeAppWatchCommitInput
    ): Promise<RuntimeAppWatchCommitResult> {
        const result = await this.databaseService.db.transaction(async (tx) => {
            const scope = input.scope
            let existingRows = await tx
                .select()
                .from(runtimeAppWatchHeads)
                .where(eq(runtimeAppWatchHeads.scopeKey, scope.scopeKey))
                .limit(1)
                .for('update')
            let existing = existingRows[0]

            if (existing === undefined) {
                const inserted = await tx
                    .insert(runtimeAppWatchHeads)
                    .values({
                        scopeKey: scope.scopeKey,
                        kind: scope.kind,
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        environmentId: scope.environmentId,
                        environment: scope.environment,
                        serviceId: scope.serviceId,
                        deploymentId: scope.deploymentId,
                        workloadId: scope.workloadId,
                        subjectKey: scope.subjectKey,
                        revision: input.revision,
                        etag: input.etag,
                        lastModified: input.lastModified,
                        sequence: 1,
                        updatedAt: input.now,
                        createdAt: input.now,
                    })
                    .onConflictDoNothing({
                        target: runtimeAppWatchHeads.scopeKey,
                    })
                    .returning()
                if (inserted[0] !== undefined) {
                    const changedKeys = normalizeChangedKeys(
                        input.initialChangedKeys
                    )
                    const eventPayload = {
                        ...input.event,
                        changedKeys,
                    }
                    const eventRows = await tx
                        .insert(runtimeAppWatchEvents)
                        .values({
                            scopeKey: scope.scopeKey,
                            kind: scope.kind,
                            organizationId: scope.organizationId,
                            sequence: 1,
                            revision: input.revision,
                            etag: input.etag,
                            changedKeys,
                            event: eventPayload,
                            lastModified: input.lastModified,
                            createdAt: input.now,
                        })
                        .returning()
                    const eventRow = eventRows[0]
                    if (eventRow === undefined) {
                        throw new Error('Watch event row was not created')
                    }
                    return {
                        head: headFromRow(inserted[0]),
                        event: eventFromRow(eventRow),
                        created: true,
                    }
                }
                existingRows = await tx
                    .select()
                    .from(runtimeAppWatchHeads)
                    .where(eq(runtimeAppWatchHeads.scopeKey, scope.scopeKey))
                    .limit(1)
                    .for('update')
                existing = existingRows[0]
            }

            if (existing === undefined) {
                throw new Error('Watch head could not be created or locked')
            }
            const currentHead = headFromRow(existing)
            if (
                currentHead.revision === input.revision &&
                currentHead.etag === input.etag
            ) {
                return {
                    head: currentHead,
                    event: null,
                    created: false,
                }
            }

            const latestRows = await tx
                .select()
                .from(runtimeAppWatchEvents)
                .where(eq(runtimeAppWatchEvents.scopeKey, scope.scopeKey))
                .orderBy(desc(runtimeAppWatchEvents.sequence))
                .limit(1)
            const latest = latestRows[0]
            const changedKeys =
                latest === undefined
                    ? normalizeChangedKeys(input.initialChangedKeys)
                    : normalizeChangedKeys(
                          input.diff(eventFromRow(latest).event)
                      )
            const sequence = currentHead.sequence + 1
            const eventPayload = {
                ...input.event,
                changedKeys,
            }
            const eventRows = await tx
                .insert(runtimeAppWatchEvents)
                .values({
                    scopeKey: scope.scopeKey,
                    kind: scope.kind,
                    organizationId: scope.organizationId,
                    sequence,
                    revision: input.revision,
                    etag: input.etag,
                    changedKeys,
                    event: eventPayload,
                    lastModified: input.lastModified,
                    createdAt: input.now,
                })
                .returning()
            const eventRow = eventRows[0]
            if (eventRow === undefined) {
                throw new Error('Watch event row was not created')
            }
            const updatedRows = await tx
                .update(runtimeAppWatchHeads)
                .set({
                    revision: input.revision,
                    etag: input.etag,
                    lastModified: input.lastModified,
                    sequence,
                    updatedAt: input.now,
                })
                .where(eq(runtimeAppWatchHeads.scopeKey, scope.scopeKey))
                .returning()
            const updated = updatedRows[0]
            if (updated === undefined) {
                throw new Error('Watch head row was not updated')
            }
            return {
                head: headFromRow(updated),
                event: eventFromRow(eventRow),
                created: false,
            }
        })

        if (result.created || result.event !== null) {
            await this.pruneWatch(input.now, {
                retentionHours: input.retentionHours,
                maxEventsPerScope: input.maxEventsPerScope,
                batchLimit:
                    input.pruneBatchLimit ??
                    RUNTIME_APP_WATCH_PRUNE_BATCH_LIMIT_DEFAULT,
            })
        }
        return result
    }

    async createWatchCursor(input: {
        readonly kind: RuntimeAppWatchKind
        readonly scopeKey: string
        readonly organizationId: string
        readonly lastSequence: number
        readonly now: Date
        readonly ttlSeconds: number
    }): Promise<RuntimeAppWatchCursorRecord> {
        const expiresAt = new Date(
            input.now.getTime() + input.ttlSeconds * 1000
        )
        const rows = await this.databaseService.db
            .insert(runtimeAppWatchCursors)
            .values({
                id: cursorId(),
                kind: input.kind,
                scopeKey: input.scopeKey,
                organizationId: input.organizationId,
                lastSequence: input.lastSequence,
                createdAt: input.now,
                expiresAt,
            })
            .returning()
        const row = rows[0]
        if (row === undefined) {
            throw new Error('Watch cursor row was not created')
        }
        return cursorFromRow(row)
    }

    async getWatchCursor(
        id: string
    ): Promise<RuntimeAppWatchCursorRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppWatchCursors)
            .where(eq(runtimeAppWatchCursors.id, id))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : cursorFromRow(row)
    }

    async prune(
        now: Date,
        options: Partial<RuntimeAppWatchPruneOptions> = {}
    ): Promise<RuntimeAppWatchPruneResult> {
        return this.pruneWatch(now, {
            retentionHours:
                options.retentionHours ??
                resolveWatchRetentionHours(process.env),
            maxEventsPerScope:
                options.maxEventsPerScope ??
                resolveWatchMaxEventsPerScope(process.env),
            ...(options.batchLimit === undefined
                ? {}
                : { batchLimit: options.batchLimit }),
        })
    }

    async pruneWatch(
        now: Date,
        options: RuntimeAppWatchPruneOptions
    ): Promise<RuntimeAppWatchPruneResult> {
        const batchLimit = Math.max(
            1,
            Math.trunc(
                options.batchLimit ??
                    RUNTIME_APP_WATCH_PRUNE_BATCH_LIMIT_DEFAULT
            )
        )
        const cutoff = new Date(
            now.getTime() - options.retentionHours * 60 * 60 * 1000
        )
        const db = this.databaseService.db
        const expired = await db.execute(sql`
            DELETE FROM runtime_app_watch_cursors
            WHERE id IN (
                SELECT id FROM runtime_app_watch_cursors
                WHERE expires_at <= ${now}
                ORDER BY expires_at ASC
                LIMIT ${batchLimit}
            )
            RETURNING id
        `)
        const oldEvents = await db.execute(sql`
            DELETE FROM runtime_app_watch_events
            WHERE id IN (
                SELECT id FROM runtime_app_watch_events
                WHERE created_at < ${cutoff}
                ORDER BY created_at ASC
                LIMIT ${batchLimit}
            )
            RETURNING id
        `)
        const overMax = await db.execute(sql`
            WITH ranked AS (
                SELECT id,
                       row_number() OVER (
                           PARTITION BY scope_key
                           ORDER BY sequence DESC
                       ) AS rn
                FROM runtime_app_watch_events
            )
            DELETE FROM runtime_app_watch_events
            WHERE id IN (
                SELECT id FROM ranked
                WHERE rn > ${options.maxEventsPerScope}
                ORDER BY id ASC
                LIMIT ${batchLimit}
            )
            RETURNING id
        `)
        return {
            eventsDeleted: rowCountOf(oldEvents) + rowCountOf(overMax),
            cursorsDeleted: rowCountOf(expired),
        }
    }
}

export function defaultWatchPruneOptions(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppWatchPruneOptions {
    return {
        retentionHours: resolveWatchRetentionHours(env),
        maxEventsPerScope: resolveWatchMaxEventsPerScope(env),
        batchLimit: RUNTIME_APP_WATCH_PRUNE_BATCH_LIMIT_DEFAULT,
    }
}
