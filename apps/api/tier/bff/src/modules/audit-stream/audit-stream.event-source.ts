import { and, asc, eq, gt, max } from 'drizzle-orm'
import { Effect } from 'effect'

import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import { platformAuditEvents } from '@deployer/schema/global/platform/platform-audit'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { mapAuthAuditEvent, mapPlatformAuditEvent } from './audit-stream.rules'

import type { AuditSiemEventSourceShape } from './audit-stream.port'
import type { AuditSiemEvent } from './audit-stream.port'

function clampBatchLimit(limit: number): number {
    if (!Number.isFinite(limit)) return 100
    return Math.min(Math.max(Math.trunc(limit), 1), 500)
}

/**
 * Explicit internal read path for audit SIEM delivery/status.
 *
 * ── TENANT ATTRIBUTION ───────────────────────────────────────────────────────
 * An organization-scoped sink reads ONLY rows stamped with that exact
 * `organization_id`; unattributed (NULL) and other-org rows are excluded.
 * A platform-scoped sink (`organizationId === null`) reads the whole selected
 * trail and is superAdmin managed.
 */
class AuditSiemEventSourceImpl implements AuditSiemEventSourceShape {
    readBatch(
        input: Parameters<AuditSiemEventSourceShape['readBatch']>[0]
    ): ReturnType<AuditSiemEventSourceShape['readBatch']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const limit = clampBatchLimit(input.limit)
            if (input.source === 'platform_audit') {
                const rows = yield* storage(database, (db) => {
                    const conditions = [
                        gt(platformAuditEvents.id, input.afterId),
                    ]
                    if (input.sink.organizationId !== null) {
                        conditions.push(
                            eq(
                                platformAuditEvents.organizationId,
                                input.sink.organizationId
                            )
                        )
                    }
                    return db
                        .select()
                        .from(platformAuditEvents)
                        .where(and(...conditions))
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(limit)
                })
                return rows.map((row) =>
                    mapPlatformAuditEvent({
                        ...row,
                        metadata: row.metadata,
                    })
                ) satisfies AuditSiemEvent[]
            }
            const rows = yield* storage(database, (db) => {
                const conditions = [gt(authAuditEvents.id, input.afterId)]
                if (input.sink.organizationId !== null) {
                    conditions.push(
                        eq(
                            authAuditEvents.organizationId,
                            input.sink.organizationId
                        )
                    )
                }
                return db
                    .select()
                    .from(authAuditEvents)
                    .where(and(...conditions))
                    .orderBy(asc(authAuditEvents.id))
                    .limit(limit)
            })
            return rows.map((row) =>
                mapAuthAuditEvent({
                    ...row,
                    detail: row.detail,
                })
            ) satisfies AuditSiemEvent[]
        })
    }

    latestEventId(
        input: Parameters<AuditSiemEventSourceShape['latestEventId']>[0]
    ): ReturnType<AuditSiemEventSourceShape['latestEventId']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            if (input.source === 'platform_audit') {
                const rows = yield* storage(database, (db) => {
                    const query = db
                        .select({ value: max(platformAuditEvents.id) })
                        .from(platformAuditEvents)
                    if (input.organizationId === null) return query
                    return query.where(
                        eq(
                            platformAuditEvents.organizationId,
                            input.organizationId
                        )
                    )
                })
                return rows[0]?.value ?? 0
            }
            const rows = yield* storage(database, (db) => {
                const query = db
                    .select({ value: max(authAuditEvents.id) })
                    .from(authAuditEvents)
                if (input.organizationId === null) return query
                return query.where(
                    eq(authAuditEvents.organizationId, input.organizationId)
                )
            })
            return rows[0]?.value ?? 0
        })
    }
}

export { AuditSiemEventSourceImpl }
export type { StorageFailure }
