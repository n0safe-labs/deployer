import { and, desc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    RuntimeAppPlatformSecretBindingListQuery,
    RuntimeAppPlatformSecretBindingStatus,
} from '@deployer/bff-contracts/modules/runtime-app/platform-secret-bindings'
import { services } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import {
    platformSecrets,
    platformSecretVersions,
    type PlatformSecretKind,
    type PlatformSecretVersionStatus,
} from '@deployer/schema/global/runtime/platform-secret'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppPlatformSecretBindings,
    type RuntimeAppPlatformSecretVersionMode,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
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

export type RuntimeAppPlatformSecretBindingRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly grantId: string | null
    readonly platformSecretId: string
    readonly platformSecretKey: string
    readonly versionMode: RuntimeAppPlatformSecretVersionMode
    readonly pinnedVersion: number | null
    readonly status: RuntimeAppPlatformSecretBindingStatus
    readonly expiresAt: Date | null
    readonly rotatedAt: Date | null
    readonly revision: number
    readonly createdBy: string | null
    readonly revokedBy: string | null
    readonly revokedAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type NewRuntimeAppPlatformSecretBindingRecord = {
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly grantId: string
    readonly platformSecretId: string
    readonly platformSecretKey: string
    readonly versionMode: RuntimeAppPlatformSecretVersionMode
    readonly pinnedVersion: number | null
    /** Plaintext reference sealed by the `encryptedText` column codec on insert. */
    readonly sealedReference: string
    readonly expiresAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly createdBy: string
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppPlatformSecretBindingListInput = {
    readonly filter: RuntimeAppPlatformSecretBindingListQuery
    readonly limit: number
    readonly cursor: {
        readonly createdAt: Date
        readonly id: string
    } | null
    readonly now: Date
}

export type RuntimeAppPlatformSecretRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly key: string
    readonly kind: PlatformSecretKind
    readonly currentVersion: number
}

export type RuntimeAppPlatformSecretVersionRecord = {
    readonly id: string
    readonly secretId: string
    readonly version: number
    readonly kind: PlatformSecretKind
    readonly status: PlatformSecretVersionStatus
}

export type RuntimeAppPlatformSecretBindingOwnerRecord = {
    readonly organizationId: string
    readonly projectId: string
}

