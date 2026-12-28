import { and, asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projectRegistryCredentials,
    type ProjectRegistryCredentialRow,
} from '@deployer/schema/global/runtime/project-registry-credential'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * The sealed store for per-project registry credentials.
 *
 * The password is a plain string here because the `encryptedText` column codec
 * has already sealed it on write / opened it on read: this layer never sees the
 * envelope and never logs a value. It is the only layer that carries the secret
 * through memory, and exactly two consumers use it — the OCI client (for the
 * `Authorization` header) and the credential read model (which drops it).
 */
export type ProjectRegistryCredentialRecord = {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
    readonly lastUsedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ProjectRegistryCredentialStoreRequirements = DatabasePort

export type ProjectRegistryCredentialStoreShape = {
    readonly list: (
        projectId: string
    ) => Effect.Effect<
        readonly ProjectRegistryCredentialRecord[],
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly findById: (
        projectId: string,
        id: string
    ) => Effect.Effect<
        ProjectRegistryCredentialRecord | null,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly findByHost: (
        projectId: string,
        host: string
    ) => Effect.Effect<
        ProjectRegistryCredentialRecord | null,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly insert: (input: {
        readonly projectId: string
        readonly name: string
        readonly host: string
        readonly username: string
        readonly password: string
        readonly isActive: boolean
    }) => Effect.Effect<
        ProjectRegistryCredentialRecord,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly update: (
        id: string,
        patch: {
            readonly name?: string
            readonly host?: string
            readonly username?: string
            readonly password?: string
            readonly isActive?: boolean
        }
    ) => Effect.Effect<
        ProjectRegistryCredentialRecord,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly remove: (
        projectId: string,
        id: string
    ) => Effect.Effect<
        boolean,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
    readonly markUsed: (
        id: string
    ) => Effect.Effect<
        void,
        RuntimeInvalid,
        ProjectRegistryCredentialStoreRequirements
    >
}

const toRecord = (
    row: ProjectRegistryCredentialRow
): ProjectRegistryCredentialRecord => ({
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    host: row.host,
    username: row.username,
    password: row.password,
    isActive: row.isActive,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

/**
 * A read/write failure names neither the SQL nor the values: an error envelope
 * must not become a second way to read the password.
 */
function credentialFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The project registry credential could not be read or written.',
    })
}

function wrap<A>(
    effect: Effect.Effect<
        A,
        unknown,
        ProjectRegistryCredentialStoreRequirements
    >
): Effect.Effect<
    A,
    RuntimeInvalid,
    ProjectRegistryCredentialStoreRequirements
> {
    return effect.pipe(Effect.mapError(() => credentialFailure()))
}

class ProjectRegistryCredentialStoreImpl implements ProjectRegistryCredentialStoreShape {
    list(
        projectId: string
    ): ReturnType<ProjectRegistryCredentialStoreShape['list']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(projectRegistryCredentials)
                            .where(
                                eq(
                                    projectRegistryCredentials.projectId,
                                    projectId
                                )
                            )
                            .orderBy(
                                asc(projectRegistryCredentials.createdAt),
                                asc(projectRegistryCredentials.id)
                            )
                        return rows.map(toRecord)
                    })
                )
            })
        )
    }

    findById(
        projectId: string,
        id: string
    ): ReturnType<ProjectRegistryCredentialStoreShape['findById']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(projectRegistryCredentials)
                            .where(
                                and(
                                    eq(
                                        projectRegistryCredentials.projectId,
                                        projectId
                                    ),
                                    eq(projectRegistryCredentials.id, id)
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        )
    }

    findByHost(
        projectId: string,
        host: string
    ): ReturnType<ProjectRegistryCredentialStoreShape['findByHost']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(projectRegistryCredentials)
                            .where(
                                and(
                                    eq(
                                        projectRegistryCredentials.projectId,
                                        projectId
                                    ),
                                    eq(projectRegistryCredentials.host, host)
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        )
    }

    insert(
        input: Parameters<ProjectRegistryCredentialStoreShape['insert']>[0]
    ): ReturnType<ProjectRegistryCredentialStoreShape['insert']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(projectRegistryCredentials)
                            .values({
                                projectId: input.projectId,
                                name: input.name,
                                host: input.host,
                                username: input.username,
                                password: input.password,
                                isActive: input.isActive,
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            return yield* Effect.fail(credentialFailure())
                        }
                        return toRecord(row)
                    })
                )
            })
        )
    }

    update(
        id: string,
        patch: Parameters<ProjectRegistryCredentialStoreShape['update']>[1]
    ): ReturnType<ProjectRegistryCredentialStoreShape['update']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(projectRegistryCredentials)
                            .set({
                                ...(patch.name === undefined
                                    ? {}
                                    : { name: patch.name }),
                                ...(patch.host === undefined
                                    ? {}
                                    : { host: patch.host }),
                                ...(patch.username === undefined
                                    ? {}
                                    : { username: patch.username }),
                                ...(patch.password === undefined
                                    ? {}
                                    : { password: patch.password }),
                                ...(patch.isActive === undefined
                                    ? {}
                                    : { isActive: patch.isActive }),
                                updatedAt: new Date(),
                            })
                            .where(eq(projectRegistryCredentials.id, id))
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            return yield* Effect.fail(credentialFailure())
                        }
                        return toRecord(row)
                    })
                )
            })
        )
    }

    remove(
        projectId: string,
        id: string
    ): ReturnType<ProjectRegistryCredentialStoreShape['remove']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(projectRegistryCredentials)
                            .where(
                                and(
                                    eq(
                                        projectRegistryCredentials.projectId,
                                        projectId
                                    ),
                                    eq(projectRegistryCredentials.id, id)
                                )
                            )
                            .returning({
                                id: projectRegistryCredentials.id,
                            })
                        return rows.length > 0
                    })
                )
            })
        )
    }

    markUsed(
        id: string
    ): ReturnType<ProjectRegistryCredentialStoreShape['markUsed']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
                            .update(projectRegistryCredentials)
                            .set({
                                lastUsedAt: new Date(),
                                updatedAt: new Date(),
                            })
                            .where(eq(projectRegistryCredentials.id, id))
                    })
                )
            })
        )
    }
}

export class ProjectRegistryCredentialStore extends Context.Service<
    ProjectRegistryCredentialStore,
    ProjectRegistryCredentialStoreShape
>()('runtime/ProjectRegistryCredentialStore') {
    static readonly live = ProjectRegistryCredentialStoreImpl
}
