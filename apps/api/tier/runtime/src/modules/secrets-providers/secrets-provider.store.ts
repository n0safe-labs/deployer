import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { appConfig } from '@deployer/nest-schema/global/platform/app-config'
import {
    secretsProviderKindLabel,
    type SecretsProviderConfig,
    type SecretsProviderKind,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'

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

type DbRequirements = RuntimeDb | RuntimeDatabasePort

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
    ) => Effect.Effect<StoredSecretsProviderRead, never, DbRequirements>
    readonly read: (
        kind: SecretsProviderKind
    ) => Effect.Effect<SecretsProviderConfigRead, never, DbRequirements>
    readonly save: (
        config: SecretsProviderConfig,
        actorId: string | null
    ) => Effect.Effect<SecretsProviderConfig, DbError, DbRequirements>
    readonly remove: (
        kind: SecretsProviderKind
    ) => Effect.Effect<void, DbError, DbRequirements>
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
                const database = yield* RuntimeDb
                const loaded = yield* database
                    .use(async (db) =>
                        db
                            .select({
                                value: appConfig.value,
                                updatedAt: appConfig.updatedAt,
                                updatedBy: appConfig.updatedBy,
                            })
                            .from(appConfig)
                            .where(eq(appConfig.key, key))
                            .limit(1)
                    )
                    .pipe(
                        Effect.map((rows) => ({ ok: true, rows }) as const),
                        Effect.catch((error: DbError) =>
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
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db
                        .insert(appConfig)
                        .values({
                            key: secretsProviderConfigKey(config.type),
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
                })
                return config
            })
        }

        remove(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProviderStoreShape['remove']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db
                        .delete(appConfig)
                        .where(
                            eq(appConfig.key, secretsProviderConfigKey(kind))
                        )
                })
            })
        }
    }
}