export type RuntimeAppPlatformSecretBindingsRepositoryShape = {
    readonly list: (
        input: RuntimeAppPlatformSecretBindingListInput
    ) => Effect.Effect<
        readonly RuntimeAppPlatformSecretBindingRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        bindingId: string
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBindingRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findActiveDuplicate: (input: {
        readonly serviceId: string
        readonly deploymentId: string | null
        readonly platformSecretId: string
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly findServiceOwner: (
        serviceId: string
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBindingOwnerRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findEnvironmentOwner: (
        environmentId: string
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBindingOwnerRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findPlatformSecretById: (
        id: string
    ) => Effect.Effect<
        RuntimeAppPlatformSecretRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findPlatformSecretByKey: (input: {
        readonly projectId: string | null
        readonly environmentId: string | null
        readonly key: string
    }) => Effect.Effect<
        RuntimeAppPlatformSecretRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findPlatformSecretVersion: (
        secretId: string,
        version: number
    ) => Effect.Effect<
        RuntimeAppPlatformSecretVersionRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findGrantById: (
        grantId: string
    ) => Effect.Effect<
        RuntimeAppSecretGrantRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insert: (
        input: NewRuntimeAppPlatformSecretBindingRecord
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBindingRecord,
        StorageFailure,
        DatabasePort
    >
    readonly revoke: (input: {
        readonly id: string
        readonly revokedBy: string
        readonly now: Date
    }) => Effect.Effect<
        RuntimeAppPlatformSecretBindingRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordAudit: (
        event: RuntimeAppAuditEventInsert
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

const summaryColumns = {
    id: runtimeAppPlatformSecretBindings.id,
    organizationId: runtimeAppPlatformSecretBindings.organizationId,
    projectId: runtimeAppPlatformSecretBindings.projectId,
    environmentId: runtimeAppPlatformSecretBindings.environmentId,
    environment: runtimeAppPlatformSecretBindings.environment,
    serviceId: runtimeAppPlatformSecretBindings.serviceId,
    deploymentId: runtimeAppPlatformSecretBindings.deploymentId,
    workloadId: runtimeAppPlatformSecretBindings.workloadId,
    grantId: runtimeAppPlatformSecretBindings.grantId,
    platformSecretId: runtimeAppPlatformSecretBindings.platformSecretId,
    platformSecretKey: runtimeAppPlatformSecretBindings.platformSecretKey,
    versionMode: runtimeAppPlatformSecretBindings.versionMode,
    pinnedVersion: runtimeAppPlatformSecretBindings.pinnedVersion,
    status: runtimeAppPlatformSecretBindings.status,
    expiresAt: runtimeAppPlatformSecretBindings.expiresAt,
    rotatedAt: runtimeAppPlatformSecretBindings.rotatedAt,
    revision: runtimeAppPlatformSecretBindings.revision,
    createdBy: runtimeAppPlatformSecretBindings.createdBy,
    revokedBy: runtimeAppPlatformSecretBindings.revokedBy,
    revokedAt: runtimeAppPlatformSecretBindings.revokedAt,
    metadata: runtimeAppPlatformSecretBindings.metadata,
    createdAt: runtimeAppPlatformSecretBindings.createdAt,
    updatedAt: runtimeAppPlatformSecretBindings.updatedAt,
} as const

type SummaryRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly grantId: string | null
    readonly platformSecretId: string
    readonly platformSecretKey: string
    readonly versionMode: RuntimeAppPlatformSecretVersionMode
    readonly pinnedVersion: number | null
    readonly status: RuntimeAppPlatformSecretBindingStatus
    readonly expiresAt: Date | null
    readonly rotatedAt: Date | null
    readonly revision: number
    readonly createdBy: string | null
    readonly revokedBy: string | null
    readonly revokedAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

function toRecord(row: SummaryRow): RuntimeAppPlatformSecretBindingRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        grantId: row.grantId,
        platformSecretId: row.platformSecretId,
        platformSecretKey: row.platformSecretKey,
        versionMode: row.versionMode,
        pinnedVersion: row.pinnedVersion,
        status: row.status,
        expiresAt: row.expiresAt,
        rotatedAt: row.rotatedAt,
        revision: row.revision,
        createdBy: row.createdBy,
        revokedBy: row.revokedBy,
        revokedAt: row.revokedAt,
        metadata: row.metadata,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function statusCondition(
    status: RuntimeAppPlatformSecretBindingStatus,
    now: Date
) {
    if (status === 'active') {
        return and(
            eq(runtimeAppPlatformSecretBindings.status, 'active'),
            or(
                isNull(runtimeAppPlatformSecretBindings.expiresAt),
                sql`${runtimeAppPlatformSecretBindings.expiresAt} > ${now}`
            )
        )
    }
    if (status === 'expired') {
        return or(
            eq(runtimeAppPlatformSecretBindings.status, 'expired'),
            and(
                eq(runtimeAppPlatformSecretBindings.status, 'active'),
                lte(runtimeAppPlatformSecretBindings.expiresAt, now)
            )
        )
    }
    return eq(runtimeAppPlatformSecretBindings.status, status)
}

export function platformSecretByKeyWhere(
    organizationId: string,
    input: {
        readonly projectId: string | null
        readonly environmentId: string | null
        readonly key: string
    }
) {
    return and(
        eq(platformSecrets.organizationId, organizationId),
        eq(platformSecrets.key, input.key),
        input.projectId === null
            ? isNull(platformSecrets.projectId)
            : or(
                  isNull(platformSecrets.projectId),
                  eq(platformSecrets.projectId, input.projectId)
              ),
        input.environmentId === null
            ? isNull(platformSecrets.environmentId)
            : or(
                  isNull(platformSecrets.environmentId),
                  eq(platformSecrets.environmentId, input.environmentId)
              )
    )
}

/**
 * BFF Drizzle repository for H03 platform-secret binding admin CRUD. Every
 * query is scoped to the current tenant organization and never selects the
 * sealed reference column.
 */
export class RuntimeAppPlatformSecretBindingsRepository extends Context.Service<
    RuntimeAppPlatformSecretBindingsRepository,
    RuntimeAppPlatformSecretBindingsRepositoryShape
>()('bff/RuntimeAppPlatformSecretBindingsRepository') {
    static readonly live = class RuntimeAppPlatformSecretBindingsRepositoryImpl implements RuntimeAppPlatformSecretBindingsRepositoryShape {
        list(
            input: RuntimeAppPlatformSecretBindingListInput
        ): ReturnType<RuntimeAppPlatformSecretBindingsRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const filter = input.filter
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(
                            runtimeAppPlatformSecretBindings.organizationId,
                            organizationId
                        ),
                        ...(filter.serviceId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppPlatformSecretBindings.serviceId,
                                      filter.serviceId
                                  ),
                              ]),
                        ...(filter.deploymentId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppPlatformSecretBindings.deploymentId,
                                      filter.deploymentId
                                  ),
                              ]),
                        ...(filter.platformSecretId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppPlatformSecretBindings.platformSecretId,
                                      filter.platformSecretId
                                  ),
                              ]),
                        ...(filter.status === undefined
                            ? []
                            : [statusCondition(filter.status, input.now)]),
                        ...(input.cursor === null
                            ? []
                            : [
                                  or(
                                      lt(
                                          runtimeAppPlatformSecretBindings.createdAt,
                                          input.cursor.createdAt
                                      ),
                                      and(
                                          eq(
                                              runtimeAppPlatformSecretBindings.createdAt,
                                              input.cursor.createdAt
                                          ),
                                          lt(
                                              runtimeAppPlatformSecretBindings.id,
                                              input.cursor.id
                                          )
                                      )
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select(summaryColumns)
                        .from(runtimeAppPlatformSecretBindings)
                        .where(and(...clauses))
                        .orderBy(
                            desc(runtimeAppPlatformSecretBindings.createdAt),
                            desc(runtimeAppPlatformSecretBindings.id)
                        )
                        .limit(input.limit)
                    return rows.map(toRecord)
                })
            })
        }

        findById(
            bindingId: string
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findById']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select(summaryColumns)
                        .from(runtimeAppPlatformSecretBindings)
                        .where(
                            and(
                                eq(
                                    runtimeAppPlatformSecretBindings.id,
                                    bindingId
                                ),
                                eq(
                                    runtimeAppPlatformSecretBindings.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findActiveDuplicate(input: {
            readonly serviceId: string
            readonly deploymentId: string | null
            readonly platformSecretId: string
        }): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findActiveDuplicate']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: runtimeAppPlatformSecretBindings.id })
                        .from(runtimeAppPlatformSecretBindings)
                        .where(
                            and(
                                eq(
                                    runtimeAppPlatformSecretBindings.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeAppPlatformSecretBindings.serviceId,
                                    input.serviceId
                                ),
                                input.deploymentId === null
                                    ? isNull(
                                          runtimeAppPlatformSecretBindings.deploymentId
                                      )
                                    : eq(
                                          runtimeAppPlatformSecretBindings.deploymentId,
                                          input.deploymentId
                                      ),
                                eq(
                                    runtimeAppPlatformSecretBindings.platformSecretId,
                                    input.platformSecretId
                                ),
                                eq(
                                    runtimeAppPlatformSecretBindings.status,
                                    'active'
                                )
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }

        findServiceOwner(
            serviceId: string
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findServiceOwner']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            organizationId: services.organizationId,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findEnvironmentOwner(
            environmentId: string
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findEnvironmentOwner']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            organizationId: environments.organizationId,
                            projectId: environments.projectId,
                        })
                        .from(environments)
                        .where(eq(environments.id, environmentId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findPlatformSecretById(
            id: string
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findPlatformSecretById']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            id: platformSecrets.id,
                            organizationId: platformSecrets.organizationId,
                            projectId: platformSecrets.projectId,
                            environmentId: platformSecrets.environmentId,
                            key: platformSecrets.key,
                            kind: platformSecrets.kind,
                            currentVersion: platformSecrets.currentVersion,
                        })
                        .from(platformSecrets)
                        .where(
                            and(
                                eq(platformSecrets.id, id),
                                eq(
                                    platformSecrets.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findPlatformSecretByKey(input: {
            readonly projectId: string | null
            readonly environmentId: string | null
            readonly key: string
        }): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findPlatformSecretByKey']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            id: platformSecrets.id,
                            organizationId: platformSecrets.organizationId,
                            projectId: platformSecrets.projectId,
                            environmentId: platformSecrets.environmentId,
                            key: platformSecrets.key,
                            kind: platformSecrets.kind,
                            currentVersion: platformSecrets.currentVersion,
                        })
                        .from(platformSecrets)
                        .where(platformSecretByKeyWhere(organizationId, input))
                        .orderBy(
                            sql`${platformSecrets.environmentId} is null`,
                            sql`${platformSecrets.projectId} is null`,
                            desc(platformSecrets.id)
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findPlatformSecretVersion(
            secretId: string,
            version: number
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findPlatformSecretVersion']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            id: platformSecretVersions.id,
                            secretId: platformSecretVersions.secretId,
                            version: platformSecretVersions.version,
                            kind: platformSecretVersions.kind,
                            status: platformSecretVersions.status,
                        })
                        .from(platformSecretVersions)
                        .where(
                            and(
                                eq(platformSecretVersions.secretId, secretId),
                                eq(platformSecretVersions.version, version)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findGrantById(
            grantId: string
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['findGrantById']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeAppSecretGrants)
                        .where(
                            and(
                                eq(runtimeAppSecretGrants.id, grantId),
                                eq(
                                    runtimeAppSecretGrants.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        insert(
            input: NewRuntimeAppPlatformSecretBindingRecord
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['insert']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(runtimeAppPlatformSecretBindings)
                        .values({
                            organizationId,
                            projectId: input.projectId,
                            environmentId: input.environmentId,
                            environment: null,
                            serviceId: input.serviceId,
                            deploymentId: input.deploymentId,
                            workloadId: input.workloadId,
                            grantId: input.grantId,
                            platformSecretId: input.platformSecretId,
                            platformSecretKey: input.platformSecretKey,
                            versionMode: input.versionMode,
                            pinnedVersion: input.pinnedVersion,
                            sealedReferenceCiphertext: input.sealedReference,
                            status: 'active',
                            expiresAt: input.expiresAt,
                            rotatedAt: null,
                            revision: 1,
                            createdBy: input.createdBy,
                            revokedBy: null,
                            revokedAt: null,
                            metadata: input.metadata,
                            createdAt: input.createdAt,
                            updatedAt: input.updatedAt,
                        })
                        .returning(summaryColumns)
                    if (row === undefined) {
                        throw new Error(
                            'platform secret binding insert returned no row'
                        )
                    }
                    return toRecord(row)
                })
            })
        }

        revoke(input: {
            readonly id: string
            readonly revokedBy: string
            readonly now: Date
        }): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['revoke']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(runtimeAppPlatformSecretBindings)
                        .set({
                            status: 'revoked',
                            revokedBy: input.revokedBy,
                            revokedAt: input.now,
                            updatedAt: input.now,
                            revision: sql`${runtimeAppPlatformSecretBindings.revision} + 1`,
                        })
                        .where(
                            and(
                                eq(
                                    runtimeAppPlatformSecretBindings.id,
                                    input.id
                                ),
                                eq(
                                    runtimeAppPlatformSecretBindings.organizationId,
                                    organizationId
                                ),
                                sql`${runtimeAppPlatformSecretBindings.status} <> 'revoked'`
                            )
                        )
                        .returning(summaryColumns)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        recordAudit(
            event: RuntimeAppAuditEventInsert
        ): ReturnType<
            RuntimeAppPlatformSecretBindingsRepositoryShape['recordAudit']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db.insert(runtimeAppAuditEvents).values(event)
                })
            })
        }
    }
}
