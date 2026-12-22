import { and, desc, eq, gt, isNotNull, isNull, lt, lte, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    RuntimeAppSecretGrant,
    RuntimeAppSecretGrantCreate,
    RuntimeAppSecretGrantList,
    RuntimeAppSecretGrantListQuery,
} from '@deployer/bff-contracts/modules/runtime-app/secret-grants'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppSecretGrants,
    type RuntimeAppSecretGrantRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

export type RuntimeAppSecretGrantScope = {
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
}

export type RuntimeAppSecretGrantPatch = {
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly deploymentId?: string | null
    readonly secretRef?: string
    readonly pathPrefix?: string | null
    readonly allowRead?: boolean
    readonly allowRotate?: boolean
    readonly allowWrite?: boolean
    readonly stepUpRequired?: boolean
    readonly rotationIntervalSeconds?: number | null
    readonly expiresAt?: Date | null
}

export type NewRuntimeAppSecretGrantRecord = Omit<
    RuntimeAppSecretGrantCreate,
    'expiresAt'
> & {
    readonly createdBy: string
    readonly expiresAt: Date | null
}

export type RuntimeAppSecretGrantsRepositoryShape = {
    readonly list: (
        filter: RuntimeAppSecretGrantListQuery
    ) => Effect.Effect<RuntimeAppSecretGrantList, StorageFailure, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<
        RuntimeAppSecretGrant | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByScope: (
        scope: RuntimeAppSecretGrantScope,
        secretRef: string
    ) => Effect.Effect<
        RuntimeAppSecretGrant | null,
        StorageFailure,
        DatabasePort
    >
    readonly insert: (
        input: NewRuntimeAppSecretGrantRecord
    ) => Effect.Effect<RuntimeAppSecretGrant, StorageFailure, DatabasePort>
    readonly update: (input: {
        readonly id: string
        readonly expectedRevision: number
        readonly patch: RuntimeAppSecretGrantPatch
        readonly now: Date
    }) => Effect.Effect<
        RuntimeAppSecretGrant | null,
        StorageFailure,
        DatabasePort
    >
    readonly revoke: (input: {
        readonly id: string
        readonly expectedRevision: number
        readonly now: Date
    }) => Effect.Effect<
        RuntimeAppSecretGrant | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordAudit: (
        event: RuntimeAppAuditEventInsert
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

export function encodeSecretGrantCursor(createdAt: Date, id: string): string {
    return Buffer.from(
        JSON.stringify({ createdAt: createdAt.toISOString(), id }),
        'utf8'
    ).toString('base64url')
}

export function decodeSecretGrantCursor(
    cursor: string
): { readonly createdAt: Date; readonly id: string } | null {
    try {
        const parsed = JSON.parse(
            Buffer.from(cursor, 'base64url').toString('utf8')
        ) as unknown
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            typeof (parsed as { createdAt?: unknown }).createdAt !== 'string' ||
            typeof (parsed as { id?: unknown }).id !== 'string'
        ) {
            return null
        }
        const createdAt = new Date((parsed as { createdAt: string }).createdAt)
        if (Number.isNaN(createdAt.getTime())) return null
        return { createdAt, id: (parsed as { id: string }).id }
    } catch {
        return null
    }
}

export function toRuntimeAppSecretGrantRecord(
    row: RuntimeAppSecretGrantRow
): RuntimeAppSecretGrant {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        secretRef: row.secretRef,
        pathPrefix: row.pathPrefix,
        allowRead: row.allowRead,
        allowRotate: row.allowRotate,
        allowWrite: row.allowWrite,
        stepUpRequired: row.stepUpRequired,
        rotationIntervalSeconds: row.rotationIntervalSeconds,
        expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
        revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
        revision: row.revision,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

const scopeCondition = (
    column:
        | typeof runtimeAppSecretGrants.projectId
        | typeof runtimeAppSecretGrants.environmentId
        | typeof runtimeAppSecretGrants.serviceId,
    value: string | null
) => (value === null ? isNull(column) : eq(column, value))

function updatePatchColumns(
    patch: RuntimeAppSecretGrantPatch
): Partial<typeof runtimeAppSecretGrants.$inferInsert> {
    const columns: Partial<typeof runtimeAppSecretGrants.$inferInsert> = {}
    if (patch.projectId !== undefined) columns.projectId = patch.projectId
    if (patch.environmentId !== undefined)
        columns.environmentId = patch.environmentId
    if (patch.serviceId !== undefined) columns.serviceId = patch.serviceId
    if (patch.deploymentId !== undefined)
        columns.deploymentId = patch.deploymentId
    if (patch.secretRef !== undefined) columns.secretRef = patch.secretRef
    if (patch.pathPrefix !== undefined) columns.pathPrefix = patch.pathPrefix
    if (patch.allowRead !== undefined) columns.allowRead = patch.allowRead
    if (patch.allowRotate !== undefined) columns.allowRotate = patch.allowRotate
    if (patch.allowWrite !== undefined) columns.allowWrite = patch.allowWrite
    if (patch.stepUpRequired !== undefined)
        columns.stepUpRequired = patch.stepUpRequired
    if (patch.rotationIntervalSeconds !== undefined)
        columns.rotationIntervalSeconds = patch.rotationIntervalSeconds
    if (patch.expiresAt !== undefined) columns.expiresAt = patch.expiresAt
    return columns
}

/**
 * Tenant-scoped Drizzle store for secret grants and their audit trail.
 */
export class RuntimeAppSecretGrantsRepository extends Context.Service<
    RuntimeAppSecretGrantsRepository,
    RuntimeAppSecretGrantsRepositoryShape
>()('bff/RuntimeAppSecretGrantsRepository') {
    static readonly live = class RuntimeAppSecretGrantsRepositoryImpl implements RuntimeAppSecretGrantsRepositoryShape {
        list(
            filter: RuntimeAppSecretGrantListQuery
        ): ReturnType<RuntimeAppSecretGrantsRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                const cursor =
                    filter.cursor === undefined
                        ? null
                        : decodeSecretGrantCursor(filter.cursor)
                return yield* storage(database, async (db) => {
                    const conditions = [
                        eq(
                            runtimeAppSecretGrants.organizationId,
                            organizationId
                        ),
                        ...(filter.serviceId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppSecretGrants.serviceId,
                                      filter.serviceId
                                  ),
                              ]),
                        ...(filter.secretRef === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppSecretGrants.secretRef,
                                      filter.secretRef
                                  ),
                              ]),
                    ]
                    if (filter.status === 'active') {
                        const expiry = or(
                            isNull(runtimeAppSecretGrants.expiresAt),
                            gt(runtimeAppSecretGrants.expiresAt, now)
                        )
                        conditions.push(
                            isNull(runtimeAppSecretGrants.revokedAt)
                        )
                        if (expiry !== undefined) conditions.push(expiry)
                    } else if (filter.status === 'revoked') {
                        conditions.push(
                            isNotNull(runtimeAppSecretGrants.revokedAt)
                        )
                    } else if (filter.status === 'expired') {
                        conditions.push(
                            isNull(runtimeAppSecretGrants.revokedAt)
                        )
                        conditions.push(
                            lte(runtimeAppSecretGrants.expiresAt, now)
                        )
                    }
                    if (cursor !== null) {
                        const afterCursor = or(
                            lt(
                                runtimeAppSecretGrants.createdAt,
                                cursor.createdAt
                            ),
                            and(
                                eq(
                                    runtimeAppSecretGrants.createdAt,
                                    cursor.createdAt
                                ),
                                lt(runtimeAppSecretGrants.id, cursor.id)
                            )
                        )
                        if (afterCursor !== undefined)
                            conditions.push(afterCursor)
                    }
                    const rows = await db
                        .select()
                        .from(runtimeAppSecretGrants)
                        .where(and(...conditions))
                        .orderBy(
                            desc(runtimeAppSecretGrants.createdAt),
                            desc(runtimeAppSecretGrants.id)
                        )
                        .limit(filter.limit + 1)
                    const page = rows.slice(0, filter.limit)
                    const last = page.at(-1)
                    return {
                        grants: page.map(toRuntimeAppSecretGrantRecord),
                        nextCursor:
                            rows.length > filter.limit && last !== undefined
                                ? encodeSecretGrantCursor(
                                      last.createdAt,
                                      last.id
                                  )
                                : null,
                    }
                })
            })
        }

        findById(
            id: string
        ): ReturnType<RuntimeAppSecretGrantsRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeAppSecretGrants)
                        .where(
                            and(
                                eq(runtimeAppSecretGrants.id, id),
                                eq(
                                    runtimeAppSecretGrants.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined
                        ? null
                        : toRuntimeAppSecretGrantRecord(row)
                })
            })
        }

        findByScope(
            scope: RuntimeAppSecretGrantScope,
            secretRef: string
        ): ReturnType<RuntimeAppSecretGrantsRepositoryShape['findByScope']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeAppSecretGrants)
                        .where(
                            and(
                                eq(
                                    runtimeAppSecretGrants.organizationId,
                                    organizationId
                                ),
                                eq(runtimeAppSecretGrants.secretRef, secretRef),
                                scopeCondition(
                                    runtimeAppSecretGrants.projectId,
                                    scope.projectId
                                ),
                                scopeCondition(
                                    runtimeAppSecretGrants.environmentId,
                                    scope.environmentId
                                ),
                                scopeCondition(
                                    runtimeAppSecretGrants.serviceId,
                                    scope.serviceId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined
                        ? null
                        : toRuntimeAppSecretGrantRecord(row)
                })
            })
        }

        insert(
            input: NewRuntimeAppSecretGrantRecord
        ): ReturnType<RuntimeAppSecretGrantsRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(runtimeAppSecretGrants)
                        .values({
                            organizationId,
                            projectId: input.projectId,
                            environmentId: input.environmentId,
                            serviceId: input.serviceId,
                            deploymentId: input.deploymentId,
                            secretRef: input.secretRef,
                            pathPrefix: input.pathPrefix,
                            allowRead: input.allowRead,
                            allowRotate: input.allowRotate,
                            allowWrite: input.allowWrite,
                            stepUpRequired: input.stepUpRequired,
                            rotationIntervalSeconds:
                                input.rotationIntervalSeconds,
                            expiresAt: input.expiresAt,
                            revokedAt: null,
                            revision: 1,
                            createdBy: input.createdBy,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error('secret grant insert returned no row')
                    }
                    return toRuntimeAppSecretGrantRecord(row)
                })
            })
        }

        update(input: {
            readonly id: string
            readonly expectedRevision: number
            readonly patch: RuntimeAppSecretGrantPatch
            readonly now: Date
        }): ReturnType<RuntimeAppSecretGrantsRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(runtimeAppSecretGrants)
                        .set({
                            ...updatePatchColumns(input.patch),
                            revision: input.expectedRevision + 1,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(runtimeAppSecretGrants.id, input.id),
                                eq(
                                    runtimeAppSecretGrants.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeAppSecretGrants.revision,
                                    input.expectedRevision
                                )
                            )
                        )
                        .returning()
                    return row === undefined
                        ? null
                        : toRuntimeAppSecretGrantRecord(row)
                })
            })
        }

        revoke(input: {
            readonly id: string
            readonly expectedRevision: number
            readonly now: Date
        }): ReturnType<RuntimeAppSecretGrantsRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(runtimeAppSecretGrants)
                        .set({
                            revokedAt: input.now,
                            revision: input.expectedRevision + 1,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(runtimeAppSecretGrants.id, input.id),
                                eq(
                                    runtimeAppSecretGrants.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeAppSecretGrants.revision,
                                    input.expectedRevision
                                ),
                                isNull(runtimeAppSecretGrants.revokedAt)
                            )
                        )
                        .returning()
                    return row === undefined
                        ? null
                        : toRuntimeAppSecretGrantRecord(row)
                })
            })
        }

        recordAudit(
            event: RuntimeAppAuditEventInsert
        ): ReturnType<RuntimeAppSecretGrantsRepositoryShape['recordAudit']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    await db.insert(runtimeAppAuditEvents).values(event)
                })
            })
        }
    }
}
