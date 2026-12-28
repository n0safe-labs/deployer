import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    databaseReplicaMembers,
    databaseReplicaSetEvents,
    databaseReplicaSets,
    managedDatabases,
} from '@deployer/schema/global/runtime/managed-database'
import type {
    DatabaseHaEvent,
    DatabaseHaMember,
} from '@deployer/runtime-contracts'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'
import { HA_PRIMARY_SERVICE_METADATA_KEY } from '../managed-database/managed-database.rules'

import { toManagedDatabase } from './managed-database.repository'

import type { HaReplicaSetSnapshot } from '../ha/ha.rules'

type ReplicaSetRow = typeof databaseReplicaSets.$inferSelect
type MemberRow = typeof databaseReplicaMembers.$inferSelect
type EventRow = typeof databaseReplicaSetEvents.$inferSelect

export type HaDatabaseRecord = ManagedDatabase & {
    /** The ONE read that decrypts the column; only the runtime uses it. */
    readonly password: string
}

export type HaReplicaSetRecord = HaReplicaSetSnapshot & {
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type HaMemberRecord = {
    readonly id: string
    readonly replicaSetId: string
    readonly databaseId: string
    readonly role: DatabaseHaMember['role']
    readonly status: DatabaseHaMember['status']
    readonly serviceName: string
    readonly volumeName: string
    readonly endpoint: string
    readonly nodeId: string | null
    readonly lastLsn: string | null
    readonly replayLsn: string | null
    readonly lagBytes: number
    readonly lagSeconds: number
    readonly clonedAt: Date | null
    readonly leaseEpoch: number
    readonly lastSeenAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type HaEventRecord = DatabaseHaEvent

export type HaReplicaSetBundle = {
    readonly set: HaReplicaSetRecord
    readonly members: HaMemberRecord[]
}

export type HaReplicaSetPatch = {
    readonly status?: HaReplicaSetRecord['status']
    readonly topology?: HaReplicaSetRecord['topology']
    readonly endpoint?: string
    readonly standbyCount?: number
    readonly autoFailover?: boolean
    readonly leaseOwnerMemberId?: string | null
    readonly leaseEpoch?: number
    readonly leaseExpiresAt?: Date | null
    readonly primaryMemberId?: string | null
    readonly lastFailoverAt?: Date | null
    readonly lastError?: string | null
}

export type HaMemberPatch = {
    readonly role?: HaMemberRecord['role']
    readonly status?: HaMemberRecord['status']
    readonly serviceName?: string
    readonly volumeName?: string
    readonly endpoint?: string
    readonly nodeId?: string | null
    readonly lastLsn?: string | null
    readonly replayLsn?: string | null
    readonly lagBytes?: number
    readonly lagSeconds?: number
    readonly clonedAt?: Date | null
    readonly leaseEpoch?: number
    readonly lastSeenAt?: Date | null
}

export type HaMemberInput = {
    readonly id?: string
    readonly replicaSetId: string
    readonly databaseId: string
    readonly role: HaMemberRecord['role']
    readonly status: HaMemberRecord['status']
    readonly serviceName: string
    readonly volumeName: string
    readonly endpoint: string
    readonly nodeId?: string | null
    readonly lastLsn?: string | null
    readonly replayLsn?: string | null
    readonly lagBytes?: number
    readonly lagSeconds?: number
    readonly clonedAt?: Date | null
    readonly leaseEpoch?: number
    readonly lastSeenAt?: Date | null
}

export type HaReplicaSetInput = {
    readonly id?: string
    readonly databaseId: string
    readonly status: HaReplicaSetRecord['status']
    readonly topology: HaReplicaSetRecord['topology']
    readonly endpoint: string
    readonly standbyCount?: number
    readonly autoFailover?: boolean
    readonly leaseOwnerMemberId?: string | null
    readonly leaseEpoch?: number
    readonly leaseExpiresAt?: Date | null
    readonly primaryMemberId?: string | null
    readonly lastFailoverAt?: Date | null
    readonly lastError?: string | null
}

export type HaEventInput = {
    readonly id?: string
    readonly replicaSetId: string
    readonly databaseId: string
    readonly kind: HaEventRecord['kind']
    readonly outcome: HaEventRecord['outcome']
    readonly actor?: string | null
    readonly epoch: number
    readonly timeline?: number | null
    readonly fromPrimaryMemberId?: string | null
    readonly toPrimaryMemberId?: string | null
    readonly dataLossBytes?: number | null
    readonly message: string
    readonly createdAt?: Date
}

export type HaStoreShape = HaStoreImpl

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
                })
            )
        )
    )
}

