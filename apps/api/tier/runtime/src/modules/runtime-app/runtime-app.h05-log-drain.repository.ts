import { and, asc, eq, gt, isNull, lte, or } from 'drizzle-orm'
import { Context } from 'effect'

import { runtimeLogs } from '@deployer/schema/global/runtime/logs'
import {
    runtimeAppLogDrainRuns,
    runtimeAppLogDrainState,
} from '@deployer/schema/global/runtime/runtime-app-h05-access-log'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { RUNTIME_APP_LOG_DRAIN_STATE_ID } from './runtime-app.h05-log-drain.rules'

import type {
    RuntimeAppLogDrainCursor,
    RuntimeAppLogDrainRunStatus,
    RuntimeAppLogDrainSourceRow,
} from './runtime-app.h05-log-drain.rules'

export type RuntimeAppLogDrainRunInsert = {
    readonly status: RuntimeAppLogDrainRunStatus
    readonly scanned: number
    readonly enqueued: number
    readonly batches: number
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
}

export type RuntimeAppLogDrainRepositoryShape = {
    readonly claimLease: (input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<{ readonly cursor: RuntimeAppLogDrainCursor | null } | null>
    readonly listSourceRows: (input: {
        readonly source: string | null
        readonly after: RuntimeAppLogDrainCursor | null
        readonly limit: number
    }) => Promise<RuntimeAppLogDrainSourceRow[]>
    readonly completeRun: (input: {
        readonly owner: string
        readonly now: Date
        readonly cursor: RuntimeAppLogDrainCursor | null
        readonly lastError: string | null
        readonly run: RuntimeAppLogDrainRunInsert
    }) => Promise<boolean>
    readonly releaseLease: (input: {
        readonly owner: string
        readonly now: Date
        readonly lastError?: string | null
    }) => Promise<void>
}

const toCursor = (row: {
    readonly cursorReceivedAt: Date | null
    readonly cursorId: string | null
}): RuntimeAppLogDrainCursor | null =>
    row.cursorReceivedAt === null || row.cursorId === null
        ? null
        : { receivedAt: row.cursorReceivedAt, id: row.cursorId }

const toSourceRow = (
    row: typeof runtimeLogs.$inferSelect
): RuntimeAppLogDrainSourceRow => ({
    id: row.id,
    fingerprint: row.fingerprint,
    containerId: row.containerId,
    containerName: row.containerName,
    nodeId: row.nodeId ?? null,
    serviceId: row.serviceId,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    environment: row.environment,
    stream: row.stream,
    level: row.level,
    message: row.message,
    fields: row.fields ?? null,
    traceparent: row.traceparent ?? null,
    traceId: row.traceId ?? null,
    spanId: row.spanId ?? null,
    organizationId: row.organizationId ?? null,
    source: row.source,
    occurredAt: row.occurredAt,
    receivedAt: row.receivedAt,
})

export class RuntimeAppLogDrainRepository extends Context.Service<
    RuntimeAppLogDrainRepository,
    RuntimeAppLogDrainRepositoryShape
>()('runtime/RuntimeAppLogDrainRepository') {
    static readonly live = class RuntimeAppLogDrainRepositoryImpl implements RuntimeAppLogDrainRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        private async ensureState(): Promise<void> {
            await this.db
                .insert(runtimeAppLogDrainState)
                .values({ id: RUNTIME_APP_LOG_DRAIN_STATE_ID })
                .onConflictDoNothing()
        }

        async claimLease(input: {
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<{
            readonly cursor: RuntimeAppLogDrainCursor | null
        } | null> {
            await this.ensureState()
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const rows = await this.db
                .update(runtimeAppLogDrainState)
                .set({
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeAppLogDrainState.id,
                            RUNTIME_APP_LOG_DRAIN_STATE_ID
                        ),
                        or(
                            isNull(runtimeAppLogDrainState.leaseOwner),
                            isNull(runtimeAppLogDrainState.leaseExpiresAt),
                            lte(
                                runtimeAppLogDrainState.leaseExpiresAt,
                                input.now
                            )
                        )
                    )
                )
                .returning({
                    cursorReceivedAt: runtimeAppLogDrainState.cursorReceivedAt,
                    cursorId: runtimeAppLogDrainState.cursorId,
                })
            const row = rows[0]
            return row === undefined ? null : { cursor: toCursor(row) }
        }

        async listSourceRows(input: {
            readonly source: string | null
            readonly after: RuntimeAppLogDrainCursor | null
            readonly limit: number
        }): Promise<RuntimeAppLogDrainSourceRow[]> {
            const clauses = [
                ...(input.source === null
                    ? []
                    : [eq(runtimeLogs.source, input.source)]),
                ...(input.after === null
                    ? []
                    : [
                          or(
                              gt(
                                  runtimeLogs.receivedAt,
                                  input.after.receivedAt
                              ),
                              and(
                                  eq(
                                      runtimeLogs.receivedAt,
                                      input.after.receivedAt
                                  ),
                                  gt(runtimeLogs.id, input.after.id)
                              )
                          ),
                      ]),
            ]
            const where = clauses.length === 0 ? undefined : and(...clauses)
            const rows = await this.db
                .select()
                .from(runtimeLogs)
                .where(where)
                .orderBy(asc(runtimeLogs.receivedAt), asc(runtimeLogs.id))
                .limit(Math.max(1, input.limit))
            return rows.map(toSourceRow)
        }

        async completeRun(input: {
            readonly owner: string
            readonly now: Date
            readonly cursor: RuntimeAppLogDrainCursor | null
            readonly lastError: string | null
            readonly run: RuntimeAppLogDrainRunInsert
        }): Promise<boolean> {
            return this.db.transaction(async (tx) => {
                const updated = await tx
                    .update(runtimeAppLogDrainState)
                    .set({
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        lastRunAt: input.now,
                        lastError: input.lastError,
                        updatedAt: input.now,
                        ...(input.cursor === null
                            ? {}
                            : {
                                  cursorReceivedAt: input.cursor.receivedAt,
                                  cursorId: input.cursor.id,
                              }),
                    })
                    .where(
                        and(
                            eq(
                                runtimeAppLogDrainState.id,
                                RUNTIME_APP_LOG_DRAIN_STATE_ID
                            ),
                            eq(runtimeAppLogDrainState.leaseOwner, input.owner)
                        )
                    )
                    .returning({ id: runtimeAppLogDrainState.id })
                if (updated.length === 0) return false
                await tx.insert(runtimeAppLogDrainRuns).values({
                    status: input.run.status,
                    scanned: input.run.scanned,
                    enqueued: input.run.enqueued,
                    batches: input.run.batches,
                    refusalCode: input.run.refusalCode,
                    dependency: input.run.dependency,
                    manualPath: input.run.manualPath,
                    error: input.run.error,
                    startedAt: input.run.startedAt,
                    finishedAt: input.run.finishedAt,
                })
                return true
            })
        }

        async releaseLease(input: {
            readonly owner: string
            readonly now: Date
            readonly lastError?: string | null
        }): Promise<void> {
            await this.db
                .update(runtimeAppLogDrainState)
                .set({
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.now,
                    ...(input.lastError === undefined
                        ? {}
                        : { lastError: input.lastError }),
                })
                .where(
                    and(
                        eq(
                            runtimeAppLogDrainState.id,
                            RUNTIME_APP_LOG_DRAIN_STATE_ID
                        ),
                        eq(runtimeAppLogDrainState.leaseOwner, input.owner)
                    )
                )
        }
    }
}
