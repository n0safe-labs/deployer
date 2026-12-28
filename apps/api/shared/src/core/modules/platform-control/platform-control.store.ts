import { and, desc, eq, isNull, like, lt, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { DB_SERVICES } from '@deployer/env'
import { AUDIT_LEGAL_HOLD_LOCK_KEY } from '@deployer/identity-contracts'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import {
    appConfig,
    platformPlans,
} from '@deployer/schema/global/platform/app-config'
import { appInstances } from '@deployer/schema/global/platform/app-instance'
import { controlPlaneLeases } from '@deployer/schema/global/platform/control-plane-lease'
import { schemaVersion } from '@deployer/schema/global/platform/schema-version'
import { seedVersion } from '@deployer/schema/global/platform/seed-version'
import {
    coreEventLogs,
    coreEventStreams,
} from '@deployer/schema/global/platform/events'
import {
    auditLegalHolds,
    retentionEnforcementRuns,
    retentionPolicies,
    type AuditLegalHoldRow,
    type LegalHoldScope,
    type RetentionEnforcementRunInsert,
    type RetentionEnforcementRunRow,
    type RetentionPolicyRow,
    type RetentionScope,
} from '@deployer/schema/global/platform/retention'

import { listBuilder } from '../../utils/drizzle-filter/drizzle-filter.utils'
import {
    databaseTransaction,
    storage,
    StorageFailure,
    type DatabaseShape,
} from '../database/storage'
import { signSystemActorClaim } from '../auth/system-actor/system-actor'

import type { ContractRouterClient } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'
import type { CoreEventStreamListInput } from '@deployer/fleet-contracts'
import type { ServiceClientRegistry } from '../../../server/service-client/service-client'
import type { PlatformSecretShape } from '../auth/orpc/secrets'

export type PlatformPlanRow = typeof platformPlans.$inferSelect
export type { RetentionPolicyRow, RetentionScope, LegalHoldScope }

export type PlatformConfigValue = {
    readonly value: string
    readonly updatedAt: Date
    readonly updatedBy: string | null
}

export type PlatformConfigUpsertInput = {
    readonly key: string
    readonly value: string
    readonly description?: string | null
    readonly updatedBy?: string | null
}

export type PlatformConfigByPrefix = 'authz.mode.'

export type CoreEventLogInput = {
    readonly namespace: string
    readonly eventName: string
    readonly eventKey: string
    readonly sequence: number
    readonly input: Record<string, unknown>
    readonly output: Record<string, unknown>
    readonly emittedAt: Date
}

export type CoreEventLogRecord = CoreEventLogInput

export type CoreEventStreamRow = typeof coreEventStreams.$inferSelect

export type CoreEventStreamPage = {
    readonly data: CoreEventStreamRow[]
    readonly meta: {
        readonly total: number
        readonly limit: number
        readonly offset: number
        readonly hasMore: boolean
    }
}

export type AppInstanceRow = Pick<
    typeof appInstances.$inferSelect,
    | 'id'
    | 'label'
    | 'kind'
    | 'status'
    | 'createdByUserId'
    | 'lastSeenAt'
    | 'createdAt'
    | 'updatedAt'
>

export type AppInstanceCreateInput = {
    readonly label: string
    readonly kind: 'managed' | 'external'
    readonly tokenHash: string
    readonly status?: 'active' | 'stale' | 'revoked'
    readonly createdByUserId?: string | null
}

export type AppInstanceHeartbeatInput = {
    readonly tokenHash: string
    readonly now?: Date
}

export type LegalHoldInput = {
    readonly scope: LegalHoldScope
    readonly actorUserId?: string | null
    readonly resourceType?: string | null
    readonly resourceId?: string | null
    readonly projectId?: string | null
    readonly windowFrom?: Date | string | null
    readonly windowTo?: Date | string | null
    readonly reason: string
    readonly createdBy: string
}

export type LegalHoldRow = AuditLegalHoldRow

export type LegalHoldReleaseInput = {
    readonly id: string
    readonly scope: LegalHoldScope
    readonly releasedBy: string
    readonly releasedAt: Date | string
}

export type RetentionRunInput = Omit<RetentionEnforcementRunInsert, 'id'>
export type RetentionRunRow = RetentionEnforcementRunRow

export type SchemaVersionRow = {
    readonly nodeId: string
    readonly schemaVersion: string
    readonly appliedMigrations: string[]
    readonly appVersion: string
    readonly lastVerification: Date
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type SeedVersionRow = {
    readonly version: string
    readonly appliedAt: Date
}

export type LeaseAcquiredInput = {
    readonly lease: string
    readonly holderId: string
    readonly epoch: number
    readonly acquiredAt: Date
    readonly expiresAt: Date
}

export type LeaseRenewedInput = {
    readonly lease: string
    readonly holderId: string
    readonly epoch: number
    readonly renewedAt: Date
    readonly expiresAt: Date
}

export type LeaseReleasedInput = {
    readonly lease: string
    readonly holderId: string
    readonly epoch: number
    readonly releasedAt: Date
}

export type PlatformControlStoreShape = {
    readonly remote: boolean
    readonly getConfig: (
        key: string
    ) => Effect.Effect<PlatformConfigValue | null, StorageFailure>
    readonly upsertConfig: (
        input: PlatformConfigUpsertInput
    ) => Effect.Effect<{ updatedAt: Date }, StorageFailure>
    readonly deleteConfig: (
        key: string
    ) => Effect.Effect<{ value: string | null }, StorageFailure>
    readonly listConfigByPrefix: (
        prefix: PlatformConfigByPrefix
    ) => Effect.Effect<{ entries: { key: string; value: string }[] }, StorageFailure>
    readonly getPlatformPlan: (
        planId: string
    ) => Effect.Effect<PlatformPlanRow | null, StorageFailure>
    readonly getRetentionPolicy: (
        scope: RetentionScope
    ) => Effect.Effect<RetentionPolicyRow | null, StorageFailure>
    readonly recordLeaseAcquired: (
        input: LeaseAcquiredInput
    ) => Effect.Effect<void, StorageFailure>
    readonly recordLeaseRenewed: (
        input: LeaseRenewedInput
    ) => Effect.Effect<void, StorageFailure>
    readonly recordLeaseReleased: (
        input: LeaseReleasedInput
    ) => Effect.Effect<void, StorageFailure>
    readonly appendCoreEventLogs: (
        logs: CoreEventLogInput[]
    ) => Effect.Effect<{ appended: number }, StorageFailure>
    readonly findRecentCoreEventLogsByEventKey: (input: {
        namespace: string
        eventName: string
        eventKey: string
        limit: number
    }) => Effect.Effect<CoreEventLogRecord[], StorageFailure>
    readonly findRecentCoreEventLogsByEventName: (input: {
        namespace: string
        eventName: string
        limit: number
    }) => Effect.Effect<CoreEventLogRecord[], StorageFailure>
    readonly listCoreEventStreams: (
        input: unknown
    ) => Effect.Effect<CoreEventStreamPage, StorageFailure>
    readonly findCoreEventStreamById: (
        id: string
    ) => Effect.Effect<CoreEventStreamRow | null, StorageFailure>
    readonly createAppInstance: (
        input: AppInstanceCreateInput
    ) => Effect.Effect<AppInstanceRow, StorageFailure>
    readonly findAppInstanceByTokenHash: (
        tokenHash: string
    ) => Effect.Effect<AppInstanceRow | null, StorageFailure>
    readonly heartbeatAppInstance: (
        input: AppInstanceHeartbeatInput
    ) => Effect.Effect<Date | null, StorageFailure>
    readonly listAppInstances: () => Effect.Effect<
        AppInstanceRow[],
        StorageFailure
    >
    readonly revokeAppInstance: (
        instanceId: string
    ) => Effect.Effect<boolean, StorageFailure>
    readonly sweepStaleAppInstances: (
        now?: Date
    ) => Effect.Effect<void, StorageFailure>
    readonly findManagedAppInstance: () => Effect.Effect<
        AppInstanceRow | null,
        StorageFailure
    >
    readonly listActiveLegalHolds: (
        scope: LegalHoldScope
    ) => Effect.Effect<LegalHoldRow[], StorageFailure>
    readonly createLegalHold: (
        input: LegalHoldInput
    ) => Effect.Effect<LegalHoldRow, StorageFailure>
    readonly releaseLegalHold: (
        input: LegalHoldReleaseInput
    ) => Effect.Effect<LegalHoldRow | null, StorageFailure>
    readonly recordRetentionRun: (
        input: RetentionRunInput
    ) => Effect.Effect<RetentionRunRow, StorageFailure>
    readonly listSchemaVersions: () => Effect.Effect<
        { versions: SchemaVersionRow[] },
        StorageFailure
    >
    readonly listSeedVersions: () => Effect.Effect<
        { versions: SeedVersionRow[] },
        StorageFailure
    >
}

export type PlatformControlRemote = Omit<PlatformControlStoreShape, 'remote'>

export type PlatformControlStoreOptions = {
    readonly database: DatabaseShape
    readonly remote?: PlatformControlRemote
}

/** Instances without a heartbeat for this long become stale. */
export const APP_INSTANCE_STALE_AFTER_MS = 30 * 60 * 1000
/** Stale instances older than this are auto-revoked by the sweeper. */
export const APP_INSTANCE_AUTO_REVOKE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const LEGAL_HOLD_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext(${AUDIT_LEGAL_HOLD_LOCK_KEY}))`

const appInstanceColumns = {
    id: appInstances.id,
    label: appInstances.label,
    kind: appInstances.kind,
    status: appInstances.status,
    createdByUserId: appInstances.createdByUserId,
    lastSeenAt: appInstances.lastSeenAt,
    createdAt: appInstances.createdAt,
    updatedAt: appInstances.updatedAt,
} as const

const toLocalAppInstanceRow = (row: {
    readonly id: string
    readonly label: string
    readonly kind: 'managed' | 'external'
    readonly status: 'active' | 'stale' | 'revoked'
    readonly createdByUserId: string | null
    readonly lastSeenAt: Date
    readonly createdAt: Date
    readonly updatedAt: Date
}): AppInstanceRow => ({
    id: row.id,
    label: row.label,
    kind: row.kind,
    status: row.status,
    createdByUserId: row.createdByUserId,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toDate = (value: Date | string): Date =>
    value instanceof Date ? value : new Date(value)

const toOptionalDate = (
    value: Date | string | null | undefined
): Date | null => (value === undefined || value === null ? null : toDate(value))

const toCoreEventLogRecord = (row: {
    readonly namespace: string
    readonly eventName: string
    readonly eventKey: string
    readonly sequence: number
    readonly input: Record<string, unknown>
    readonly output: Record<string, unknown>
    readonly emittedAt: Date | string
}): CoreEventLogRecord => ({
    namespace: row.namespace,
    eventName: row.eventName,
    eventKey: row.eventKey,
    sequence: row.sequence,
    input: row.input,
    output: row.output,
    emittedAt: toDate(row.emittedAt),
})

export class PlatformControlStore extends Context.Service<
    PlatformControlStore,
    PlatformControlStoreShape
>()('shared/PlatformControlStore') {
    static readonly live = class PlatformControlStoreImpl implements PlatformControlStoreShape {
        readonly remote: boolean

        constructor(private readonly options: PlatformControlStoreOptions) {
            this.remote = options.remote !== undefined
        }

        getConfig(
            key: string
        ): ReturnType<PlatformControlStoreShape['getConfig']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.getConfig(key)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(appConfig)
                    .where(eq(appConfig.key, key))
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                return {
                    value: row.value,
                    updatedAt: row.updatedAt,
                    updatedBy: row.updatedBy ?? null,
                }
            }))
        }

        upsertConfig(
            input: PlatformConfigUpsertInput
        ): ReturnType<PlatformControlStoreShape['upsertConfig']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.upsertConfig(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const updatedAt = new Date()
                yield* db
                    .insert(appConfig)
                    .values({
                        key: input.key,
                        value: input.value,
                        description: input.description ?? null,
                        updatedBy: input.updatedBy ?? null,
                    })
                    .onConflictDoUpdate({
                        target: appConfig.key,
                        set: {
                            value: input.value,
                            description: input.description ?? null,
                            updatedBy: input.updatedBy ?? null,
                            updatedAt,
                        },
                    })
                return { updatedAt }
            }))
        }

        deleteConfig(
            key: string
        ): ReturnType<PlatformControlStoreShape['deleteConfig']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.deleteConfig(key)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .delete(appConfig)
                    .where(eq(appConfig.key, key))
                    .returning({ value: appConfig.value })
                return { value: rows[0]?.value ?? null }
            }))
        }

        listConfigByPrefix(
            prefix: PlatformConfigByPrefix
        ): ReturnType<PlatformControlStoreShape['listConfigByPrefix']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.listConfigByPrefix(prefix)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select({ key: appConfig.key, value: appConfig.value })
                    .from(appConfig)
                    .where(like(appConfig.key, `${prefix}%`))
                return { entries: rows.map((row) => ({ key: row.key, value: row.value })) }
            }))
        }

        getPlatformPlan(
            planId: string
        ): ReturnType<PlatformControlStoreShape['getPlatformPlan']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.getPlatformPlan(planId)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(platformPlans)
                    .where(eq(platformPlans.id, planId))
                    .limit(1)
                return rows[0] ?? null
            }))
        }

        getRetentionPolicy(
            scope: RetentionScope
        ): ReturnType<PlatformControlStoreShape['getRetentionPolicy']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.getRetentionPolicy(scope)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(retentionPolicies)
                    .where(eq(retentionPolicies.scope, scope))
                    .limit(1)
                return rows[0] ?? null
            }))
        }

        recordLeaseAcquired(
            input: LeaseAcquiredInput
        ): ReturnType<PlatformControlStoreShape['recordLeaseAcquired']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.recordLeaseAcquired(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                yield* db
                    .insert(controlPlaneLeases)
                    .values({
                        lease: input.lease,
                        holderId: input.holderId,
                        epoch: input.epoch,
                        acquiredAt: input.acquiredAt,
                        renewedAt: input.acquiredAt,
                        expiresAt: input.expiresAt,
                        releasedAt: null,
                    })
                    .onConflictDoUpdate({
                        target: controlPlaneLeases.lease,
                        set: {
                            holderId: input.holderId,
                            epoch: input.epoch,
                            acquiredAt: input.acquiredAt,
                            renewedAt: input.acquiredAt,
                            expiresAt: input.expiresAt,
                            releasedAt: null,
                        },
                    })
            })).pipe(Effect.asVoid)
        }

        recordLeaseRenewed(
            input: LeaseRenewedInput
        ): ReturnType<PlatformControlStoreShape['recordLeaseRenewed']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.recordLeaseRenewed(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                yield* db
                    .update(controlPlaneLeases)
                    .set({
                        renewedAt: input.renewedAt,
                        expiresAt: input.expiresAt,
                    })
                    .where(
                        and(
                            eq(controlPlaneLeases.lease, input.lease),
                            eq(controlPlaneLeases.holderId, input.holderId)
                        )
                    )
            })).pipe(Effect.asVoid)
        }

        recordLeaseReleased(
            input: LeaseReleasedInput
        ): ReturnType<PlatformControlStoreShape['recordLeaseReleased']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.recordLeaseReleased(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                yield* db
                    .update(controlPlaneLeases)
                    .set({ releasedAt: input.releasedAt })
                    .where(
                        and(
                            eq(controlPlaneLeases.lease, input.lease),
                            eq(controlPlaneLeases.holderId, input.holderId)
                        )
                    )
            })).pipe(Effect.asVoid)
        }

        appendCoreEventLogs(
            logs: CoreEventLogInput[]
        ): ReturnType<PlatformControlStoreShape['appendCoreEventLogs']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.appendCoreEventLogs(logs)
            }
            if (logs.length === 0) return Effect.succeed({ appended: 0 })
            return storage(this.options.database, (db) => Effect.gen(function* () {
                yield* db.insert(coreEventLogs).values(
                    logs.map((log) => ({
                        namespace: log.namespace,
                        eventName: log.eventName,
                        eventKey: log.eventKey,
                        sequence: log.sequence,
                        input: log.input,
                        output: log.output,
                        emittedAt: log.emittedAt,
                        createdAt: new Date(),
                    }))
                )
                return { appended: logs.length }
            }))
        }

        findRecentCoreEventLogsByEventKey(input: {
            namespace: string
            eventName: string
            eventKey: string
            limit: number
        }): ReturnType<
            PlatformControlStoreShape['findRecentCoreEventLogsByEventKey']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.findRecentCoreEventLogsByEventKey(
                    input
                )
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(coreEventLogs)
                    .where(
                        and(
                            eq(coreEventLogs.namespace, input.namespace),
                            eq(coreEventLogs.eventName, input.eventName),
                            eq(coreEventLogs.eventKey, input.eventKey)
                        )
                    )
                    .orderBy(
                        desc(coreEventLogs.emittedAt),
                        desc(coreEventLogs.sequence)
                    )
                    .limit(input.limit)
                return rows.map(toCoreEventLogRecord).reverse()
            }))
        }

        findRecentCoreEventLogsByEventName(input: {
            namespace: string
            eventName: string
            limit: number
        }): ReturnType<
            PlatformControlStoreShape['findRecentCoreEventLogsByEventName']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.findRecentCoreEventLogsByEventName(
                    input
                )
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(coreEventLogs)
                    .where(
                        and(
                            eq(coreEventLogs.namespace, input.namespace),
                            eq(coreEventLogs.eventName, input.eventName)
                        )
                    )
                    .orderBy(
                        desc(coreEventLogs.emittedAt),
                        desc(coreEventLogs.sequence)
                    )
                    .limit(input.limit)
                return rows.map(toCoreEventLogRecord).reverse()
            }))
        }

        listCoreEventStreams(
            input: unknown
        ): ReturnType<PlatformControlStoreShape['listCoreEventStreams']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.listCoreEventStreams(input)
            }
            return storage(this.options.database, (db) => {
                const query = input as CoreEventStreamListInput | null | undefined
                const sort = query?.sortBy ?? 'createdAt'
                const direction = query?.sortDirection ?? 'desc'

                return listBuilder(query?.filter)
                    .filter({
                        name: coreEventStreams.name,
                        namespace: coreEventStreams.namespace,
                        isActive: coreEventStreams.isActive,
                        scope: coreEventStreams.scope,
                        scopeId: coreEventStreams.scopeId,
                        createdBy: coreEventStreams.createdBy,
                    })
                    .order(
                        sort,
                        direction,
                        {
                            createdAt: coreEventStreams.createdAt,
                            updatedAt: coreEventStreams.updatedAt,
                            name: coreEventStreams.name,
                            namespace: coreEventStreams.namespace,
                        },
                        coreEventStreams.createdAt
                    )
                    .pagination({
                        limit: query?.limit ?? 20,
                        offset: query?.offset ?? 0,
                    })
                    .execute(db, coreEventStreams)
            })
        }

        findCoreEventStreamById(
            id: string
        ): ReturnType<PlatformControlStoreShape['findCoreEventStreamById']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.findCoreEventStreamById(id)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(coreEventStreams)
                    .where(eq(coreEventStreams.id, id))
                    .limit(1)
                return rows[0] ?? null
            }))
        }

        createAppInstance(
            input: AppInstanceCreateInput
        ): ReturnType<PlatformControlStoreShape['createAppInstance']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.createAppInstance(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .insert(appInstances)
                    .values({
                        label: input.label,
                        kind: input.kind,
                        tokenHash: input.tokenHash,
                        status: input.status ?? 'active',
                        createdByUserId: input.createdByUserId ?? null,
                    })
                    .returning(appInstanceColumns)
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(new Error('app instance insert returned no row'))
                }
                return toLocalAppInstanceRow(row)
            }))
        }

        findAppInstanceByTokenHash(
            tokenHash: string
        ): ReturnType<
            PlatformControlStoreShape['findAppInstanceByTokenHash']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.findAppInstanceByTokenHash(tokenHash)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select(appInstanceColumns)
                    .from(appInstances)
                    .where(eq(appInstances.tokenHash, tokenHash))
                    .limit(1)
                const row = rows[0]
                return row === undefined ? null : toLocalAppInstanceRow(row)
            }))
        }

        heartbeatAppInstance(
            input: AppInstanceHeartbeatInput
        ): ReturnType<PlatformControlStoreShape['heartbeatAppInstance']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.heartbeatAppInstance(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const now = input.now ?? new Date()
                const touch = (status: 'active' | 'stale') =>
                    db
                        .update(appInstances)
                        .set({
                            lastSeenAt: now,
                            status: 'active',
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(appInstances.tokenHash, input.tokenHash),
                                eq(appInstances.status, status)
                            )
                        )
                        .returning({ lastSeenAt: appInstances.lastSeenAt })
                const updated = (yield* touch('active'))[0]
                if (updated !== undefined) return updated.lastSeenAt
                return (yield* touch('stale'))[0]?.lastSeenAt ?? null
            }))
        }

        listAppInstances(): ReturnType<
            PlatformControlStoreShape['listAppInstances']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.listAppInstances()
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select(appInstanceColumns)
                    .from(appInstances)
                return rows.map(toLocalAppInstanceRow)
            }))
        }

        revokeAppInstance(
            instanceId: string
        ): ReturnType<PlatformControlStoreShape['revokeAppInstance']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.revokeAppInstance(instanceId)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .update(appInstances)
                    .set({ status: 'revoked', updatedAt: new Date() })
                    .where(and(eq(appInstances.id, instanceId)))
                    .returning({
                        id: appInstances.id,
                        status: appInstances.status,
                    })
                const row = rows[0]
                return row?.status === 'revoked'
            }))
        }

        sweepStaleAppInstances(
            now?: Date
        ): ReturnType<PlatformControlStoreShape['sweepStaleAppInstances']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.sweepStaleAppInstances(now)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const current = now ?? new Date()
                yield* db
                    .update(appInstances)
                    .set({ status: 'stale', updatedAt: current })
                    .where(
                        and(
                            eq(appInstances.status, 'active'),
                            lt(
                                appInstances.lastSeenAt,
                                new Date(
                                    current.getTime() -
                                        APP_INSTANCE_STALE_AFTER_MS
                                )
                            )
                        )
                    )
                yield* db
                    .update(appInstances)
                    .set({ status: 'revoked', updatedAt: current })
                    .where(
                        and(
                            eq(appInstances.status, 'stale'),
                            lt(
                                appInstances.updatedAt,
                                new Date(
                                    current.getTime() -
                                        APP_INSTANCE_AUTO_REVOKE_AFTER_MS
                                )
                            )
                        )
                    )
            })).pipe(Effect.asVoid)
        }

        findManagedAppInstance(): ReturnType<
            PlatformControlStoreShape['findManagedAppInstance']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.findManagedAppInstance()
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .select(appInstanceColumns)
                    .from(appInstances)
                    .where(
                        and(
                            eq(appInstances.kind, 'managed'),
                            eq(appInstances.status, 'active')
                        )
                    )
                    .limit(1)
                const row = rows[0]
                return row === undefined ? null : toLocalAppInstanceRow(row)
            }))
        }

        listActiveLegalHolds(
            scope: LegalHoldScope
        ): ReturnType<PlatformControlStoreShape['listActiveLegalHolds']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.listActiveLegalHolds(scope)
            }
            return storage(this.options.database, (db) =>
                db
                    .select()
                    .from(auditLegalHolds)
                    .where(
                        and(
                            eq(auditLegalHolds.scope, scope),
                            isNull(auditLegalHolds.releasedAt)
                        )
                    )
                    .orderBy(desc(auditLegalHolds.createdAt))
            )
        }

        createLegalHold(
            input: LegalHoldInput
        ): ReturnType<PlatformControlStoreShape['createLegalHold']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.createLegalHold(input)
            }
            return databaseTransaction(this.options.database, (tx) =>
                Effect.gen(function* () {
                    yield* tx.execute(LEGAL_HOLD_LOCK)
                    const rows = yield* tx
                        .insert(auditLegalHolds)
                        .values({
                            scope: input.scope,
                            actorUserId: input.actorUserId ?? null,
                            resourceType: input.resourceType ?? null,
                            resourceId: input.resourceId ?? null,
                            projectId: input.projectId ?? null,
                            windowFrom: toOptionalDate(input.windowFrom),
                            windowTo: toOptionalDate(input.windowTo),
                            reason: input.reason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The legal hold insert returned no row'
                                ),
                            })
                        )
                    }
                    return written
                })
            )
        }

        releaseLegalHold(
            input: LegalHoldReleaseInput
        ): ReturnType<PlatformControlStoreShape['releaseLegalHold']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.releaseLegalHold(input)
            }
            return databaseTransaction(this.options.database, (tx) =>
                Effect.gen(function* () {
                    yield* tx.execute(LEGAL_HOLD_LOCK)
                    const rows = yield* tx
                        .update(auditLegalHolds)
                        .set({
                            releasedBy: input.releasedBy,
                            releasedAt: toDate(input.releasedAt),
                        })
                        .where(
                            and(
                                eq(auditLegalHolds.id, input.id),
                                eq(auditLegalHolds.scope, input.scope),
                                isNull(auditLegalHolds.releasedAt)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            )
        }

        listSchemaVersions(): ReturnType<
            PlatformControlStoreShape['listSchemaVersions']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.listSchemaVersions()
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db.select().from(schemaVersion)
                return { versions: rows }
            }))
        }

        listSeedVersions(): ReturnType<
            PlatformControlStoreShape['listSeedVersions']
        > {
            if (this.options.remote !== undefined) {
                return this.options.remote.listSeedVersions()
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db.select().from(seedVersion)
                return { versions: rows }
            }))
        }

        recordRetentionRun(
            input: RetentionRunInput
        ): ReturnType<PlatformControlStoreShape['recordRetentionRun']> {
            if (this.options.remote !== undefined) {
                return this.options.remote.recordRetentionRun(input)
            }
            return storage(this.options.database, (db) => Effect.gen(function* () {
                const rows = yield* db
                    .insert(retentionEnforcementRuns)
                    .values({
                        scope: input.scope,
                        trigger: input.trigger,
                        status: input.status,
                        cutoff: input.cutoff ?? null,
                        eligible: input.eligible ?? null,
                        deleted: input.deleted ?? null,
                        blockedByHold: input.blockedByHold ?? null,
                        checkpointId: input.checkpointId ?? null,
                        error: input.error ?? null,
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt ?? null,
                    })
                    .returning()
                const written = rows[0]
                if (written === undefined) {
                    return yield* Effect.fail(new Error('The retention enforcement run insert returned no row'))
                }
                return written
            }))
        }
    }
}

export type PlatformControlRemoteDeps = {
    readonly clients: Pick<ServiceClientRegistry, 'systemActorEffectFor'>
    readonly secrets: Pick<PlatformSecretShape, 'get'>
    readonly source?: string
    readonly now?: () => Date
}

type PlatformControlClient = EffectClient<
    ContractRouterClient<typeof orchestratorPlatformInternalContract>
>

/** The `svc-<service>` audit label for a platform-control call. */
export function platformControlSource(
    env: Readonly<Record<string, string | undefined>> = process.env
): string {
    const raw = env.DB_SERVICE?.trim()
    if (raw === undefined || raw === '') return 'svc-unknown'
    const service = raw.startsWith('svc-') ? raw.slice(4) : raw
    return service === '' ? 'svc-unknown' : `svc-${service}`
}

/** Whether this process is one of the split database services (its own DB lacks platform tables). */
export function isSplitPlatformControlProcess(
    env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
    const raw = env.DB_SERVICE?.trim()
    if (raw === undefined || raw === '') return false
    const service = raw.startsWith('svc-') ? raw.slice(4) : raw
    return (DB_SERVICES as readonly string[]).includes(service)
}

const toLegalHoldRow = (row: {
    id: string
    scope: LegalHoldScope
    actorUserId: string | null
    resourceType: string | null
    resourceId: string | null
    projectId: string | null
    windowFrom: Date | string | null
    windowTo: Date | string | null
    reason: string
    createdBy: string
    releasedBy: string | null
    releasedAt: Date | string | null
    createdAt: Date | string
}): LegalHoldRow => ({
    id: row.id,
    scope: row.scope,
    actorUserId: row.actorUserId,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    projectId: row.projectId,
    windowFrom: row.windowFrom === null ? null : toDate(row.windowFrom),
    windowTo: row.windowTo === null ? null : toDate(row.windowTo),
    reason: row.reason,
    createdBy: row.createdBy,
    releasedBy: row.releasedBy,
    releasedAt: row.releasedAt === null ? null : toDate(row.releasedAt),
    createdAt: toDate(row.createdAt),
})

const toAppInstanceRow = (row: {
    id: string
    label: string
    kind: 'managed' | 'external'
    status: 'active' | 'stale' | 'revoked'
    createdByUserId: string | null
    lastSeenAt: Date | string
    createdAt: Date | string
    updatedAt: Date | string
}): AppInstanceRow => ({
    id: row.id,
    label: row.label,
    kind: row.kind,
    status: row.status,
    createdByUserId: row.createdByUserId,
    lastSeenAt: toDate(row.lastSeenAt),
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
})

const toCoreEventStreamRow = (row: {
    id: string
    name: string
    namespace: string
    description: string | null
    isActive: boolean
    scope: 'global' | 'tenant' | 'project' | 'service' | 'deployment'
    scopeId: string | null
    filters: Record<string, unknown> | null
    replayDefault: boolean
    replayLimitDefault: number
    createdBy: string | null
    createdAt: Date | string
    updatedAt: Date | string
}): CoreEventStreamRow =>
    ({
        ...row,
        description: row.description ?? null,
        scopeId: row.scopeId ?? null,
        filters: row.filters ?? null,
        createdBy: row.createdBy ?? null,
        createdAt: toDate(row.createdAt),
        updatedAt: toDate(row.updatedAt),
    }) as CoreEventStreamRow

/**
 * Build the remote platform-control seam used by a split process: every call signs a fresh system-actor claim
 * (`aud: orchestrator`) and unwraps the orchestrator internal contract.
 */
export function createPlatformControlRemote(
    deps: PlatformControlRemoteDeps
): PlatformControlRemote {
    const resolveSource = (): string =>
        deps.source ?? platformControlSource(process.env)

    const client = (): Effect.Effect<PlatformControlClient, Error> =>
        Effect.gen(function* () {
            const secret = yield* deps.secrets.get()
            if (secret === null || secret === '') {
                return yield* Effect.fail(
                    new Error(
                        'the platform secret is not configured, so the orchestrator cannot be asked for platform state'
                    )
                )
            }
            const token = signSystemActorClaim(
                { source: resolveSource(), aud: 'orchestrator' },
                secret,
                deps.now?.()
            )
            return deps.clients.systemActorEffectFor(
                'orchestrator',
                orchestratorPlatformInternalContract,
                token
            )
        })

    const call = <A>(
        run: (c: PlatformControlClient) => Effect.Effect<A, unknown>
    ): Effect.Effect<A, StorageFailure> =>
        Effect.gen(function* () {
            const c = yield* client()
            return yield* run(c)
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(new StorageFailure({ cause }))
            ),
            Effect.catchDefect((cause) =>
                Effect.fail(new StorageFailure({ cause }))
            )
        )

    return {
        getConfig: (key) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.getConfig({ key })
                    if (row === null) return null
                    return {
                        value: row.value,
                        updatedAt: toDate(row.updatedAt),
                        updatedBy: row.updatedBy ?? null,
                    }
                })
            ),
        upsertConfig: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const description = input.description
                    const updatedBy = input.updatedBy
                    const row = yield* c.upsertConfig({
                        key: input.key,
                        value: input.value,
                        ...(description === undefined ? {} : { description }),
                        ...(updatedBy === undefined ? {} : { updatedBy }),
                    })
                    return { updatedAt: toDate(row.updatedAt) }
                })
            ),
        deleteConfig: (key) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.deleteConfig({ key })
                    return { value: row.value ?? null }
                })
            ),
        listConfigByPrefix: (prefix) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.listConfigByPrefix({ prefix })
                    return {
                        entries: row.entries.map((entry) => ({
                            key: entry.key,
                            value: entry.value,
                        })),
                    }
                })
            ),
        getPlatformPlan: (planId) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.getPlatformPlan({ planId })
                    if (row === null) return null
                    return {
                        ...row,
                        description: row.description ?? null,
                        createdAt: toDate(row.createdAt),
                        updatedAt: toDate(row.updatedAt),
                    }
                })
            ),
        getRetentionPolicy: (scope) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.getRetentionPolicy({ scope })
                    if (row === null) return null
                    return {
                        ...row,
                        maxRows: row.maxRows ?? null,
                        updatedBy: row.updatedBy ?? null,
                        createdAt: toDate(row.createdAt),
                        updatedAt: toDate(row.updatedAt),
                    }
                })
            ),
        recordLeaseAcquired: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    yield* c.recordLeaseAcquired({
                        lease: input.lease,
                        holderId: input.holderId,
                        epoch: input.epoch,
                        acquiredAt: input.acquiredAt,
                        expiresAt: input.expiresAt,
                    })
                })
            ).pipe(Effect.asVoid),
        recordLeaseRenewed: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    yield* c.recordLeaseRenewed({
                        lease: input.lease,
                        holderId: input.holderId,
                        epoch: input.epoch,
                        renewedAt: input.renewedAt,
                        expiresAt: input.expiresAt,
                    })
                })
            ).pipe(Effect.asVoid),
        recordLeaseReleased: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    yield* c.recordLeaseReleased({
                        lease: input.lease,
                        holderId: input.holderId,
                        epoch: input.epoch,
                        releasedAt: input.releasedAt,
                    })
                })
            ).pipe(Effect.asVoid),
        appendCoreEventLogs: (logs) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.appendEventLogs({
                        logs: logs.map((log) => ({
                            namespace: log.namespace,
                            eventName: log.eventName,
                            eventKey: log.eventKey,
                            sequence: log.sequence,
                            input: log.input,
                            output: log.output,
                            emittedAt: toDate(log.emittedAt),
                        })),
                    })
                    return { appended: row.appended }
                })
            ),
        findRecentCoreEventLogsByEventKey: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const { rows } = yield* c.findRecentEventLogsByEventKey(
                        input
                    )
                    return rows.map(toCoreEventLogRecord)
                })
            ),
        findRecentCoreEventLogsByEventName: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const { rows } = yield* c.findRecentEventLogsByEventName(
                        input
                    )
                    return rows.map(toCoreEventLogRecord)
                })
            ),
        listCoreEventStreams: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const result = yield* c.listEventStreams({
                        query: input ?? null,
                    })
                    return {
                        data: result.data.map(toCoreEventStreamRow),
                        meta: {
                            total: result.meta.total,
                            limit: result.meta.limit,
                            offset: result.meta.offset,
                            hasMore: result.meta.hasMore,
                        },
                    }
                })
            ),
        findCoreEventStreamById: (id) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.findEventStreamById({ id })
                    return row === null ? null : toCoreEventStreamRow(row)
                })
            ),
        createAppInstance: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const status = input.status
                    const createdByUserId = input.createdByUserId
                    const row = yield* c.createAppInstance({
                        label: input.label,
                        kind: input.kind,
                        tokenHash: input.tokenHash,
                        ...(status === undefined ? {} : { status }),
                        ...(createdByUserId === undefined
                            ? {}
                            : { createdByUserId }),
                    })
                    return toAppInstanceRow(row)
                })
            ),
        findAppInstanceByTokenHash: (tokenHash) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.findAppInstanceByTokenHash({
                        tokenHash,
                    })
                    return row === null ? null : toAppInstanceRow(row)
                })
            ),
        heartbeatAppInstance: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const now = input.now
                    const row = yield* c.heartbeatAppInstance({
                        tokenHash: input.tokenHash,
                        ...(now === undefined ? {} : { now }),
                    })
                    return row.lastSeenAt === null
                        ? null
                        : toDate(row.lastSeenAt)
                })
            ),
        listAppInstances: () =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.listAppInstances({})
                    return row.instances.map(toAppInstanceRow)
                })
            ),
        revokeAppInstance: (instanceId) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.revokeAppInstance({ instanceId })
                    return row.revoked
                })
            ),
        sweepStaleAppInstances: (now) =>
            call((c) =>
                Effect.gen(function* () {
                    yield* c.sweepStaleAppInstances(
                        now === undefined ? {} : { now }
                    )
                })
            ).pipe(Effect.asVoid),
        findManagedAppInstance: () =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.findManagedAppInstance({})
                    return row === null ? null : toAppInstanceRow(row)
                })
            ),
        listActiveLegalHolds: (scope) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.listActiveLegalHolds({ scope })
                    return row.holds.map(toLegalHoldRow)
                })
            ),
        createLegalHold: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const actorUserId = input.actorUserId ?? undefined
                    const resourceType = input.resourceType ?? undefined
                    const resourceId = input.resourceId ?? undefined
                    const projectId = input.projectId ?? undefined
                    const windowFrom =
                        input.windowFrom === undefined ||
                        input.windowFrom === null
                            ? undefined
                            : toDate(input.windowFrom).toISOString()
                    const windowTo =
                        input.windowTo === undefined || input.windowTo === null
                            ? undefined
                            : toDate(input.windowTo).toISOString()
                    const row = yield* c.createLegalHold({
                        scope: input.scope,
                        ...(actorUserId === undefined ? {} : { actorUserId }),
                        ...(resourceType === undefined
                            ? {}
                            : { resourceType }),
                        ...(resourceId === undefined ? {} : { resourceId }),
                        ...(projectId === undefined ? {} : { projectId }),
                        ...(windowFrom === undefined ? {} : { windowFrom }),
                        ...(windowTo === undefined ? {} : { windowTo }),
                        reason: input.reason,
                        createdBy: input.createdBy,
                    })
                    return toLegalHoldRow(row)
                })
            ),
        releaseLegalHold: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const { hold } = yield* c.releaseLegalHold({
                        id: input.id,
                        scope: input.scope,
                        releasedBy: input.releasedBy,
                        releasedAt: toDate(input.releasedAt).toISOString(),
                    })
                    return hold === null ? null : toLegalHoldRow(hold)
                })
            ),
        listSchemaVersions: () =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.listSchemaVersions({})
                    return {
                        versions: row.versions.map((version) => ({
                            nodeId: version.nodeId,
                            schemaVersion: version.schemaVersion,
                            appliedMigrations: version.appliedMigrations,
                            appVersion: version.appVersion,
                            lastVerification: toDate(version.lastVerification),
                            createdAt: toDate(version.createdAt),
                            updatedAt: toDate(version.updatedAt),
                        })),
                    }
                })
            ),
        listSeedVersions: () =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.listSeedVersions({})
                    return {
                        versions: row.versions.map((version) => ({
                            version: version.version,
                            appliedAt: toDate(version.appliedAt),
                        })),
                    }
                })
            ),
        recordRetentionRun: (input) =>
            call((c) =>
                Effect.gen(function* () {
                    const row = yield* c.recordRetentionRun({
                        scope: input.scope,
                        trigger: input.trigger,
                        status: input.status,
                        cutoff: toOptionalDate(input.cutoff),
                        eligible: input.eligible ?? null,
                        deleted: input.deleted ?? null,
                        blockedByHold: input.blockedByHold ?? null,
                        checkpointId: input.checkpointId ?? null,
                        error: input.error ?? null,
                        startedAt: toDate(input.startedAt),
                        finishedAt: toOptionalDate(input.finishedAt),
                    })
                    return {
                        ...row,
                        cutoff: row.cutoff === null ? null : toDate(row.cutoff),
                        startedAt: toDate(row.startedAt),
                        finishedAt:
                            row.finishedAt === null
                                ? null
                                : toDate(row.finishedAt),
                    }
                })
            ),
    }
}

export type PlatformControlStoreFactoryDeps = {
    readonly database: DatabaseShape
    readonly clients?: Pick<ServiceClientRegistry, 'systemActorEffectFor'>
    readonly secrets?: Pick<PlatformSecretShape, 'get'>
    readonly env?: Readonly<Record<string, string | undefined>>
}

/** Build the live store: local on shared processes, remote on split processes. */
export function createPlatformControlStore(
    deps: PlatformControlStoreFactoryDeps
): PlatformControlStoreShape {
    const env = deps.env ?? process.env
    if (!isSplitPlatformControlProcess(env)) {
        return new PlatformControlStore.live({ database: deps.database })
    }
    const { clients, secrets } = deps
    if (clients === undefined) {
        throw new Error(
            `PlatformControlStore: split process "${platformControlSource(env)}" needs ServiceClients to reach the orchestrator — import ServiceClientModule.forRoot() in this app`
        )
    }
    if (secrets === undefined) {
        throw new Error(
            `PlatformControlStore: split process "${platformControlSource(env)}" needs the platform secret (PlatformSecret) to sign the claim sent to the orchestrator`
        )
    }
    return new PlatformControlStore.live({
        database: deps.database,
        remote: createPlatformControlRemote({
            clients,
            secrets,
            source: platformControlSource(env),
        }),
    })
}
