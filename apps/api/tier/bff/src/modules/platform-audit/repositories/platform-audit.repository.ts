import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    ilike,
    lt,
    lte,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { PlatformAuditListQuery } from '@deployer/bff-contracts'
import { platformAuditEvents } from '@deployer/nest-schema/global/platform/platform-audit'
import { platformAuditCheckpoints } from '@deployer/nest-schema/global/platform/platform-audit-checkpoint'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** One stored event, exactly as the table returns it. */
export type PlatformAuditRow = typeof platformAuditEvents.$inferSelect

/** The row the hash chain appends. `prevHash` and `hash` are decided by the caller's builder. */
export type NewPlatformAuditRow = typeof platformAuditEvents.$inferInsert

/** One stored retention checkpoint, exactly as the table returns it. */
export type PlatformAuditCheckpointRow =
    typeof platformAuditCheckpoints.$inferSelect

/**
 * The checkpoint fields the service hashes and the repository inserts.
 *
 * Deliberately not `$inferInsert`: a dry run returns this object with no row id or createdAt, and
 * the service must share exactly the fields the hash covers with the writer.
 */
export type PlatformAuditCheckpointDraft = {
    readonly cutoff: Date
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

/** What a prune tells the service before it builds the checkpoint hash. */
export type PlatformAuditPruneFacts = {
    readonly cutoff: Date
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly previousCheckpointHash: string | null
}

/** The boundary the retention panel shows for the oldest/newest stored event. */
export type PlatformAuditBoundary = {
    readonly id: number
    readonly occurredAt: Date
    readonly prevHash: string | null
    readonly hash: string
}

/** The counts and checkpoints the retention status is composed from. */
export type PlatformAuditStats = {
    readonly eventCount: number
    readonly oldest: PlatformAuditBoundary | null
    readonly newest: PlatformAuditBoundary | null
    readonly checkpointCount: number
    readonly latestCheckpoint: PlatformAuditCheckpointRow | null
}

/** The newest checkpoints, oldest first, plus whether an older one was left out. */
export type PlatformAuditCheckpointWindow = {
    readonly rows: readonly PlatformAuditCheckpointRow[]
    readonly hasOlder: boolean
}

/** What one prune call actually did (or, on a dry run, what it would do). */
export type PlatformAuditPruneOutcome = {
    /** Rows older than the cutoff in the deletable prefix (may exceed the cap). */
    readonly eligible: number
    /** Rows deleted by this call; always 0 on a dry run. */
    readonly deleted: number
    /** True when eligible > rowCap; another call can continue the prefix. */
    readonly truncated: boolean
    /** The written checkpoint on a real prune; null otherwise. */
    readonly checkpoint: PlatformAuditCheckpointRow | null
    /** The computed checkpoint on a dry run; null otherwise. */
    readonly preview: PlatformAuditCheckpointDraft | null
}

export type PruneInput = {
    readonly cutoff: Date
    readonly rowCap: number
    readonly dryRun: boolean
    /**
     * Runs INSIDE the prune transaction with the previous checkpoint hash it must commit to. The
     * service owns the canonical form and SHA-256; the repository owns the serialization.
     */
    readonly buildCheckpoint: (
        facts: PlatformAuditPruneFacts
    ) => PlatformAuditCheckpointDraft
}

type ListResult = {
    readonly rows: readonly PlatformAuditRow[]
    readonly hasMore: boolean
}

type WindowInput = {
    readonly fromId?: number | undefined
    readonly toId?: number | undefined
    readonly limit: number
}

type WindowResult = {
    readonly rows: readonly PlatformAuditRow[]
    /** The hash of the row immediately before the window, when one exists. */
    readonly predecessorHash: string | null
}

type ExportInput = {
    readonly query: Omit<PlatformAuditListQuery, 'beforeId' | 'limit'>
    readonly limit: number
}

type ExportResult = {
    /** Oldest first, so the file can be read as a history. */
    readonly rows: readonly PlatformAuditRow[]
    /** True when the cap stopped the walk. */
    readonly truncated: boolean
}

export type PlatformAuditRepositoryShape = {
    /**
     * Append exactly one row, serialized against every other append.
     *
     * The `build` callback runs INSIDE the transaction and after the advisory lock, so the
     * `prevHash` it receives cannot be the head another replica is about to replace. A single
     * chain with two concurrent appends would fork; the lock is what makes "the previous hash"
     * have one answer.
     */
    readonly append: (
        build: (prevHash: string | null) => NewPlatformAuditRow
    ) => Effect.Effect<PlatformAuditRow, unknown, DatabasePort>

    /** One newest-first page, filterable by every column the screen exposes. */
    readonly list: (
        query: PlatformAuditListQuery
    ) => Effect.Effect<ListResult, unknown, DatabasePort>

    /** A chronological window plus the hash just before it, for the verifier. */
    readonly window: (
        input: WindowInput
    ) => Effect.Effect<WindowResult, unknown, DatabasePort>

    /** The oldest rows matching the filters, capped and flagged when the cap stops the walk. */
    readonly exportRows: (
        input: ExportInput
    ) => Effect.Effect<ExportResult, unknown, DatabasePort>

    /** Counts, the two chain boundaries and the newest checkpoint, in one read. */
    readonly stats: () => Effect.Effect<
        PlatformAuditStats,
        StorageFailure,
        DatabasePort
    >

    /** The newest `limit` checkpoints, oldest first, and whether an older one exists. */
    readonly checkpoints: (
        limit: number
    ) => Effect.Effect<
        PlatformAuditCheckpointWindow,
        StorageFailure,
        DatabasePort
    >

    /**
     * Delete the oldest prefix older than `cutoff`, capped at `rowCap`, and append its checkpoint.
     *
     * Selection, deletion and checkpoint insertion share one transaction and the audit chain's
     * advisory lock, so an append cannot slip between "the last deleted hash" and "the checkpoint
     * that records it". A dry run reads the same snapshot but writes nothing.
     */
    readonly prune: (
        input: PruneInput
    ) => Effect.Effect<PlatformAuditPruneOutcome, StorageFailure, DatabasePort>
}

/** The columns the retention panel and the chain anchor need from a boundary row. */
const BOUNDARY_COLUMNS = {
    id: platformAuditEvents.id,
    occurredAt: platformAuditEvents.occurredAt,
    prevHash: platformAuditEvents.prevHash,
    hash: platformAuditEvents.hash,
} as const

/** Postgres `hashtext` gives the advisory lock a stable int key without a magic number in code. */
const AUDIT_CHAIN_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('platform_audit_events'))`

/** `%` and `_` are ILIKE wildcards; a search term containing one should match it literally. */
function likePattern(text: string): string {
    return `%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