export function toReplicaSet(row: ReplicaSetRow): HaReplicaSetRecord {
    return {
        id: row.id,
        databaseId: row.databaseId,
        status: row.status,
        topology: row.topology,
        endpoint: row.endpoint,
        standbyCount: row.standbyCount,
        autoFailover: row.autoFailover,
        leaseOwnerMemberId: row.leaseOwnerMemberId ?? null,
        leaseEpoch: row.leaseEpoch,
        leaseExpiresAt: row.leaseExpiresAt ?? null,
        primaryMemberId: row.primaryMemberId ?? null,
        lastFailoverAt: row.lastFailoverAt ?? null,
        lastError: row.lastError ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toMember(row: MemberRow): HaMemberRecord {
    return {
        id: row.id,
        replicaSetId: row.replicaSetId,
        databaseId: row.databaseId,
        role: row.role,
        status: row.status,
        serviceName: row.serviceName,
        volumeName: row.volumeName,
        endpoint: row.endpoint,
        nodeId: row.nodeId ?? null,
        lastLsn: row.lastLsn ?? null,
        replayLsn: row.replayLsn ?? null,
        lagBytes: row.lagBytes,
        lagSeconds: row.lagSeconds,
        clonedAt: row.clonedAt ?? null,
        leaseEpoch: row.leaseEpoch,
        lastSeenAt: row.lastSeenAt ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toMemberDto(row: HaMemberRecord): DatabaseHaMember {
    return {
        id: row.id,
        databaseId: row.databaseId,
        role: row.role,
        status: row.status,
        serviceName: row.serviceName,
        volumeName: row.volumeName,
        endpoint: row.endpoint,
        nodeId: row.nodeId,
        lastLsn: row.lastLsn,
        replayLsn: row.replayLsn,
        lagBytes: row.lagBytes,
        lagSeconds: row.lagSeconds,
        // The stored status is the last classification. `healthy` is true only
        // for the status that means "running and within the lag budget".
        healthy: row.status === 'streaming',
        lastSeenAt: row.lastSeenAt,
        leaseEpoch: row.leaseEpoch,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toEvent(row: EventRow): HaEventRecord {
    return {
        id: row.id,
        databaseId: row.databaseId,
        kind: row.kind,
        outcome: row.outcome,
        actor: row.actor ?? null,
        epoch: row.epoch,
        timeline: row.timeline ?? null,
        fromPrimaryMemberId: row.fromPrimaryMemberId ?? null,
        toPrimaryMemberId: row.toPrimaryMemberId ?? null,
        dataLossBytes: row.dataLossBytes ?? null,
        message: row.message,
        createdAt: row.createdAt,
    }
}

export class HaStoreImpl {
    /** The database row WITH the sealed password opened: the runtime only. */
    findDatabase(databaseId: string) {
        return wrap(
            'Failed to read the managed database',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(managedDatabases)
                            .where(eq(managedDatabases.id, databaseId))
                            .limit(1)
                        if (row === undefined) return null
                        return {
                            ...toManagedDatabase(row),
                            password: row.password,
                        } satisfies HaDatabaseRecord
                    })
                )
            })
        )
    }

    findReplicaSet(databaseId: string) {
        return wrap(
            'Failed to read the HA replica set',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [set] = yield* db
                            .select()
                            .from(databaseReplicaSets)
                            .where(eq(databaseReplicaSets.databaseId, databaseId))
                            .limit(1)
                        if (set === undefined) return null
                        const members = yield* db
                            .select()
                            .from(databaseReplicaMembers)
                            .where(eq(databaseReplicaMembers.replicaSetId, set.id))
                            .orderBy(
                                asc(databaseReplicaMembers.role),
                                asc(databaseReplicaMembers.serviceName)
                            )
                        return {
                            set: toReplicaSet(set),
                            members: members.map(toMember),
                        } satisfies HaReplicaSetBundle
                    })
                )
            })
        )
    }

    findReplicaSetById(replicaSetId: string) {
        return wrap(
            'Failed to read the HA replica set',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [set] = yield* db
                            .select()
                            .from(databaseReplicaSets)
                            .where(eq(databaseReplicaSets.id, replicaSetId))
                            .limit(1)
                        return set === undefined ? null : toReplicaSet(set)
                    })
                )
            })
        )
    }

    createReplicaSet(input: HaReplicaSetInput) {
        return wrap(
            'Failed to create the HA replica set',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseReplicaSets)
                            .values({
                                id: input.id ?? randomUUID(),
                                databaseId: input.databaseId,
                                status: input.status,
                                topology: input.topology,
                                endpoint: input.endpoint,
                                standbyCount: input.standbyCount ?? 1,
                                autoFailover: input.autoFailover ?? false,
                                leaseOwnerMemberId:
                                    input.leaseOwnerMemberId ?? null,
                                leaseEpoch: input.leaseEpoch ?? 0,
                                leaseExpiresAt: input.leaseExpiresAt ?? null,
                                primaryMemberId: input.primaryMemberId ?? null,
                                lastFailoverAt: input.lastFailoverAt ?? null,
                                lastError: input.lastError ?? null,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The HA replica set was not created',
                        })
                    )
                }
                return toReplicaSet(row)
            })
        )
    }

    updateReplicaSet(replicaSetId: string, patch: HaReplicaSetPatch) {
        return wrap(
            'Failed to update the HA replica set',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseReplicaSets)
                            .set({
                                updatedAt: new Date(),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.topology === undefined
                                    ? {}
                                    : { topology: patch.topology }),
                                ...(patch.endpoint === undefined
                                    ? {}
                                    : { endpoint: patch.endpoint }),
                                ...(patch.standbyCount === undefined
                                    ? {}
                                    : { standbyCount: patch.standbyCount }),
                                ...(patch.autoFailover === undefined
                                    ? {}
                                    : { autoFailover: patch.autoFailover }),
                                ...(patch.leaseOwnerMemberId === undefined
                                    ? {}
                                    : {
                                          leaseOwnerMemberId:
                                              patch.leaseOwnerMemberId,
                                      }),
                                ...(patch.leaseEpoch === undefined
                                    ? {}
                                    : { leaseEpoch: patch.leaseEpoch }),
                                ...(patch.leaseExpiresAt === undefined
                                    ? {}
                                    : { leaseExpiresAt: patch.leaseExpiresAt }),
                                ...(patch.primaryMemberId === undefined
                                    ? {}
                                    : {
                                          primaryMemberId: patch.primaryMemberId,
                                      }),
                                ...(patch.lastFailoverAt === undefined
                                    ? {}
                                    : {
                                          lastFailoverAt: patch.lastFailoverAt,
                                      }),
                                ...(patch.lastError === undefined
                                    ? {}
                                    : { lastError: patch.lastError }),
                            })
                            .where(eq(databaseReplicaSets.id, replicaSetId))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `HA replica set "${replicaSetId}" was not found`,
                        })
                    )
                }
                return toReplicaSet(row)
            })
        )
    }

    /**
     * Atomically acquire (or renew) the writable-primary lease.
     *
     * The conditional UPDATE is the quorum: only one process can flip an owner.
     * An unexpired lease held by another member is never overwritten; an expired
     * lease or a free one is acquired with the next epoch. Returns `null` when
     * the lease is still held, so the caller can record the refusal.
     */
    acquireLease(replicaSetId: string, ownerMemberId: string, ttlMs: number) {
        return wrap(
            'Failed to acquire the HA lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseReplicaSets)
                            .set({
                                leaseOwnerMemberId: ownerMemberId,
                                leaseEpoch: sql`case
                                    when ${databaseReplicaSets.leaseOwnerMemberId} = ${ownerMemberId}
                                        and ${databaseReplicaSets.leaseExpiresAt} > now()
                                    then ${databaseReplicaSets.leaseEpoch}
                                    else ${databaseReplicaSets.leaseEpoch} + 1
                                end`,
                                leaseExpiresAt: sql`now() + (${Math.max(1, ttlMs)} * interval '1 millisecond')`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(databaseReplicaSets.id, replicaSetId),
                                    or(
                                        isNull(
                                            databaseReplicaSets.leaseOwnerMemberId
                                        ),
                                        eq(
                                            databaseReplicaSets.leaseOwnerMemberId,
                                            ownerMemberId
                                        ),
                                        isNull(databaseReplicaSets.leaseExpiresAt),
                                        lte(
                                            databaseReplicaSets.leaseExpiresAt,
                                            sql`now()`
                                        )
                                    )
                                )
                            )
                            .returning()
                        return updated ?? null
                    })
                )
                return row === null ? null : toReplicaSet(row)
            })
        )
    }

    /**
     * Explicit, operator-confirmed lease transfer for a manual failover.
     *
     * It is a compare-and-swap on the CURRENT holder: the transfer only wins
     * while the old primary still owns the lease. The epoch always increases,
     * so a supervisor holding the previous epoch is fenced out. Automatic
     * failover NEVER calls this path.
     */
    forceAcquireLease(
        replicaSetId: string,
        ownerMemberId: string,
        expectedOwnerMemberId: string | null,
        ttlMs: number
    ) {
        return wrap(
            'Failed to transfer the HA lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseReplicaSets)
                            .set({
                                leaseOwnerMemberId: ownerMemberId,
                                leaseEpoch: sql`${databaseReplicaSets.leaseEpoch} + 1`,
                                leaseExpiresAt: sql`now() + (${Math.max(1, ttlMs)} * interval '1 millisecond')`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(databaseReplicaSets.id, replicaSetId),
                                    expectedOwnerMemberId === null
                                        ? isNull(
                                              databaseReplicaSets.leaseOwnerMemberId
                                          )
                                        : eq(
                                              databaseReplicaSets.leaseOwnerMemberId,
                                              expectedOwnerMemberId
                                          )
                                )
                            )
                            .returning()
                        return updated ?? null
                    })
                )
                return row === null ? null : toReplicaSet(row)
            })
        )
    }

    releaseLease(replicaSetId: string, ownerMemberId: string) {
        return wrap(
            'Failed to release the HA lease',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) => Effect.gen(function* () {
                    yield* db
                        .update(databaseReplicaSets)
                        .set({
                            leaseOwnerMemberId: null,
                            leaseExpiresAt: null,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(databaseReplicaSets.id, replicaSetId),
                                eq(
                                    databaseReplicaSets.leaseOwnerMemberId,
                                    ownerMemberId
                                )
                            )
                        )
                }))
            })
        )
    }

    insertMember(input: HaMemberInput) {
        return wrap(
            'Failed to record the HA replica member',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseReplicaMembers)
                            .values({
                                id: input.id ?? randomUUID(),
                                replicaSetId: input.replicaSetId,
                                databaseId: input.databaseId,
                                role: input.role,
                                status: input.status,
                                serviceName: input.serviceName,
                                volumeName: input.volumeName,
                                endpoint: input.endpoint,
                                nodeId: input.nodeId ?? null,
                                lastLsn: input.lastLsn ?? null,
                                replayLsn: input.replayLsn ?? null,
                                lagBytes: input.lagBytes ?? 0,
                                lagSeconds: input.lagSeconds ?? 0,
                                clonedAt: input.clonedAt ?? null,
                                leaseEpoch: input.leaseEpoch ?? 0,
                                lastSeenAt: input.lastSeenAt ?? null,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The HA replica member was not recorded',
                        })
                    )
                }
                return toMember(row)
            })
        )
    }

    updateMember(memberId: string, patch: HaMemberPatch) {
        return wrap(
            'Failed to update the HA replica member',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseReplicaMembers)
                            .set({
                                updatedAt: new Date(),
                                ...(patch.role === undefined
                                    ? {}
                                    : { role: patch.role }),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.serviceName === undefined
                                    ? {}
                                    : { serviceName: patch.serviceName }),
                                ...(patch.volumeName === undefined
                                    ? {}
                                    : { volumeName: patch.volumeName }),
                                ...(patch.endpoint === undefined
                                    ? {}
                                    : { endpoint: patch.endpoint }),
                                ...(patch.nodeId === undefined
                                    ? {}
                                    : { nodeId: patch.nodeId }),
                                ...(patch.lastLsn === undefined
                                    ? {}
                                    : { lastLsn: patch.lastLsn }),
                                ...(patch.replayLsn === undefined
                                    ? {}
                                    : { replayLsn: patch.replayLsn }),
                                ...(patch.lagBytes === undefined
                                    ? {}
                                    : { lagBytes: patch.lagBytes }),
                                ...(patch.lagSeconds === undefined
                                    ? {}
                                    : { lagSeconds: patch.lagSeconds }),
                                ...(patch.clonedAt === undefined
                                    ? {}
                                    : { clonedAt: patch.clonedAt }),
                                ...(patch.leaseEpoch === undefined
                                    ? {}
                                    : { leaseEpoch: patch.leaseEpoch }),
                                ...(patch.lastSeenAt === undefined
                                    ? {}
                                    : { lastSeenAt: patch.lastSeenAt }),
                            })
                            .where(eq(databaseReplicaMembers.id, memberId))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `HA replica member "${memberId}" was not found`,
                        })
                    )
                }
                return toMember(row)
            })
        )
    }

    listMembers(replicaSetId: string) {
        return wrap(
            'Failed to list HA replica members',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseReplicaMembers)
                            .where(
                                eq(
                                    databaseReplicaMembers.replicaSetId,
                                    replicaSetId
                                )
                            )
                            .orderBy(
                                asc(databaseReplicaMembers.role),
                                asc(databaseReplicaMembers.serviceName)
                            )
                        return rows.map(toMember)
                    })
                )
            })
        )
    }

    recordEvent(input: HaEventInput) {
        return wrap(
            'Failed to record the HA audit event',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseReplicaSetEvents)
                            .values({
                                id: input.id ?? randomUUID(),
                                replicaSetId: input.replicaSetId,
                                databaseId: input.databaseId,
                                kind: input.kind,
                                outcome: input.outcome,
                                actor: input.actor ?? null,
                                epoch: input.epoch,
                                timeline: input.timeline ?? null,
                                fromPrimaryMemberId:
                                    input.fromPrimaryMemberId ?? null,
                                toPrimaryMemberId: input.toPrimaryMemberId ?? null,
                                dataLossBytes: input.dataLossBytes ?? null,
                                message: input.message,
                                createdAt: input.createdAt ?? new Date(),
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The HA audit event was not recorded',
                        })
                    )
                }
                return toEvent(row)
            })
        )
    }

    listEvents(databaseId: string, limit = 20) {
        return wrap(
            'Failed to list HA audit events',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseReplicaSetEvents)
                            .where(
                                eq(databaseReplicaSetEvents.databaseId, databaseId)
                            )
                            .orderBy(desc(databaseReplicaSetEvents.createdAt))
                            .limit(Math.max(1, Math.min(100, limit)))
                        return rows.map(toEvent)
                    })
                )
            })
        )
    }

    /** Replica sets the reconciler should observe; disabled/single-node sets are not. */
    listReconcilable() {
        return wrap(
            'Failed to list reconcilable replica sets',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseReplicaSets)
                            .where(
                                inArray(databaseReplicaSets.status, [
                                    'enabling',
                                    'active',
                                    'degraded',
                                ])
                            )
                            .orderBy(asc(databaseReplicaSets.updatedAt))
                            .limit(50)
                        return rows.map(toReplicaSet)
                    })
                )
            })
        )
    }

    /**
     * Follow the writable member. A promoted standby keeps its immutable Swarm
     * service name, so the database row records which service now holds the data
     * and which volume it is. Every `start`/`stop`/PITR base backup resolves
     * through this pointer.
     */
    updateDatabaseTarget(
        databaseId: string,
        input: {
            readonly volumeName: string
            readonly primaryServiceName: string
        }
    ) {
        return wrap(
            'Failed to record the writable database member',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(managedDatabases)
                            .set({
                                volumeName: input.volumeName,
                                metadata: sql`coalesce(${managedDatabases.metadata}, '{}'::jsonb) || ${JSON.stringify(
                                    {
                                        [HA_PRIMARY_SERVICE_METADATA_KEY]:
                                            input.primaryServiceName,
                                    }
                                )}::jsonb`,
                                updatedAt: new Date(),
                            })
                            .where(eq(managedDatabases.id, databaseId))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Managed database "${databaseId}" was not found`,
                        })
                    )
                }
                return toManagedDatabase(row)
            })
        )
    }
}

export class HaStore extends Context.Service<HaStore, HaStoreShape>()(
    'runtime/HaStore'
) {
    static readonly live: HaStoreShape = new HaStoreImpl()
}
