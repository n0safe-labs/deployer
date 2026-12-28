import { and, desc, eq, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { apikey, roles } from '@deployer/schema/global/identity/index'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { ApiKeyRepositoryFailure } from './api-key.errors'
import { credentialRoleOf, scopesOfStatement } from './api-key.utils'

/** The scope an API key was minted for, in the same discriminant the read contract uses. */
export type ApiKeyScopeRecord =
    | { readonly type: 'platform' }
    | { readonly type: 'project'; readonly projectId: string }
    | {
          readonly type: 'environment'
          readonly projectId: string
          readonly environmentId: string
      }

/** One key, as a read shows it. Never the secret: the table only holds its digest. */
export type ApiKeyRow = {
    readonly id: string
    readonly name: string
    readonly start: string | null
    /** The capability ceiling. `legacy` marks a row minted before ceilings existed (disabled by migration). */
    readonly role: string
    readonly permissions: string[]
    readonly scope: ApiKeyScopeRecord
    readonly rotatedFromId: string | null
    readonly rotatedToId: string | null
    readonly rotationEndsAt: Date | null
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly lastUsedAt: Date | null
    readonly enabled: boolean
    readonly revokedAt: Date | null
}

/** The columns rotation/rename/revocation may change. Absent = keep. */
export type ApiKeyCredentialPatch = {
    readonly name?: string
    readonly scopeType?: 'platform' | 'project' | 'environment'
    readonly scopeId?: string | null
    readonly scopeProjectId?: string | null
    readonly rotatedFromId?: string | null
    readonly rotatedToId?: string | null
    readonly rotationEndsAt?: Date | null
    readonly expiresAt?: Date | null
    readonly enabled?: boolean
    readonly revokedAt?: Date | null
}

export type ApiKeyListFilter = {
    readonly scopeType?: 'platform' | 'project' | 'environment'
    readonly scopeId?: string
}

export type ApiKeyRepositoryShape = {
    readonly list: (
        ownerId: string,
        filter?: ApiKeyListFilter
    ) => Effect.Effect<ApiKeyRow[], ApiKeyRepositoryFailure, DatabasePort>
    /**
     * Every key of one account, ACROSS organizations. DSAR only: the normal list is
     * scoped to the active tenant and must stay that way.
     */
    readonly listAllForOwner: (
        ownerId: string
    ) => Effect.Effect<ApiKeyRow[], ApiKeyRepositoryFailure, DatabasePort>
    /** One of the owner's keys, or null. Another account's id answers null, so a probe learns nothing. */
    readonly findById: (
        id: string,
        ownerId: string
    ) => Effect.Effect<ApiKeyRow | null, ApiKeyRepositoryFailure, DatabasePort>
    /** Change the credential's metadata columns. `missing` covers another account's id. */
    readonly updateCredentials: (
        id: string,
        ownerId: string,
        patch: ApiKeyCredentialPatch
    ) => Effect.Effect<
        'updated' | 'missing',
        ApiKeyRepositoryFailure,
        DatabasePort
    >
    /** The platform role a key will be capped to, with its current permissions. */
    readonly findPlatformRole: (
        name: string
    ) => Effect.Effect<
        { readonly rank: number; readonly permissions: string[] } | null,
        ApiKeyRepositoryFailure,
        DatabasePort
    >
    /**
     * The scheduled-rotation read: one key in the ACTIVE TENANT, without asking
     * for its owner. System rotation has no user id; the tenant header is what
     * keeps the lookup scoped, and the row's own `referenceId` supplies the owner
     * the replacement must be minted for.
     */
    readonly findForRotation: (
        id: string
    ) => Effect.Effect<
        { readonly row: ApiKeyRow; readonly ownerId: string } | null,
        ApiKeyRepositoryFailure,
        DatabasePort
    >
    /** The scheduled-rotation write: same tenant scope, no owner parameter. */
    readonly updateCredentialsForRotation: (
        id: string,
        patch: ApiKeyCredentialPatch
    ) => Effect.Effect<
        'updated' | 'missing',
        ApiKeyRepositoryFailure,
        DatabasePort
    >
}

function metadataOf(raw: string | null): unknown {
    if (raw === null) return null
    try {
        return JSON.parse(raw) as unknown
    } catch {
        return null
    }
}

function scopeOf(row: typeof apikey.$inferSelect): ApiKeyScopeRecord {
    const type =
        row.scopeType === 'project' || row.scopeType === 'environment'
            ? row.scopeType
            : 'platform'
    if (type === 'project' && row.scopeId !== null && row.scopeId !== '') {
        return { type, projectId: row.scopeId }
    }
    if (
        type === 'environment' &&
        row.scopeId !== null &&
        row.scopeId !== '' &&
        row.scopeProjectId !== null &&
        row.scopeProjectId !== ''
    ) {
        return {
            type,
            projectId: row.scopeProjectId,
            environmentId: row.scopeId,
        }
    }
    return { type: 'platform' }
}

function toRow(row: typeof apikey.$inferSelect): ApiKeyRow {
    return {
        id: row.id,
        name: row.name ?? 'API key',
        start: row.start,
        role: credentialRoleOf(metadataOf(row.metadata)) ?? 'legacy',
        permissions: scopesOfStatement(
            row.permissions === null ? null : metadataOf(row.permissions)
        ),
        scope: scopeOf(row),
        rotatedFromId: row.rotatedFromId ?? null,
        rotatedToId: row.rotatedToId ?? null,
        rotationEndsAt: row.rotationEndsAt ?? null,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        lastUsedAt: row.lastRequest,
        enabled: row.enabled ?? true,
        revokedAt: row.revokedAt ?? null,
    }
}

function mapApiKeyRepositoryFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, ApiKeyRepositoryFailure, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof ApiKeyRepositoryFailure
                ? error
                : new ApiKeyRepositoryFailure({
                      cause:
                          error instanceof StorageFailure
                              ? (error.cause ?? error)
                              : error,
                  })
        )
    )
}

