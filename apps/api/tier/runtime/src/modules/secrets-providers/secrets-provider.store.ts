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
    secretsProviderKindLabel,
    type SecretsProviderConfig,
    type SecretsProviderKind,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    SECRETS_PROVIDER_CONFIG_DESCRIPTION,
    openSecretsProvider,
    parseStoredSecretsProvider,
    sealSecretsProvider,
    secretsProviderConfigKey,
    secretsProviderProblem,
    type SecretsProviderConfigRead,
    type StoredSecretsProviderRead,
} from './secrets-provider.model'

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

/**
 * FEAT-143 — one sealed provider document per kind in `app_config`.
 *
 * Reads never throw: a missing row is the unconfigured default and a malformed
 * row is reported as invalid so the console can say why instead of pretending
 * the provider is off. The sealed read path is separate from the console path,
 * so a screen render never decrypts a token.
 */
export type SecretsProviderStoreShape = {
    readonly readStored: (
        kind: SecretsProviderKind
    ) => Effect.Effect<StoredSecretsProviderRead, never, PlatformDatabasePort>
    readonly read: (
        kind: SecretsProviderKind
    ) => Effect.Effect<SecretsProviderConfigRead, never, PlatformDatabasePort>
    readonly save: (
        config: SecretsProviderConfig,
        actorId: string | null
    ) => Effect.Effect<SecretsProviderConfig, StorageFailure, PlatformDatabasePort>
    readonly remove: (
        kind: SecretsProviderKind
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
}

export class SecretsProviderStore extends Context.Service<
    SecretsProviderStore,
    SecretsProviderStoreShape
>()('runtime/SecretsProviderStore') {
    static readonly live = class SecretsProviderStoreImpl implements SecretsProviderStoreShape {
        readStored(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProviderStoreShape['readStored']> {
            return Effect.gen(function* () {
                const key = secretsProviderConfigKey(kind)
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                const loaded = yield* (Option.isSome(platformOption)
                    ? platformOption.value.getConfig(key).pipe(
                          Effect.map(
                              (row) =>
                                  ({
                                      ok: true,
                                      rows: row === null ? [] : [row],
                                  }) as const
                          ),
                          Effect.catch((error) =>
                              Effect.logWarning(
                                  `The ${secretsProviderKindLabel[kind]} provider configuration could not be read: ${String(error)}`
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
                              db
                                  .select({
                                      value: appConfig.value,
                                      updatedAt: appConfig.updatedAt,
                                      updatedBy: appConfig.updatedBy,
                                  })
                                  .from(appConfig)
                                  .where(eq(appConfig.key, key))
                                  .limit(1)
                          ).pipe(
                              Effect.map(
                                  (rows) => ({ ok: true, rows }) as const
                              ),
                              Effect.catch((error: StorageFailure) =>
                                  Effect.logWarning(
                                      `The ${secretsProviderKindLabel[kind]} provider configuration could not be read: ${String(error)}`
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
                        reason: `The ${secretsProviderKindLabel[kind]} provider configuration could not be read: ${loaded.reason}`,
                        updatedAt: null,
                    } as const
                }
                const row = loaded.rows[0]
                if (row === undefined) return { state: 'absent' } as const
                const stamp = iso(row.updatedAt)
                const stored = parseStoredSecretsProvider(row.value)
                if (stored === null) {
                    return {
                        state: 'invalid',
                        reason: `The stored ${secretsProviderKindLabel[kind]} provider configuration is not a valid document`,
                        updatedAt: stamp,
                    } as const
                }
                return {
                    state: 'ready',
                    stored,
                    updatedAt: stamp,
                    updatedBy: row.updatedBy ?? null,
                } as const
            })
        }

        read(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProviderStoreShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const stored = yield* this.readStored(kind)
                if (stored.state !== 'ready') return stored
                return yield* Effect.try({
                    try: () => openSecretsProvider(stored.stored),
                    catch: (cause) => {
                        const problem = secretsProviderProblem(cause)
                        return problem === ''
                            ? 'The sealed credentials could not be opened'
                            : `The sealed credentials could not be opened: ${problem}`
                    },
                }).pipe(
                    Effect.map(
                        (config) =>
                            ({
                                state: 'ready',
                                config,
                                stored: stored.stored,
                                updatedAt: stored.updatedAt,
                                updatedBy: stored.updatedBy,
                            }) as const
                    ),
                    Effect.catch((reason) =>
                        Effect.logWarning(
                            `The ${secretsProviderKindLabel[kind]} provider configuration is unreadable: ${reason}`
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
            config: SecretsProviderConfig,
            actorId: string | null
        ): ReturnType<SecretsProviderStoreShape['save']> {
            return Effect.gen(function* () {
                const stored = sealSecretsProvider(config)
                const key = secretsProviderConfigKey(config.type)
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                if (Option.isSome(platformOption)) {
                    yield* platformOption.value.upsertConfig({
                        key,
                        value: JSON.stringify(stored),
                        description: SECRETS_PROVIDER_CONFIG_DESCRIPTION,
                        updatedBy: actorId,
                    })
                    return config
                }
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(appConfig)
                        .values({
                            key,
                            value: JSON.stringify(stored),
                            description: SECRETS_PROVIDER_CONFIG_DESCRIPTION,
                            updatedBy: actorId,
                        })
                        .onConflictDoUpdate({
                            target: appConfig.key,
                            set: {
                                value: JSON.stringify(stored),
                                description:
                                    SECRETS_PROVIDER_CONFIG_DESCRIPTION,
                                updatedBy: actorId,
                                updatedAt: new Date(),
                            },
                        })
                )
                return config
            })
        }

        remove(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProviderStoreShape['remove']> {
            return Effect.gen(function* () {
                const key = secretsProviderConfigKey(kind)
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                if (Option.isSome(platformOption)) {
                    yield* platformOption.value.deleteConfig(key)
                    return
                }
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db.delete(appConfig).where(eq(appConfig.key, key))
                )
            })
        }
    }
}