function listWhere(query: PlatformAuditListQuery) {
    const text =
        query.text === undefined || query.text.trim() === ''
            ? null
            : likePattern(query.text.trim())
    return and(
        query.from === undefined
            ? undefined
            : gte(platformAuditEvents.occurredAt, new Date(query.from)),
        query.to === undefined
            ? undefined
            : lte(platformAuditEvents.occurredAt, new Date(query.to)),
        query.actorUserId === undefined || query.actorUserId === ''
            ? undefined
            : eq(platformAuditEvents.actorUserId, query.actorUserId),
        query.action === undefined || query.action === ''
            ? undefined
            : eq(platformAuditEvents.action, query.action),
        query.resourceType === undefined || query.resourceType === ''
            ? undefined
            : eq(platformAuditEvents.resourceType, query.resourceType),
        query.resourceId === undefined || query.resourceId === ''
            ? undefined
            : eq(platformAuditEvents.resourceId, query.resourceId),
        query.projectId === undefined || query.projectId === ''
            ? undefined
            : eq(platformAuditEvents.projectId, query.projectId),
        query.serviceId === undefined || query.serviceId === ''
            ? undefined
            : eq(platformAuditEvents.serviceId, query.serviceId),
        query.beforeId === undefined
            ? undefined
            : lt(platformAuditEvents.id, query.beforeId),
        text === null
            ? undefined
            : or(
                  ilike(platformAuditEvents.action, text),
                  ilike(platformAuditEvents.actorLabel, text),
                  ilike(platformAuditEvents.summary, text),
                  ilike(platformAuditEvents.resourceId, text)
              )
    )
}