/** The `apikey` rows belonging to one account. The database handle is yielded inside each method (`useClass`). */
export class ApiKeyRepository extends Context.Service<
    ApiKeyRepository,
    ApiKeyRepositoryShape
>()('identity/ApiKeyRepository') {
    static readonly live = class ApiKeyRepositoryImpl implements ApiKeyRepositoryShape {
        list(
            ownerId: string,
            filter?: ApiKeyListFilter
        ): ReturnType<ApiKeyRepositoryShape['list']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(apikey)
                                .where(
                                    and(
                                        eq(apikey.referenceId, ownerId),
                                        eq(
                                            apikey.organizationId,
                                            currentOrganizationId()
                                        ),
                                        ...(filter?.scopeType === undefined
                                            ? []
                                            : [
                                                  eq(
                                                      apikey.scopeType,
                                                      filter.scopeType
                                                  ),
                                              ]),
                                        ...(filter?.scopeId === undefined
                                            ? []
                                            : [
                                                  eq(
                                                      apikey.scopeId,
                                                      filter.scopeId
                                                  ),
                                              ])
                                    )
                                )
                                .orderBy(desc(apikey.createdAt))
                            return rows.map(toRow)
                        })
                    )
                })
            )
        }

        listAllForOwner(
            ownerId: string
        ): ReturnType<ApiKeyRepositoryShape['listAllForOwner']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(apikey)
                                .where(eq(apikey.referenceId, ownerId))
                                .orderBy(desc(apikey.createdAt))
                            return rows.map(toRow)
                        })
                    )
                })
            )
        }

        findById(
            id: string,
            ownerId: string
        ): ReturnType<ApiKeyRepositoryShape['findById']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(apikey)
                                .where(
                                    and(
                                        eq(apikey.id, id),
                                        eq(apikey.referenceId, ownerId),
                                        eq(
                                            apikey.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            const row = rows[0]
                            return row === undefined ? null : toRow(row)
                        })
                    )
                })
            )
        }

        updateCredentials(
            id: string,
            ownerId: string,
            patch: ApiKeyCredentialPatch
        ): ReturnType<ApiKeyRepositoryShape['updateCredentials']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const updated = yield* db
                                .update(apikey)
                                .set({
                                    organizationId: currentOrganizationId(),
                                    ...(patch.name === undefined
                                        ? {}
                                        : { name: patch.name }),
                                    ...(patch.scopeType === undefined
                                        ? {}
                                        : { scopeType: patch.scopeType }),
                                    ...(patch.scopeId === undefined
                                        ? {}
                                        : { scopeId: patch.scopeId }),
                                    ...(patch.scopeProjectId === undefined
                                        ? {}
                                        : {
                                              scopeProjectId:
                                                  patch.scopeProjectId,
                                          }),
                                    ...(patch.rotatedFromId === undefined
                                        ? {}
                                        : { rotatedFromId: patch.rotatedFromId }),
                                    ...(patch.rotatedToId === undefined
                                        ? {}
                                        : { rotatedToId: patch.rotatedToId }),
                                    ...(patch.rotationEndsAt === undefined
                                        ? {}
                                        : { rotationEndsAt: patch.rotationEndsAt }),
                                    ...(patch.expiresAt === undefined
                                        ? {}
                                        : { expiresAt: patch.expiresAt }),
                                    ...(patch.enabled === undefined
                                        ? {}
                                        : { enabled: patch.enabled }),
                                    ...(patch.revokedAt === undefined
                                        ? {}
                                        : { revokedAt: patch.revokedAt }),
                                    updatedAt: new Date(),
                                })
                                .where(
                                    and(
                                        eq(apikey.id, id),
                                        eq(apikey.referenceId, ownerId),
                                        // A fresh Better Auth row has no organization yet:
                                        // the first annotate claims it. A row that already
                                        // belongs to another organization never matches.
                                        or(
                                            eq(
                                                apikey.organizationId,
                                                currentOrganizationId()
                                            ),
                                            isNull(apikey.organizationId)
                                        )
                                    )
                                )
                                .returning({ id: apikey.id })
                            return updated.length > 0
                                ? ('updated' as const)
                                : ('missing' as const)
                        })
                    )
                })
            )
        }

        findPlatformRole(
            name: string
        ): ReturnType<ApiKeyRepositoryShape['findPlatformRole']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({
                                    rank: roles.rank,
                                    permissions: roles.permissions,
                                })
                                .from(roles)
                                .where(
                                    and(
                                        eq(roles.name, name),
                                        eq(roles.scope, 'platform')
                                    )
                                )
                                .limit(1)
                            const row = rows[0]
                            return row === undefined
                                ? null
                                : {
                                      rank: row.rank,
                                      permissions: [...row.permissions],
                                  }
                        })
                    )
                })
            )
        }

        findForRotation(
            id: string
        ): ReturnType<ApiKeyRepositoryShape['findForRotation']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(apikey)
                                .where(
                                    and(
                                        eq(apikey.id, id),
                                        eq(
                                            apikey.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            const row = rows[0]
                            if (row?.referenceId == null) {
                                return null
                            }
                            return {
                                row: toRow(row),
                                ownerId: row.referenceId,
                            }
                        })
                    )
                })
            )
        }

        updateCredentialsForRotation(
            id: string,
            patch: ApiKeyCredentialPatch
        ): ReturnType<ApiKeyRepositoryShape['updateCredentialsForRotation']> {
            return mapApiKeyRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const updated = yield* db
                                .update(apikey)
                                .set({
                                    ...(patch.rotatedFromId === undefined
                                        ? {}
                                        : { rotatedFromId: patch.rotatedFromId }),
                                    ...(patch.rotatedToId === undefined
                                        ? {}
                                        : { rotatedToId: patch.rotatedToId }),
                                    ...(patch.rotationEndsAt === undefined
                                        ? {}
                                        : { rotationEndsAt: patch.rotationEndsAt }),
                                    ...(patch.expiresAt === undefined
                                        ? {}
                                        : { expiresAt: patch.expiresAt }),
                                    updatedAt: new Date(),
                                })
                                .where(
                                    and(
                                        eq(apikey.id, id),
                                        eq(
                                            apikey.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .returning({ id: apikey.id })
                            return updated.length > 0
                                ? ('updated' as const)
                                : ('missing' as const)
                        })
                    )
                })
            )
        }
    }
}
