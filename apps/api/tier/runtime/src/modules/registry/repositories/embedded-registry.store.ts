import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    registries,
    type RegistryRow,
} from '@deployer/nest-schema/global/fleet/registries'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * The embedded registry's ONE credential row, in the registry credentials table Fleet already
 * owns.
 *
 * ── WHY THIS IS NOT A SECOND SECRET STORE ──────────────────────────────────
 * `registries.password` is the existing `encryptedText` column: the schema codec seals it with the
 * node's platform secret on write and opens it on read. `RegistryCredentials` already selects the
 * same table, so its `authForImage` resolves the embedded host the moment the row exists — no new
 * vault, no second codec, no copy of the secret.
 *
 * ── WHY THE HOST IS THE LOOKUP KEY ─────────────────────────────────────────
 * The row is identified by the image host a pull uses (`127.0.0.1:5000`), which is also the unique
 * index Fleet enforces. That makes the mapping from an image reference to this credential exact,
 * and leaves the row editable by the existing registry surface if an operator chooses to.
 */
export type EmbeddedRegistryCredential = {
    readonly id: string
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
}

export type EmbeddedRegistryStoreRequirements = RuntimeDb | RuntimeDatabasePort

export type EmbeddedRegistryStoreShape = {
    readonly findByHost: (
        host: string
    ) => Effect.Effect<
        EmbeddedRegistryCredential | null,
        RuntimeInvalid,
        EmbeddedRegistryStoreRequirements
    >
    readonly insert: (input: {
        readonly name: string
        readonly host: string
        readonly username: string
        readonly password: string
        readonly isActive: boolean
    }) => Effect.Effect<
        EmbeddedRegistryCredential,
        RuntimeInvalid,
        EmbeddedRegistryStoreRequirements
    >
    readonly update: (
        id: string,
        patch: {
            readonly username?: string
            readonly password?: string
            readonly isActive?: boolean
        }
    ) => Effect.Effect<
        EmbeddedRegistryCredential,
        RuntimeInvalid,
        EmbeddedRegistryStoreRequirements
    >
}

const toCredential = (
    row: Pick<RegistryRow, 'id' | 'host' | 'username' | 'password' | 'isActive'>
): EmbeddedRegistryCredential => ({
    id: row.id,
    host: row.host,
    username: row.username,
    password: row.password,
    isActive: row.isActive,
})

/**
 * The error deliberately names neither the SQL nor the values: a write failure must not become a
 * way to read the password out of an error envelope.
 */
function readFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The embedded registry credential could not be read or written.',
    })
}

function wrap<A>(
    effect: Effect.Effect<A, unknown, EmbeddedRegistryStoreRequirements>
): Effect.Effect<A, RuntimeInvalid, EmbeddedRegistryStoreRequirements> {
    return effect.pipe(Effect.mapError(() => readFailure()))
}

class EmbeddedRegistryStoreImpl implements EmbeddedRegistryStoreShape {
    findByHost(
        host: string
    ): ReturnType<EmbeddedRegistryStoreShape['findByHost']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(registries)
                        .where(eq(registries.host, host))
                        .limit(1)
                    return row === undefined ? null : toCredential(row)
                })
            })
        )
    }

    insert(
        input: Parameters<EmbeddedRegistryStoreShape['insert']>[0]
    ): ReturnType<EmbeddedRegistryStoreShape['insert']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .insert(registries)
                        .values({
                            id: randomUUID(),
                            name: input.name,
                            host: input.host,
                            username: input.username,
                            password: input.password,
                            isActive: input.isActive,
                        })
                        .returning()
                    if (row === undefined) throw readFailure()
                    return toCredential(row)
                })
            })
        )
    }

    update(
        id: string,
        patch: Parameters<EmbeddedRegistryStoreShape['update']>[1]
    ): ReturnType<EmbeddedRegistryStoreShape['update']> {
        return wrap(
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .update(registries)
                        .set({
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
                        .where(eq(registries.id, id))
                        .returning()
                    if (row === undefined) throw readFailure()
                    return toCredential(row)
                })
            })
        )
    }
}

export class EmbeddedRegistryStore extends Context.Service<
    EmbeddedRegistryStore,
    EmbeddedRegistryStoreShape
>()('runtime/EmbeddedRegistryStore') {
    static readonly live = EmbeddedRegistryStoreImpl
}
