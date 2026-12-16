import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    platformSecretAuditEvents,
    platformSecrets,
    platformSecretVersions,
    type PlatformSecretAuditAction,
    type PlatformSecretKind,
} from '@deployer/schema/global/runtime/platform-secret'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeConflict, RuntimeNotFound } from '../../core/runtime.errors'

import type {
    PlatformSecretRecord,
    PlatformSecretVersionRecord,
} from './platform-secret.model'

export type PlatformSecretListInput = {
    readonly organizationId: string
    readonly projectId?: string | undefined
    readonly environmentId?: string | undefined
    readonly kind?: PlatformSecretKind | undefined
    readonly limit: number
    readonly offset: number
}

export type PlatformSecretCreateRecordInput = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly key: string
    readonly kind: PlatformSecretKind
    readonly description: string | null
    readonly metadata: Record<string, unknown>
    readonly value: string
    readonly sizeBytes: number
    readonly actorId: string | null
}

export type PlatformSecretVersionInput = {
    readonly organizationId: string
    readonly secretId: string
    readonly value: string
    readonly sizeBytes: number
    readonly origin: 'rotate' | 'update'
    readonly actorId: string | null
    readonly description?: string | null | undefined
}

export type PlatformSecretRevealWrite = {
    readonly record: PlatformSecretRecord
    readonly version: PlatformSecretVersionRecord
    readonly value: string
    readonly revealedAt: Date
}

export type PlatformSecretAuditRecord = {
    readonly id: string
    readonly secretId: string | null
    readonly action: PlatformSecretAuditAction
    readonly version: number | null
    readonly actorId: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

const toRecord = (
    row: typeof platformSecrets.$inferSelect
): PlatformSecretRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId ?? null,
    environmentId: row.environmentId ?? null,
    key: row.key,
    kind: row.kind,
    description: row.description ?? null,
    currentVersion: row.currentVersion,
    metadata: row.metadata,
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rowVersion: row.rowVersion,
})

const versionColumns = {
    id: platformSecretVersions.id,
    secretId: platformSecretVersions.secretId,
    version: platformSecretVersions.version,
    kind: platformSecretVersions.kind,
    sizeBytes: platformSecretVersions.sizeBytes,
    origin: platformSecretVersions.origin,
    metadata: platformSecretVersions.metadata,
    createdBy: platformSecretVersions.createdBy,
    createdAt: platformSecretVersions.createdAt,
} as const

type VersionRow = {
    readonly id: string
    readonly secretId: string
    readonly version: number
    readonly kind: PlatformSecretKind
    readonly sizeBytes: number
    readonly origin: 'create' | 'update' | 'rotate'
    readonly metadata: Record<string, unknown>
    readonly createdBy: string | null
    readonly createdAt: Date
}

const toVersion = (row: VersionRow): PlatformSecretVersionRecord => ({
    id: row.id,
    secretId: row.secretId,
    version: row.version,
    kind: row.kind,
    sizeBytes: row.sizeBytes,
    origin: row.origin,
    metadata: row.metadata,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt,
})

export type PlatformSecretStoreDb = RuntimeDb | RuntimeDatabasePort

export type PlatformSecretStoreShape = {
    readonly list: (input: PlatformSecretListInput) => Effect.Effect<
        {
            readonly data: readonly PlatformSecretRecord[]
            readonly total: number
        },
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly findById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        PlatformSecretRecord | null,
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly findByScopeKey: (input: {
        readonly organizationId: string
        readonly projectId: string | null
        readonly environmentId: string | null
        readonly key: string
    }) => Effect.Effect<
        PlatformSecretRecord | null,
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly create: (
        input: PlatformSecretCreateRecordInput
    ) => Effect.Effect<
        PlatformSecretRecord,
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly updateDescription: (input: {
        readonly id: string
        readonly organizationId: string
        readonly description: string | null
        readonly actorId: string | null
    }) => Effect.Effect<
        PlatformSecretRecord | null,
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly addVersion: (input: PlatformSecretVersionInput) => Effect.Effect<
        {
            readonly record: PlatformSecretRecord
            readonly version: PlatformSecretVersionRecord
        },
        RuntimeConflict | RuntimeNotFound,
        PlatformSecretStoreDb
    >
    readonly reveal: (input: {
        readonly id: string
        readonly organizationId: string
        readonly actorId: string | null
        readonly now: Date
    }) => Effect.Effect<
        PlatformSecretRevealWrite | null,
        RuntimeConflict | RuntimeNotFound,
        PlatformSecretStoreDb
    >
    readonly listVersions: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        readonly PlatformSecretVersionRecord[] | null,
        RuntimeConflict,
        PlatformSecretStoreDb
    >
    readonly remove: (input: {
        readonly id: string
        readonly organizationId: string
        readonly actorId: string | null
    }) => Effect.Effect<boolean, RuntimeConflict, PlatformSecretStoreDb>
    readonly listAudit: (
        secretId: string,
        organizationId: string
    ) => Effect.Effect<
        readonly PlatformSecretAuditRecord[],
        RuntimeConflict,
        PlatformSecretStoreDb
    >
}

