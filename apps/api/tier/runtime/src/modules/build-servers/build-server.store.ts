import { eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'
import {
    PlatformDatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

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
        PlatformDatabasePort
    >
    readonly read: () => Effect.Effect<
        BuildServerConfigRead,
        never,
        PlatformDatabasePort
    >
    readonly save: (
        config: BuildServerConfig,
        actorId: string | null
    ) => Effect.Effect<BuildServerConfig, StorageFailure, PlatformDatabasePort>
}

export class BuildServerConfigStore extends Context.Service<
    BuildServerConfigStore,
    BuildServerConfigStoreShape
>()('runtime/BuildServerConfigStore') {
    static readonly live = class BuildServerConfigStoreImpl implements BuildServerConfigStoreShape {
        readStored(): ReturnType<BuildServerConfigStoreShape['readStored']> {
            return Effect.gen(function* () {
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                const loaded = yield* (Option.isSome(platformOption)
                    ? platformOption.value
                          .getConfig(BUILD_SERVER_CONFIG_KEY)
                          .pipe(
                              Effect.map(
                                  (row) =>
                                      ({
                                          ok: true,
                                          rows: row === null ? [] : [row],
                                      }) as const
                              ),
                              Effect.catch((error) =>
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
                    : Effect.gen(function* () {
                          const database = yield* PlatformDatabasePort
                          return yield* storage(database, (db) =>
                              Effect.gen(function* () {
                                  const rows = yield* db
                                      .select({
                                          value: appConfig.value,
                                          updatedAt: appConfig.updatedAt,
                                      })
                                      .from(appConfig)
                                      .where(
                                          eq(
                                              appConfig.key,
                                              BUILD_SERVER_CONFIG_KEY
                                          )
                                      )
                                      .limit(1)
                                  return { ok: true, rows } as const
                              })
                          ).pipe(
                              Effect.catch((error: StorageFailure) =>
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
                      }))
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
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                if (Option.isSome(platformOption)) {
                    yield* platformOption.value.upsertConfig({
                        key: BUILD_SERVER_CONFIG_KEY,
                        value: JSON.stringify(stored),
                        description: BUILD_SERVER_CONFIG_DESCRIPTION,
                        updatedBy: actorId,
                    })
                    return normalized
                }
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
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
                )
                return normalized
            })
        }
    }
}
