import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { appConfig } from '@deployer/nest-schema/global/platform/app-config'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'

import {
    BUILD_SERVER_CONFIG_DESCRIPTION,
    BUILD_SERVER_CONFIG_KEY,
    buildServerProblem,
    openBuildServer,
    parseStoredBuildServer,
    sealBuildServer,
    type BuildServerConfigRead,
    type StoredBuildServerRead,
} from './build-server.model'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

/**
 * FEAT-044 — the one build-server document in `app_config`.
 *
 * Reads never throw: a missing row is the disabled default and a malformed row
 * is reported as invalid so the console can say why instead of pretending the
 * feature is off. The sealed read path is separate from the console path, so a
 * screen render never decrypts a certificate.
 */
export type BuildServerConfigStoreShape = {
    readonly readStored: () => Effect.Effect<
        StoredBuildServerRead,
        never,
        DbRequirements
    >
    readonly read: () => Effect.Effect<
        BuildServerConfigRead,
        never,
        DbRequirements
    >
    readonly save: (
        config: BuildServerConfig,
        actorId: string | null
    ) => Effect.Effect<BuildServerConfig, DbError, DbRequirements>
}

export class BuildServerConfigStore extends Context.Service<
    BuildServerConfigStore,
    BuildServerConfigStoreShape
>()('runtime/BuildServerConfigStore') {
    static readonly live = class BuildServerConfigStoreImpl implements BuildServerConfigStoreShape {
        readStored(): ReturnType<BuildServerConfigStoreShape['readStored']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const loaded = yield* database
                    .use(async (db) =>
                        db
                            .select({
                                value: appConfig.value,
                                updatedAt: appConfig.updatedAt,
                            })
                            .from(appConfig)
                            .where(eq(appConfig.key, BUILD_SERVER_CONFIG_KEY))
                            .limit(1)
                    )
                    .pipe(
                        Effect.map((rows) => ({ ok: true, rows }) as const),
                        Effect.catch((error: DbError) =>
                            Effect.logWarning(
                                `The build-server configuration could not be read: ${String(error)}`
                            ).pipe(
                                Effect.as({
                                    ok: false,
                                    reason: String(error),
                                } as const)
                            )
                        )
                    )
                if (!loaded.ok) {
                    return {
                        state: 'invalid',
                        reason: `The build-server configuration could not be read: ${loaded.reason}`,
                        updatedAt: null,
                    } as const
                }
                const row = loaded.rows[0]
                if (row === undefined) return { state: 'absent' } as const
                const stamp = iso(row.updatedAt)
                const stored = parseStoredBuildServer(row.value)
                if (stored === null) {
                    return {
                        state: 'invalid',
                        reason: 'The stored build-server configuration is not a valid document',
                        updatedAt: stamp,
                    } as const
                }
                return {
                    state: 'ready',
                    stored,
                    updatedAt: stamp,
                } as const
            })
        }

        read(): ReturnType<BuildServerConfigStoreShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const stored = yield* this.readStored()
                if (stored.state !== 'ready') return stored
                return yield* Effect.try({
                    try: () => openBuildServer(stored.stored),
                    catch: (cause) => {
                        const problem = buildServerProblem(cause)
                        return problem === ''
                            ? 'The sealed TLS material could not be opened'
                            : `The sealed TLS material could not be opened: ${problem}`
                    },
                }).pipe(
                    Effect.map(
                        (config) =>
                            ({
                                state: 'ready',
                                config,
                                stored: stored.stored,
                                updatedAt: stored.updatedAt,
                            }) as const
                    ),
                    Effect.catch((reason) =>
                        Effect.logWarning(
                            `The build-server configuration is unreadable: ${reason}`
                        ).pipe(
                            Effect.as({
                                state: 'invalid',
                                reason,
                                updatedAt: stored.updatedAt,
                            } as const)
                        )
                    )
                )
            })
        }

        save(
            config: BuildServerConfig,
            actorId: string | null
        ): ReturnType<BuildServerConfigStoreShape['save']> {
            return Effect.gen(function* () {
                const normalized = buildServerConfigSchema.parse(config)
                const stored = sealBuildServer(normalized)
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db
                        .insert(appConfig)
                        .values({
                            key: BUILD_SERVER_CONFIG_KEY,
                            value: JSON.stringify(stored),
                            description: BUILD_SERVER_CONFIG_DESCRIPTION,
                            updatedBy: actorId,
                        })
                        .onConflictDoUpdate({
                            target: appConfig.key,
                            set: {
                                value: JSON.stringify(stored),
                                description: BUILD_SERVER_CONFIG_DESCRIPTION,
                                updatedBy: actorId,
                                updatedAt: new Date(),
                            },
                        })
                })
                return normalized
            })
        }
    }
}