const wrap = <A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> =>
    effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${
                        cause instanceof Error ? cause.message : String(cause)
                    }`,
                })
            )
        )
    )

const scopeCondition = (input: {
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly key: string
}) =>
    and(
        eq(platformSecrets.organizationId, input.organizationId),
        input.projectId === null
            ? isNull(platformSecrets.projectId)
            : eq(platformSecrets.projectId, input.projectId),
        input.environmentId === null
            ? isNull(platformSecrets.environmentId)
            : eq(platformSecrets.environmentId, input.environmentId),
        eq(platformSecrets.key, input.key)
    )

export class PlatformSecretStore extends Context.Service<
    PlatformSecretStore,
    PlatformSecretStoreShape
>()('runtime/PlatformSecretStore') {
    static readonly live = class PlatformSecretStoreImpl implements PlatformSecretStoreShape {
        list(
            input: PlatformSecretListInput
        ): ReturnType<PlatformSecretStoreShape['list']> {
            return wrap(
                'Failed to list platform secrets',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const where = and(
                            eq(
                                platformSecrets.organizationId,
                                input.organizationId
                            ),
                            ...(input.projectId === undefined
                                ? []
                                : [
                                      eq(
                                          platformSecrets.projectId,
                                          input.projectId
                                      ),
                                  ]),
                            ...(input.environmentId === undefined
                                ? []
                                : [
                                      eq(
                                          platformSecrets.environmentId,
                                          input.environmentId
                                      ),
                                  ]),
                            ...(input.kind === undefined
                                ? []
                                : [eq(platformSecrets.kind, input.kind)])
                        )
                        const rows = await db
                            .select()
                            .from(platformSecrets)
                            .where(where)
                            .orderBy(
                                asc(platformSecrets.key),
                                desc(platformSecrets.createdAt)
                            )
                            .limit(input.limit)
                            .offset(input.offset)
                        const [counted] = await db
                            .select({
                                total: sql<number>`count(*)::int`,
                            })
                            .from(platformSecrets)
                            .where(where)
                        return {
                            data: rows.map(toRecord),
                            total: counted?.total ?? 0,
                        }
                    })
                })
            )
        }

        findById(
            id: string,
            organizationId: string
        ): ReturnType<PlatformSecretStoreShape['findById']> {
            return wrap(
                'Failed to read the platform secret',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .select()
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
                        return row === undefined ? null : toRecord(row)
                    })
                })
            )
        }

        findByScopeKey(
            input: Parameters<PlatformSecretStoreShape['findByScopeKey']>[0]
        ): ReturnType<PlatformSecretStoreShape['findByScopeKey']> {
            return wrap(
                'Failed to read the platform secret',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(platformSecrets)
                            .where(scopeCondition(input))
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                })
            )
        }

        create(
            input: PlatformSecretCreateRecordInput
        ): ReturnType<PlatformSecretStoreShape['create']> {
            return wrap(
                'Failed to create the platform secret',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) =>
                        db.transaction(async (tx) => {
                            const [secret] = await tx
                                .insert(platformSecrets)
                                .values({
                                    organizationId: input.organizationId,
                                    projectId: input.projectId,
                                    environmentId: input.environmentId,
                                    key: input.key,
                                    kind: input.kind,
                                    description: input.description,
                                    currentVersion: 1,
                                    metadata: input.metadata,
                                    createdBy: input.actorId,
                                    updatedBy: input.actorId,
                                })
                                .returning()
                            if (secret === undefined)
                                throw new Error('insert returned no row')
                            await tx.insert(platformSecretVersions).values({
                                secretId: secret.id,
                                version: 1,
                                kind: input.kind,
                                valueCiphertext: input.value,
                                sizeBytes: input.sizeBytes,
                                origin: 'create',
                                createdBy: input.actorId,
                            })
                            await tx.insert(platformSecretAuditEvents).values({
                                secretId: secret.id,
                                organizationId: input.organizationId,
                                action: 'created',
                                version: 1,
                                actorId: input.actorId,
                                detail: {
                                    key: input.key,
                                    kind: input.kind,
                                },
                            })
                            return toRecord(secret)
                        })
                    )
                })
            )
        }

        updateDescription(
            input: Parameters<PlatformSecretStoreShape['updateDescription']>[0]
        ): ReturnType<PlatformSecretStoreShape['updateDescription']> {
            return wrap(
                'Failed to update the platform secret',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) =>
                        db.transaction(async (tx) => {
                            const [row] = await tx
                                .update(platformSecrets)
                                .set({
                                    description: input.description,
                                    updatedBy: input.actorId,
                                    updatedAt: new Date(),
                                    rowVersion: sql`${platformSecrets.rowVersion} + 1`,
                                })
                                .where(
                                    and(
                                        eq(platformSecrets.id, input.id),
                                        eq(
                                            platformSecrets.organizationId,
                                            input.organizationId
                                        )
                                    )
                                )
                                .returning()
                            if (row === undefined) return null
                            await tx.insert(platformSecretAuditEvents).values({
                                secretId: row.id,
                                organizationId: input.organizationId,
                                action: 'updated',
                                version: row.currentVersion,
                                actorId: input.actorId,
                                detail: { fields: ['description'] },
                            })
                            return toRecord(row)
                        })
                    )
                })
            )
        }

        addVersion(
            input: PlatformSecretVersionInput
        ): ReturnType<PlatformSecretStoreShape['addVersion']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const result = yield* database
                    .use(async (db) =>
                        db.transaction(async (tx) => {
                            const [current] = await tx
                                .select()
                                .from(platformSecrets)
                                .where(
                                    and(
                                        eq(platformSecrets.id, input.secretId),
                                        eq(
                                            platformSecrets.organizationId,
                                            input.organizationId
                                        )
                                    )
                                )
                                .for('update')
                            if (current === undefined) return null
                            const nextVersion = current.currentVersion + 1
                            const [updated] = await tx
                                .update(platformSecrets)
                                .set({
                                    currentVersion: nextVersion,
                                    ...(input.description === undefined
                                        ? {}
                                        : { description: input.description }),
                                    updatedBy: input.actorId,
                                    updatedAt: new Date(),
                                    rowVersion: sql`${platformSecrets.rowVersion} + 1`,
                                })
                                .where(eq(platformSecrets.id, current.id))
                                .returning()
                            if (updated === undefined)
                                throw new Error(
                                    'version update returned no row'
                                )
                            const [version] = await tx
                                .insert(platformSecretVersions)
                                .values({
                                    secretId: current.id,
                                    version: nextVersion,
                                    kind: current.kind,
                                    valueCiphertext: input.value,
                                    sizeBytes: input.sizeBytes,
                                    origin: input.origin,
                                    createdBy: input.actorId,
                                })
                                .returning(versionColumns)
                            if (version === undefined)
                                throw new Error(
                                    'version insert returned no row'
                                )
                            await tx.insert(platformSecretAuditEvents).values({
                                secretId: current.id,
                                organizationId: input.organizationId,
                                action:
                                    input.origin === 'update'
                                        ? 'updated'
                                        : 'rotated',
                                version: nextVersion,
                                actorId: input.actorId,
                                detail: { kind: current.kind },
                            })
                            return {
                                record: toRecord(updated),
                                version: toVersion(version),
                            }
                        })
                    )
                    .pipe(
                        Effect.map((value) => ({ ok: true, value }) as const),
                        Effect.catch((cause) =>
                            Effect.succeed({ ok: false, cause } as const)
                        )
                    )
                if (!result.ok) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Failed to write a new secret version: ${
                                result.cause instanceof Error
                                    ? result.cause.message
                                    : String(result.cause)
                            }`,
                        })
                    )
                }
                if (result.value === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${input.secretId}" was not found`,
                        })
                    )
                }
                return result.value
            })
        }

        reveal(
            input: Parameters<PlatformSecretStoreShape['reveal']>[0]
        ): ReturnType<PlatformSecretStoreShape['reveal']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const result = yield* database
                    .use(async (db) =>
                        db.transaction(async (tx) => {
                            const [secret] = await tx
                                .select()
                                .from(platformSecrets)
                                .where(
                                    and(
                                        eq(platformSecrets.id, input.id),
                                        eq(
                                            platformSecrets.organizationId,
                                            input.organizationId
                                        )
                                    )
                                )
                                .limit(1)
                            if (secret === undefined) return null
                            const [version] = await tx
                                .select({
                                    ...versionColumns,
                                    valueCiphertext:
                                        platformSecretVersions.valueCiphertext,
                                })
                                .from(platformSecretVersions)
                                .where(
                                    and(
                                        eq(
                                            platformSecretVersions.secretId,
                                            secret.id
                                        ),
                                        eq(
                                            platformSecretVersions.version,
                                            secret.currentVersion
                                        )
                                    )
                                )
                                .limit(1)
                            if (version === undefined) return null
                            await tx.insert(platformSecretAuditEvents).values({
                                secretId: secret.id,
                                organizationId: input.organizationId,
                                action: 'revealed',
                                version: version.version,
                                actorId: input.actorId,
                                detail: { kind: secret.kind },
                            })
                            const { valueCiphertext, ...versionMeta } = version
                            return {
                                record: toRecord(secret),
                                version: toVersion(versionMeta),
                                value: valueCiphertext,
                                revealedAt: input.now,
                            }
                        })
                    )
                    .pipe(
                        Effect.map((value) => ({ ok: true, value }) as const),
                        Effect.catch((cause) =>
                            Effect.succeed({ ok: false, cause } as const)
                        )
                    )
                if (!result.ok) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Failed to reveal the platform secret: ${
                                result.cause instanceof Error
                                    ? result.cause.message
                                    : String(result.cause)
                            }`,
                        })
                    )
                }
                return result.value
            })
        }

        listVersions(
            id: string,
            organizationId: string
        ): ReturnType<PlatformSecretStoreShape['listVersions']> {
            return wrap(
                'Failed to read the platform secret history',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [secret] = await db
                            .select({ id: platformSecrets.id })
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
                        if (secret === undefined) return null
                        const rows = await db
                            .select(versionColumns)
                            .from(platformSecretVersions)
                            .where(eq(platformSecretVersions.secretId, id))
                            .orderBy(desc(platformSecretVersions.version))
                        return rows.map(toVersion)
                    })
                })
            )
        }

        remove(
            input: Parameters<PlatformSecretStoreShape['remove']>[0]
        ): ReturnType<PlatformSecretStoreShape['remove']> {
            return wrap(
                'Failed to delete the platform secret',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) =>
                        db.transaction(async (tx) => {
                            const [existing] = await tx
                                .select({
                                    id: platformSecrets.id,
                                    key: platformSecrets.key,
                                    currentVersion:
                                        platformSecrets.currentVersion,
                                })
                                .from(platformSecrets)
                                .where(
                                    and(
                                        eq(platformSecrets.id, input.id),
                                        eq(
                                            platformSecrets.organizationId,
                                            input.organizationId
                                        )
                                    )
                                )
                                .limit(1)
                            if (existing === undefined) return false
                            await tx.insert(platformSecretAuditEvents).values({
                                secretId: existing.id,
                                organizationId: input.organizationId,
                                action: 'deleted',
                                version: existing.currentVersion,
                                actorId: input.actorId,
                                detail: { key: existing.key },
                            })
                            await tx
                                .delete(platformSecrets)
                                .where(eq(platformSecrets.id, existing.id))
                            return true
                        })
                    )
                })
            )
        }

        listAudit(
            secretId: string,
            organizationId: string
        ): ReturnType<PlatformSecretStoreShape['listAudit']> {
            return wrap(
                'Failed to read the platform secret audit trail',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(platformSecretAuditEvents)
                            .where(
                                and(
                                    eq(
                                        platformSecretAuditEvents.secretId,
                                        secretId
                                    ),
                                    eq(
                                        platformSecretAuditEvents.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .orderBy(asc(platformSecretAuditEvents.createdAt))
                        return rows.map((row) => ({
                            id: row.id,
                            secretId: row.secretId ?? null,
                            action: row.action,
                            version: row.version ?? null,
                            actorId: row.actorId ?? null,
                            detail: row.detail,
                            createdAt: row.createdAt,
                        }))
                    })
                })
            )
        }
    }
}