class PlatformAuditRepositoryImpl implements PlatformAuditRepositoryShape {
    append(
        build: (prevHash: string | null) => NewPlatformAuditRow
    ): ReturnType<PlatformAuditRepositoryShape['append']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, () =>
                database.db.transaction(async (tx) => {
                    await tx.execute(AUDIT_CHAIN_LOCK)
                    const head = await tx
                        .select({ hash: platformAuditEvents.hash })
                        .from(platformAuditEvents)
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(1)
                    const row = build(head[0]?.hash ?? null)
                    const inserted = await tx
                        .insert(platformAuditEvents)
                        .values(row)
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        throw new Error(
                            'The platform audit insert returned no row'
                        )
                    }
                    return written
                })
            )
        })
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditRepositoryShape['list']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const rows = await database.db
                    .select()
                    .from(platformAuditEvents)
                    .where(listWhere(query))
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(query.limit + 1)
                const hasMore = rows.length > query.limit
                return {
                    rows: hasMore ? rows.slice(0, query.limit) : rows,
                    hasMore,
                }
            })
        })
    }

    window(
        input: WindowInput
    ): ReturnType<PlatformAuditRepositoryShape['window']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const bounds = and(
                    input.fromId === undefined
                        ? undefined
                        : gte(platformAuditEvents.id, input.fromId),
                    input.toId === undefined
                        ? undefined
                        : lte(platformAuditEvents.id, input.toId)
                )
                const rows =
                    input.fromId === undefined
                        ? (
                              await database.db
                                  .select()
                                  .from(platformAuditEvents)
                                  .where(bounds)
                                  .orderBy(desc(platformAuditEvents.id))
                                  .limit(input.limit)
                          ).reverse()
                        : await database.db
                              .select()
                              .from(platformAuditEvents)
                              .where(bounds)
                              .orderBy(asc(platformAuditEvents.id))
                              .limit(input.limit)

                const first = rows[0]
                if (first === undefined) {
                    return { rows: [], predecessorHash: null }
                }
                const predecessor = await database.db
                    .select({ hash: platformAuditEvents.hash })
                    .from(platformAuditEvents)
                    .where(lt(platformAuditEvents.id, first.id))
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(1)
                return {
                    rows,
                    predecessorHash: predecessor[0]?.hash ?? null,
                }
            })
        })
    }

    exportRows(
        input: ExportInput
    ): ReturnType<PlatformAuditRepositoryShape['exportRows']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const rows = await database.db
                    .select()
                    .from(platformAuditEvents)
                    .where(listWhere({ ...input.query, limit: input.limit }))
                    .orderBy(asc(platformAuditEvents.id))
                    .limit(input.limit + 1)
                return {
                    rows:
                        rows.length > input.limit
                            ? rows.slice(0, input.limit)
                            : rows,
                    truncated: rows.length > input.limit,
                }
            })
        })
    }

    stats(): ReturnType<PlatformAuditRepositoryShape['stats']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [eventCount, oldest, newest, checkpointCount, latest] =
                    await Promise.all([
                        db.select({ value: count() }).from(platformAuditEvents),
                        db
                            .select(BOUNDARY_COLUMNS)
                            .from(platformAuditEvents)
                            .orderBy(asc(platformAuditEvents.id))
                            .limit(1),
                        db
                            .select(BOUNDARY_COLUMNS)
                            .from(platformAuditEvents)
                            .orderBy(desc(platformAuditEvents.id))
                            .limit(1),
                        db
                            .select({ value: count() })
                            .from(platformAuditCheckpoints),
                        db
                            .select()
                            .from(platformAuditCheckpoints)
                            .orderBy(desc(platformAuditCheckpoints.id))
                            .limit(1),
                    ])
                return {
                    eventCount: eventCount[0]?.value ?? 0,
                    oldest: oldest[0] ?? null,
                    newest: newest[0] ?? null,
                    checkpointCount: checkpointCount[0]?.value ?? 0,
                    latestCheckpoint: latest[0] ?? null,
                }
            })
        })
    }

    checkpoints(
        limit: number
    ): ReturnType<PlatformAuditRepositoryShape['checkpoints']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const capped = Math.max(1, Math.trunc(limit))
                const rows = await db
                    .select()
                    .from(platformAuditCheckpoints)
                    .orderBy(desc(platformAuditCheckpoints.id))
                    .limit(capped + 1)
                const hasOlder = rows.length > capped
                return {
                    rows: (hasOlder ? rows.slice(0, capped) : rows).reverse(),
                    hasOlder,
                }
            })
        })
    }

    prune(
        input: PruneInput
    ): ReturnType<PlatformAuditRepositoryShape['prune']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, () =>
                database.db.transaction(async (tx) => {
                    // The same lock `append` takes: an event cannot be appended between reading
                    // the batch's last hash and writing the checkpoint that commits to it.
                    await tx.execute(AUDIT_CHAIN_LOCK)
                    const rowCap = Math.max(1, Math.trunc(input.rowCap))

                    // The deletable set is a PREFIX of the id-ordered chain. If a row is newer
                    // than the cutoff, no later id may be removed before it: that would leave a
                    // retained row pointing at a deleted predecessor.
                    const firstRetained = await tx
                        .select({ id: platformAuditEvents.id })
                        .from(platformAuditEvents)
                        .where(
                            gte(platformAuditEvents.occurredAt, input.cutoff)
                        )
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(1)
                    const prefixBound = firstRetained[0]?.id
                    const deletable = and(
                        lt(platformAuditEvents.occurredAt, input.cutoff),
                        prefixBound === undefined
                            ? undefined
                            : lt(platformAuditEvents.id, prefixBound)
                    )

                    const eligibleRows = await tx
                        .select({ value: count() })
                        .from(platformAuditEvents)
                        .where(deletable)
                    const eligible = eligibleRows[0]?.value ?? 0
                    const truncated = eligible > rowCap

                    const batch = await tx
                        .select({
                            id: platformAuditEvents.id,
                            hash: platformAuditEvents.hash,
                        })
                        .from(platformAuditEvents)
                        .where(deletable)
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(rowCap)

                    const previous = await tx
                        .select({
                            hash: platformAuditCheckpoints.checkpointHash,
                        })
                        .from(platformAuditCheckpoints)
                        .orderBy(desc(platformAuditCheckpoints.id))
                        .limit(1)
                    const previousCheckpointHash = previous[0]?.hash ?? null
                    const last = batch[batch.length - 1]
                    const draft =
                        last === undefined
                            ? null
                            : input.buildCheckpoint({
                                  cutoff: input.cutoff,
                                  lastPrunedId: last.id,
                                  lastPrunedHash: last.hash,
                                  prunedCount: batch.length,
                                  previousCheckpointHash,
                              })

                    if (input.dryRun) {
                        return {
                            eligible,
                            deleted: 0,
                            truncated,
                            checkpoint: null,
                            preview: draft,
                        }
                    }

                    if (draft === null || last === undefined) {
                        // Nothing older than the cutoff: no prefix to delete and no
                        // `lastPrunedId` to commit to, so no checkpoint is written.
                        return {
                            eligible,
                            deleted: 0,
                            truncated,
                            checkpoint: null,
                            preview: null,
                        }
                    }

                    await tx
                        .delete(platformAuditEvents)
                        .where(
                            and(deletable, lte(platformAuditEvents.id, last.id))
                        )
                    const inserted = await tx
                        .insert(platformAuditCheckpoints)
                        .values(draft)
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        throw new Error(
                            'The platform audit checkpoint insert returned no row'
                        )
                    }
                    return {
                        eligible,
                        deleted: batch.length,
                        truncated,
                        checkpoint: written,
                        preview: null,
                    }
                })
            )
        })
    }
}

/**
 * PostgreSQL access for the platform audit trail. The service owns the hashing; this owns the
 * queries, the advisory lock and the row shape so the two concerns can be tested apart.
 */
export class PlatformAuditRepository extends Context.Service<
    PlatformAuditRepository,
    PlatformAuditRepositoryShape
>()('bff/PlatformAuditRepository') {
    static readonly live = PlatformAuditRepositoryImpl
}
