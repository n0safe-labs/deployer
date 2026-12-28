import { and, desc, eq, ne } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    ssoProviders,
    type SsoProviderRow,
} from '@deployer/schema/global/identity/sso'

import {
    DatabasePort,
    storage,
    StorageFailure,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { SsoRepositoryFailure } from './sso.errors'

export type SsoProviderRecord = {
    readonly id: string
    readonly providerId: string
    readonly name: string
    readonly kind: 'oidc' | 'oauth2'
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
    readonly clientId: string
    readonly clientSecretSealed: string
    readonly scopes: readonly string[]
    readonly emailDomains: readonly string[]
    readonly groupClaim: string
    readonly roleMappings: readonly {
        readonly value: string
        readonly role: string
    }[]
    readonly defaultRole: string | null
    readonly jitProvisioning: boolean
    readonly enabled: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type CreateSsoProviderInput = Omit<
    SsoProviderRecord,
    'id' | 'createdAt' | 'updatedAt'
> & {
    readonly createdBy: string
}

export type UpdateSsoProviderInput = Partial<
    Omit<SsoProviderRecord, 'id' | 'createdAt' | 'updatedAt' | 'providerId'>
>

function toRecord(row: SsoProviderRow): SsoProviderRecord {
    return {
        id: row.id,
        providerId: row.providerId,
        name: row.name,
        kind: row.kind,
        discoveryUrl: row.discoveryUrl,
        authorizationUrl: row.authorizationUrl,
        tokenUrl: row.tokenUrl,
        userInfoUrl: row.userInfoUrl,
        clientId: row.clientId,
        clientSecretSealed: row.clientSecretSealed,
        scopes: row.scopes,
        emailDomains: row.emailDomains,
        groupClaim: row.groupClaim,
        roleMappings: row.roleMappings,
        defaultRole: row.defaultRole,
        jitProvisioning: row.jitProvisioning,
        enabled: row.enabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRepositoryFailure(cause: unknown): SsoRepositoryFailure {
    const underlying = cause instanceof StorageFailure ? cause.cause : cause
    return underlying instanceof SsoRepositoryFailure
        ? underlying
        : new SsoRepositoryFailure({ cause: underlying })
}

/** One Effect query boundary; driver errors become the typed failure. */
function attempt<A, E, R>(
    database: DatabaseShape,
    operation: (db: DatabaseShape['db']) => Effect.Effect<A, E, R>
): Effect.Effect<A, SsoRepositoryFailure, R> {
    return storage(database, operation).pipe(
        Effect.mapError(toRepositoryFailure)
    )
}

export type SsoRepositoryShape = {
    readonly list: () => Effect.Effect<
        SsoProviderRecord[],
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly enabled: () => Effect.Effect<
        SsoProviderRecord[],
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        SsoProviderRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly findByProviderId: (
        providerId: string
    ) => Effect.Effect<
        SsoProviderRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly create: (
        input: CreateSsoProviderInput
    ) => Effect.Effect<SsoProviderRecord, SsoRepositoryFailure, DatabasePort>
    readonly update: (
        id: string,
        input: UpdateSsoProviderInput
    ) => Effect.Effect<
        SsoProviderRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<boolean, SsoRepositoryFailure, DatabasePort>
    /**
     * Providers whose email domains are ambiguous with `domains`, excluding one id.
     *
     * Two catch-alls, or the same domain on two providers, makes routing a coin flip. Checked at save time so the auth
     * runtime never has to resolve the ambiguity per sign-in.
     */
    readonly conflictingDomains: (
        domains: readonly string[],
        excludeId: string | undefined
    ) => Effect.Effect<SsoProviderRecord[], SsoRepositoryFailure, DatabasePort>
}

/** The provider catalogue: one row per IdP, secrets already sealed by the service. */
export class SsoRepository extends Context.Service<
    SsoRepository,
    SsoRepositoryShape
>()('identity/SsoRepository') {
    static readonly live = class SsoRepositoryImpl implements SsoRepositoryShape {
        list(): ReturnType<SsoRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(ssoProviders)
                        .orderBy(desc(ssoProviders.createdAt))
                )
                return rows.map(toRecord)
            })
        }

        enabled(): ReturnType<SsoRepositoryShape['enabled']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(ssoProviders)
                        .where(eq(ssoProviders.enabled, true))
                        .orderBy(ssoProviders.createdAt)
                )
                return rows.map(toRecord)
            })
        }

        findById(id: string): ReturnType<SsoRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(ssoProviders)
                        .where(eq(ssoProviders.id, id))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toRecord(row)
            })
        }

        findByProviderId(
            providerId: string
        ): ReturnType<SsoRepositoryShape['findByProviderId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(ssoProviders)
                        .where(eq(ssoProviders.providerId, providerId))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toRecord(row)
            })
        }

        create(
            input: CreateSsoProviderInput
        ): ReturnType<SsoRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .insert(ssoProviders)
                        .values({
                            providerId: input.providerId,
                            name: input.name,
                            kind: input.kind,
                            discoveryUrl: input.discoveryUrl,
                            authorizationUrl: input.authorizationUrl,
                            tokenUrl: input.tokenUrl,
                            userInfoUrl: input.userInfoUrl,
                            clientId: input.clientId,
                            clientSecretSealed: input.clientSecretSealed,
                            scopes: input.scopes,
                            emailDomains: input.emailDomains,
                            groupClaim: input.groupClaim,
                            roleMappings: input.roleMappings,
                            defaultRole: input.defaultRole,
                            jitProvisioning: input.jitProvisioning,
                            enabled: input.enabled,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new SsoRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toRecord(row)
            })
        }

        update(
            id: string,
            input: UpdateSsoProviderInput
        ): ReturnType<SsoRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .update(ssoProviders)
                        .set({
                            ...(input.name === undefined
                                ? {}
                                : { name: input.name }),
                            ...(input.kind === undefined
                                ? {}
                                : { kind: input.kind }),
                            ...(input.discoveryUrl === undefined
                                ? {}
                                : { discoveryUrl: input.discoveryUrl }),
                            ...(input.authorizationUrl === undefined
                                ? {}
                                : { authorizationUrl: input.authorizationUrl }),
                            ...(input.tokenUrl === undefined
                                ? {}
                                : { tokenUrl: input.tokenUrl }),
                            ...(input.userInfoUrl === undefined
                                ? {}
                                : { userInfoUrl: input.userInfoUrl }),
                            ...(input.clientId === undefined
                                ? {}
                                : { clientId: input.clientId }),
                            ...(input.clientSecretSealed === undefined
                                ? {}
                                : {
                                      clientSecretSealed:
                                          input.clientSecretSealed,
                                  }),
                            ...(input.scopes === undefined
                                ? {}
                                : { scopes: input.scopes }),
                            ...(input.emailDomains === undefined
                                ? {}
                                : { emailDomains: input.emailDomains }),
                            ...(input.groupClaim === undefined
                                ? {}
                                : { groupClaim: input.groupClaim }),
                            ...(input.roleMappings === undefined
                                ? {}
                                : { roleMappings: input.roleMappings }),
                            ...(input.defaultRole === undefined
                                ? {}
                                : { defaultRole: input.defaultRole }),
                            ...(input.jitProvisioning === undefined
                                ? {}
                                : { jitProvisioning: input.jitProvisioning }),
                            ...(input.enabled === undefined
                                ? {}
                                : { enabled: input.enabled }),
                            updatedAt: new Date(),
                        })
                        .where(eq(ssoProviders.id, id))
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toRecord(row)
            })
        }

        remove(id: string): ReturnType<SsoRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .delete(ssoProviders)
                        .where(eq(ssoProviders.id, id))
                        .returning({ id: ssoProviders.id })
                )
                return rows.length > 0
            })
        }

        conflictingDomains(
            domains: readonly string[],
            excludeId: string | undefined
        ): ReturnType<SsoRepositoryShape['conflictingDomains']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const normalized = domains.map((domain) =>
                    domain.trim().toLowerCase().replace(/^@/, '')
                )
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(ssoProviders)
                        .where(
                            excludeId === undefined
                                ? eq(ssoProviders.enabled, true)
                                : and(
                                      ne(ssoProviders.id, excludeId),
                                      eq(ssoProviders.enabled, true)
                                  )
                        )
                        .orderBy(desc(ssoProviders.createdAt))
                )
                return rows
                    .map(toRecord)
                    .filter((provider) =>
                        normalized.length === 0
                            ? provider.emailDomains.length === 0
                            : provider.emailDomains.length === 0 ||
                              provider.emailDomains.some((domain) =>
                                  normalized.includes(
                                      domain
                                          .trim()
                                          .toLowerCase()
                                          .replace(/^@/, '')
                                  )
                              )
                    )
            })
        }
    }
}
