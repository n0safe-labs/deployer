import {
    and,
    desc,
    eq,
    inArray,
    isNull,
    ne,
    notInArray,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    account,
    apikey,
    session,
    user,
} from '@deployer/schema/global/identity/auth'
import { authzEpoch } from '@deployer/schema/global/identity/authz-epoch'
import {
    ssoConfigState,
    ssoDomainVerifications,
    ssoProviderRuntimeState,
    ssoProviders,
    type SsoDomainVerificationRow,
    type SsoProviderRow,
    type SsoProviderRuntimeStateRow,
} from '@deployer/schema/global/identity/sso'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { SsoRepositoryFailure } from './sso.errors'

export type SsoProviderKind = 'oidc' | 'oauth2' | 'saml'

export type SsoProviderRecord = {
    readonly id: string
    readonly providerId: string
    readonly name: string
    readonly kind: SsoProviderKind
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
    readonly clientId: string | null
    readonly clientSecretSealed: string | null
    readonly metadataUrl: string | null
    readonly idpEntityId: string | null
    readonly idpSsoUrl: string | null
    readonly idpSloUrl: string | null
    readonly idpCertificatePem: string | null
    readonly idpCertificates: readonly string[]
    readonly spEntityId: string | null
    readonly nameIdFormat: string
    readonly attributeMapping: Readonly<Record<string, string>>
    readonly signRequests: boolean
    readonly spPrivateKeySealed: string | null
    readonly wantAssertionsSigned: boolean
    readonly wantResponseSigned: boolean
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

export type SsoDomainVerificationRecord = {
    readonly id: string
    readonly domain: string
    readonly providerId: string | null
    readonly verificationToken: string
    readonly recordName: string
    readonly status: 'pending' | 'verified' | 'failed'
    readonly attempts: number
    readonly lastError: string | null
    readonly lastCheckedAt: Date | null
    readonly verifiedAt: Date | null
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type SsoRuntimeStateRecord = {
    readonly id: string
    readonly runtimeId: string
    readonly service: string
    readonly nodeId: string | null
    readonly loadedRevision: number
    readonly loadedProviderIds: readonly string[]
    readonly status: 'loaded' | 'reloading' | 'failed' | 'pending_restart'
    readonly lastError: string | null
    readonly loadedAt: Date | null
    readonly updatedAt: Date
}

export type SsoRemoveResult = {
    readonly removed: boolean
    readonly deprovisionedUserIds: readonly string[]
}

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
        metadataUrl: row.metadataUrl,
        idpEntityId: row.idpEntityId,
        idpSsoUrl: row.idpSsoUrl,
        idpSloUrl: row.idpSloUrl,
        idpCertificatePem: row.idpCertificatePem,
        idpCertificates: row.idpCertificates,
        spEntityId: row.spEntityId,
        nameIdFormat: row.nameIdFormat,
        attributeMapping: row.attributeMapping,
        signRequests: row.signRequests,
        spPrivateKeySealed: row.spPrivateKeySealed,
        wantAssertionsSigned: row.wantAssertionsSigned,
        wantResponseSigned: row.wantResponseSigned,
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

function toDomainRecord(
    row: SsoDomainVerificationRow
): SsoDomainVerificationRecord {
    return {
        id: row.id,
        domain: row.domain,
        providerId: row.providerId,
        verificationToken: row.verificationToken,
        recordName: row.recordName,
        status: row.status,
        attempts: row.attempts,
        lastError: row.lastError,
        lastCheckedAt: row.lastCheckedAt,
        verifiedAt: row.verifiedAt,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRuntimeRecord(
    row: SsoProviderRuntimeStateRow
): SsoRuntimeStateRecord {
    return {
        id: row.id,
        runtimeId: row.runtimeId,
        service: row.service,
        nodeId: row.nodeId,
        loadedRevision: row.loadedRevision,
        loadedProviderIds: row.loadedProviderIds,
        status: row.status,
        lastError: row.lastError,
        loadedAt: row.loadedAt,
        updatedAt: row.updatedAt,
    }
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, SsoRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new SsoRepositoryFailure({ cause })
    )
}

type TxLike = Parameters<Parameters<DatabaseShape['db']['transaction']>[0]>[0]
type Insertable = Pick<DatabaseShape['db'], 'insert'>

async function bumpSsoRevision(db: Insertable): Promise<void> {
    await db
        .insert(ssoConfigState)
        .values({ id: 'platform', revision: 1 })
        .onConflictDoUpdate({
            target: ssoConfigState.id,
            set: {
                revision: sql`${ssoConfigState.revision} + 1`,
                updatedAt: new Date(),
            },
        })
}

async function bumpAuthzEpochInTx(db: Insertable): Promise<void> {
    await db
        .insert(authzEpoch)
        .values({ id: 'global', value: 1 })
        .onConflictDoUpdate({
            target: authzEpoch.id,
            set: {
                value: sql`${authzEpoch.value} + 1`,
                updatedAt: new Date(),
            },
        })
}

async function deprovisionLinkedAccounts(
    tx: TxLike,
    provider: {
        readonly providerId: string
        readonly roleMappings: readonly unknown[]
        readonly defaultRole: string | null
    }
): Promise<string[]> {
    const linked = await tx
        .select({ userId: account.userId })
        .from(account)
        .where(eq(account.providerId, provider.providerId))
    const userIds = [...new Set(linked.map((row) => row.userId))]
    if (userIds.length === 0) return []
    await tx.delete(session).where(inArray(session.userId, userIds))
    await tx.delete(apikey).where(inArray(apikey.referenceId, userIds))
    const hasRoleAuthority =
        provider.roleMappings.length > 0 || provider.defaultRole !== null
    if (hasRoleAuthority) {
        const demoted = await tx
            .update(user)
            .set({ role: 'user', updatedAt: new Date() })
            .where(and(inArray(user.id, userIds), ne(user.role, 'user')))
            .returning({ id: user.id })
        if (demoted.length > 0) {
            await bumpAuthzEpochInTx(tx)
        }
    }
    return userIds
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
    ) => Effect.Effect<SsoRemoveResult, SsoRepositoryFailure, DatabasePort>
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

    // ── Domain ownership proofs ──────────────────────────────────────────────
    readonly listDomains: () => Effect.Effect<
        SsoDomainVerificationRecord[],
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly findDomainById: (
        id: string
    ) => Effect.Effect<
        SsoDomainVerificationRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly findDomainByDomain: (
        domain: string
    ) => Effect.Effect<
        SsoDomainVerificationRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly upsertDomainChallenge: (input: {
        readonly domain: string
        readonly verificationToken: string
        readonly recordName: string
        readonly createdBy: string | null
    }) => Effect.Effect<
        SsoDomainVerificationRecord,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly recordDomainCheck: (
        id: string,
        input: {
            readonly status: 'pending' | 'verified' | 'failed'
            readonly lastError: string | null
            readonly verifiedAt?: Date | null
        }
    ) => Effect.Effect<
        SsoDomainVerificationRecord | null,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly deleteDomain: (
        id: string
    ) => Effect.Effect<boolean, SsoRepositoryFailure, DatabasePort>
    readonly assignDomainOwners: (
        providerId: string,
        domains: readonly string[]
    ) => Effect.Effect<void, SsoRepositoryFailure, DatabasePort>

    // ── Runtime state / revision ─────────────────────────────────────────────
    readonly readConfigRevision: () => Effect.Effect<
        number,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly listRuntimeStates: () => Effect.Effect<
        SsoRuntimeStateRecord[],
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly upsertRuntimeState: (input: {
        readonly runtimeId: string
        readonly service: string
        readonly nodeId: string | null
        readonly loadedRevision: number
        readonly loadedProviderIds: readonly string[]
        readonly status: 'loaded' | 'reloading' | 'failed' | 'pending_restart'
        readonly lastError: string | null
        readonly loadedAt: Date | null
    }) => Effect.Effect<
        SsoRuntimeStateRecord,
        SsoRepositoryFailure,
        DatabasePort
    >
    readonly markRuntimePending: (input: {
        readonly runtimeId: string
        readonly service: string
        readonly nodeId?: string | null
        readonly lastError: string
    }) => Effect.Effect<
        SsoRuntimeStateRecord,
        SsoRepositoryFailure,
        DatabasePort
    >
}

/** The provider catalogue, domain proofs and runtime load state. */
export class SsoRepository extends Context.Service<
    SsoRepository,
    SsoRepositoryShape
>()('identity/SsoRepository') {
    static readonly live = class SsoRepositoryImpl implements SsoRepositoryShape {
        list(): ReturnType<SsoRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                const row = yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const rows = await tx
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
                                metadataUrl: input.metadataUrl,
                                idpEntityId: input.idpEntityId,
                                idpSsoUrl: input.idpSsoUrl,
                                idpSloUrl: input.idpSloUrl,
                                idpCertificatePem: input.idpCertificatePem,
                                idpCertificates: input.idpCertificates,
                                spEntityId: input.spEntityId,
                                nameIdFormat: input.nameIdFormat,
                                attributeMapping: input.attributeMapping,
                                signRequests: input.signRequests,
                                spPrivateKeySealed: input.spPrivateKeySealed,
                                wantAssertionsSigned:
                                    input.wantAssertionsSigned,
                                wantResponseSigned: input.wantResponseSigned,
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
                        await bumpSsoRevision(tx)
                        return rows[0]
                    })
                )
                if (row === undefined) {
                    throw new SsoRepositoryFailure({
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
                const { db } = yield* DatabasePort
                const updated = yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const existingRows = await tx
                            .select()
                            .from(ssoProviders)
                            .where(eq(ssoProviders.id, id))
                            .limit(1)
                        const existing = existingRows[0]
                        if (existing === undefined) return null
                        if (input.enabled === false && existing.enabled) {
                            await deprovisionLinkedAccounts(
                                tx,
                                toRecord(existing)
                            )
                        }
                        const rows = await tx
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
                                    : {
                                          authorizationUrl:
                                              input.authorizationUrl,
                                      }),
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
                                ...(input.metadataUrl === undefined
                                    ? {}
                                    : { metadataUrl: input.metadataUrl }),
                                ...(input.idpEntityId === undefined
                                    ? {}
                                    : { idpEntityId: input.idpEntityId }),
                                ...(input.idpSsoUrl === undefined
                                    ? {}
                                    : { idpSsoUrl: input.idpSsoUrl }),
                                ...(input.idpSloUrl === undefined
                                    ? {}
                                    : { idpSloUrl: input.idpSloUrl }),
                                ...(input.idpCertificatePem === undefined
                                    ? {}
                                    : {
                                          idpCertificatePem:
                                              input.idpCertificatePem,
                                      }),
                                ...(input.idpCertificates === undefined
                                    ? {}
                                    : {
                                          idpCertificates:
                                              input.idpCertificates,
                                      }),
                                ...(input.spEntityId === undefined
                                    ? {}
                                    : { spEntityId: input.spEntityId }),
                                ...(input.nameIdFormat === undefined
                                    ? {}
                                    : { nameIdFormat: input.nameIdFormat }),
                                ...(input.attributeMapping === undefined
                                    ? {}
                                    : {
                                          attributeMapping:
                                              input.attributeMapping,
                                      }),
                                ...(input.signRequests === undefined
                                    ? {}
                                    : { signRequests: input.signRequests }),
                                ...(input.spPrivateKeySealed === undefined
                                    ? {}
                                    : {
                                          spPrivateKeySealed:
                                              input.spPrivateKeySealed,
                                      }),
                                ...(input.wantAssertionsSigned === undefined
                                    ? {}
                                    : {
                                          wantAssertionsSigned:
                                              input.wantAssertionsSigned,
                                      }),
                                ...(input.wantResponseSigned === undefined
                                    ? {}
                                    : {
                                          wantResponseSigned:
                                              input.wantResponseSigned,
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
                                    : {
                                          jitProvisioning:
                                              input.jitProvisioning,
                                      }),
                                ...(input.enabled === undefined
                                    ? {}
                                    : { enabled: input.enabled }),
                                updatedAt: new Date(),
                            })
                            .where(eq(ssoProviders.id, id))
                            .returning()
                        await bumpSsoRevision(tx)
                        return rows[0]
                    })
                )
                return updated === undefined || updated === null
                    ? null
                    : toRecord(updated)
            })
        }

        remove(id: string): ReturnType<SsoRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const existingRows = await tx
                            .select()
                            .from(ssoProviders)
                            .where(eq(ssoProviders.id, id))
                            .limit(1)
                        const existing = existingRows[0]
                        if (existing === undefined) {
                            return {
                                removed: false,
                                deprovisionedUserIds: [],
                            }
                        }
                        const deprovisionedUserIds =
                            await deprovisionLinkedAccounts(
                                tx,
                                toRecord(existing)
                            )
                        await tx
                            .delete(ssoProviders)
                            .where(eq(ssoProviders.id, id))
                        await bumpSsoRevision(tx)
                        return {
                            removed: true,
                            deprovisionedUserIds,
                        }
                    })
                )
            })
        }

        conflictingDomains(
            domains: readonly string[],
            excludeId: string | undefined
        ): ReturnType<SsoRepositoryShape['conflictingDomains']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const normalized = domains.map((domain) =>
                    domain.trim().toLowerCase().replace(/^@/, '')
                )
                const rows = yield* attempt(() =>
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

        listDomains(): ReturnType<SsoRepositoryShape['listDomains']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(ssoDomainVerifications)
                        .orderBy(desc(ssoDomainVerifications.createdAt))
                )
                return rows.map(toDomainRecord)
            })
        }

        findDomainById(
            id: string
        ): ReturnType<SsoRepositoryShape['findDomainById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(ssoDomainVerifications)
                        .where(eq(ssoDomainVerifications.id, id))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toDomainRecord(row)
            })
        }

        findDomainByDomain(
            domain: string
        ): ReturnType<SsoRepositoryShape['findDomainByDomain']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(ssoDomainVerifications)
                        .where(eq(ssoDomainVerifications.domain, domain))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toDomainRecord(row)
            })
        }

        upsertDomainChallenge(input: {
            readonly domain: string
            readonly verificationToken: string
            readonly recordName: string
            readonly createdBy: string | null
        }): ReturnType<SsoRepositoryShape['upsertDomainChallenge']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const row = yield* attempt(async () => {
                    const rows = await db
                        .insert(ssoDomainVerifications)
                        .values({
                            domain: input.domain,
                            providerId: null,
                            verificationToken: input.verificationToken,
                            recordName: input.recordName,
                            status: 'pending',
                            attempts: 0,
                            lastError: null,
                            lastCheckedAt: null,
                            verifiedAt: null,
                            createdBy: input.createdBy,
                        })
                        .onConflictDoUpdate({
                            target: ssoDomainVerifications.domain,
                            set: {
                                verificationToken: input.verificationToken,
                                recordName: input.recordName,
                                status: 'pending',
                                attempts: 0,
                                lastError: null,
                                lastCheckedAt: null,
                                verifiedAt: null,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    return rows[0]
                })
                if (row === undefined) {
                    throw new SsoRepositoryFailure({
                        cause: 'domain challenge insert returned no row',
                    })
                }
                return toDomainRecord(row)
            })
        }

        recordDomainCheck(
            id: string,
            input: {
                readonly status: 'pending' | 'verified' | 'failed'
                readonly lastError: string | null
                readonly verifiedAt?: Date | null
            }
        ): ReturnType<SsoRepositoryShape['recordDomainCheck']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .update(ssoDomainVerifications)
                        .set({
                            status: input.status,
                            lastError: input.lastError,
                            attempts: sql`${ssoDomainVerifications.attempts} + 1`,
                            lastCheckedAt: new Date(),
                            ...(input.verifiedAt === undefined
                                ? {}
                                : { verifiedAt: input.verifiedAt }),
                            updatedAt: new Date(),
                        })
                        .where(eq(ssoDomainVerifications.id, id))
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toDomainRecord(row)
            })
        }

        deleteDomain(
            id: string
        ): ReturnType<SsoRepositoryShape['deleteDomain']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .delete(ssoDomainVerifications)
                        .where(eq(ssoDomainVerifications.id, id))
                        .returning({ id: ssoDomainVerifications.id })
                )
                return rows.length > 0
            })
        }

        assignDomainOwners(
            providerId: string,
            domains: readonly string[]
        ): ReturnType<SsoRepositoryShape['assignDomainOwners']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db.transaction(async (tx) => {
                        if (domains.length === 0) {
                            await tx
                                .update(ssoDomainVerifications)
                                .set({
                                    providerId: null,
                                    updatedAt: new Date(),
                                })
                                .where(
                                    eq(
                                        ssoDomainVerifications.providerId,
                                        providerId
                                    )
                                )
                            return
                        }
                        await tx
                            .update(ssoDomainVerifications)
                            .set({ providerId: null, updatedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        ssoDomainVerifications.providerId,
                                        providerId
                                    ),
                                    notInArray(ssoDomainVerifications.domain, [
                                        ...domains,
                                    ])
                                )
                            )
                        await tx
                            .update(ssoDomainVerifications)
                            .set({ providerId, updatedAt: new Date() })
                            .where(
                                and(
                                    inArray(ssoDomainVerifications.domain, [
                                        ...domains,
                                    ]),
                                    or(
                                        isNull(
                                            ssoDomainVerifications.providerId
                                        ),
                                        eq(
                                            ssoDomainVerifications.providerId,
                                            providerId
                                        )
                                    )
                                )
                            )
                    })
                )
            })
        }

        readConfigRevision(): ReturnType<
            SsoRepositoryShape['readConfigRevision']
        > {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select({ revision: ssoConfigState.revision })
                        .from(ssoConfigState)
                        .where(eq(ssoConfigState.id, 'platform'))
                        .limit(1)
                )
                return rows[0]?.revision ?? 0
            })
        }

        listRuntimeStates(): ReturnType<
            SsoRepositoryShape['listRuntimeStates']
        > {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(ssoProviderRuntimeState)
                        .orderBy(desc(ssoProviderRuntimeState.updatedAt))
                )
                return rows.map(toRuntimeRecord)
            })
        }

        upsertRuntimeState(input: {
            readonly runtimeId: string
            readonly service: string
            readonly nodeId: string | null
            readonly loadedRevision: number
            readonly loadedProviderIds: readonly string[]
            readonly status:
                'loaded' | 'reloading' | 'failed' | 'pending_restart'
            readonly lastError: string | null
            readonly loadedAt: Date | null
        }): ReturnType<SsoRepositoryShape['upsertRuntimeState']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const row = yield* attempt(async () => {
                    const rows = await db
                        .insert(ssoProviderRuntimeState)
                        .values({
                            runtimeId: input.runtimeId,
                            service: input.service,
                            nodeId: input.nodeId,
                            loadedRevision: input.loadedRevision,
                            loadedProviderIds: input.loadedProviderIds,
                            status: input.status,
                            lastError: input.lastError,
                            loadedAt: input.loadedAt,
                        })
                        .onConflictDoUpdate({
                            target: ssoProviderRuntimeState.runtimeId,
                            set: {
                                service: input.service,
                                nodeId: input.nodeId,
                                loadedRevision: input.loadedRevision,
                                loadedProviderIds: input.loadedProviderIds,
                                status: input.status,
                                lastError: input.lastError,
                                loadedAt: input.loadedAt,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    return rows[0]
                })
                if (row === undefined) {
                    throw new SsoRepositoryFailure({
                        cause: 'runtime state upsert returned no row',
                    })
                }
                return toRuntimeRecord(row)
            })
        }

        markRuntimePending(input: {
            readonly runtimeId: string
            readonly service: string
            readonly nodeId?: string | null
            readonly lastError: string
        }): ReturnType<SsoRepositoryShape['markRuntimePending']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const row = yield* attempt(async () => {
                    const rows = await db
                        .insert(ssoProviderRuntimeState)
                        .values({
                            runtimeId: input.runtimeId,
                            service: input.service,
                            nodeId: input.nodeId ?? null,
                            loadedRevision: 0,
                            loadedProviderIds: [],
                            status: 'pending_restart',
                            lastError: input.lastError,
                            loadedAt: null,
                        })
                        .onConflictDoUpdate({
                            target: ssoProviderRuntimeState.runtimeId,
                            set: {
                                status: 'pending_restart',
                                lastError: input.lastError,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    return rows[0]
                })
                if (row === undefined) {
                    throw new SsoRepositoryFailure({
                        cause: 'runtime pending state upsert returned no row',
                    })
                }
                return toRuntimeRecord(row)
            })
        }
    }
}
