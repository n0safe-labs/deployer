/**
 * FEAT-051 — the node-wide cleanup policy in the existing `app_config` KV table.
 *
 * `app_config` is the platform's runtime-settings store (`key`, JSON `value`,
 * `updatedBy`), so no migration is needed: the policy is one key, shared by the
 * runtime processes that drive this platform, and survives restarts. A
 * malformed or absent row reads as the safe default (disabled), which is also
 * what a fresh install gets.
 */

import { eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'
import {
    dockerCleanupPolicySchema,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    PlatformDatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { normalizeCleanupPolicy } from './docker-cleanup.policy'

export const DOCKER_CLEANUP_POLICY_KEY = 'docker.cleanup.policy'
export const DOCKER_CLEANUP_POLICY_DESCRIPTION =
    'Node-wide Docker cleanup policy (FEAT-051)'

export type DockerCleanupPolicyStoreShape = {
    /** Never fails: an unreadable row is the disabled default, logged once per read. */
    readonly get: () => Effect.Effect<
        DockerCleanupPolicy,
        never,
        PlatformDatabasePort
    >
    readonly save: (
        policy: DockerCleanupPolicy,
        actorId: string | null
    ) => Effect.Effect<DockerCleanupPolicy, StorageFailure, PlatformDatabasePort>
}

export class DockerCleanupPolicyStore extends Context.Service<
    DockerCleanupPolicyStore,
    DockerCleanupPolicyStoreShape
>()('runtime/DockerCleanupPolicyStore') {
    static readonly live = class DockerCleanupPolicyStoreImpl implements DockerCleanupPolicyStoreShape {
        get(): ReturnType<DockerCleanupPolicyStoreShape['get']> {
            return Effect.gen(function* () {
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                const rows = Option.isSome(platformOption)
                    ? yield* platformOption.value
                          .getConfig(DOCKER_CLEANUP_POLICY_KEY)
                          .pipe(
                              Effect.map((row): { value: string }[] =>
                                  row === null ? [] : [{ value: row.value }]
                              ),
                              Effect.catch((error) =>
                                  Effect.logWarning(
                                      `Docker cleanup policy could not be read; using the disabled default: ${String(error)}`
                                  ).pipe(
                                      Effect.as([] as { value: string }[])
                                  )
                              )
                          )
                    : yield* Effect.gen(function* () {
                          const database = yield* PlatformDatabasePort
                          return yield* storage(database, (db) =>
                              db
                                  .select({ value: appConfig.value })
                                  .from(appConfig)
                                  .where(
                                      eq(
                                          appConfig.key,
                                          DOCKER_CLEANUP_POLICY_KEY
                                      )
                                  )
                                  .limit(1)
                          ).pipe(
                              Effect.catch((error: StorageFailure) =>
                                  Effect.logWarning(
                                      `Docker cleanup policy could not be read; using the disabled default: ${String(error)}`
                                  ).pipe(
                                      Effect.as([] as { value: string }[])
                                  )
                              )
                          )
                      })
                const raw = rows[0]?.value
                if (raw === undefined) return normalizeCleanupPolicy(null)
                const parsedJson = yield* Effect.try({
                    try: () => JSON.parse(raw) as unknown,
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Docker cleanup policy is not valid JSON; using the disabled default: ${String(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
                return normalizeCleanupPolicy(parsedJson)
            })
        }

        save(
            policy: DockerCleanupPolicy,
            actorId: string | null
        ): ReturnType<DockerCleanupPolicyStoreShape['save']> {
            return Effect.gen(function* () {
                const normalized = dockerCleanupPolicySchema.parse(policy)
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                if (Option.isSome(platformOption)) {
                    yield* platformOption.value
                        .upsertConfig({
                            key: DOCKER_CLEANUP_POLICY_KEY,
                            value: JSON.stringify(normalized),
                            description: DOCKER_CLEANUP_POLICY_DESCRIPTION,
                            updatedBy: actorId,
                        })
                        .pipe(
                            Effect.mapError((cause) => new StorageFailure({ cause }))
                        )
                    return normalized
                }
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(appConfig)
                        .values({
                            key: DOCKER_CLEANUP_POLICY_KEY,
                            value: JSON.stringify(normalized),
                            description: DOCKER_CLEANUP_POLICY_DESCRIPTION,
                            updatedBy: actorId,
                        })
                        .onConflictDoUpdate({
                            target: appConfig.key,
                            set: {
                                value: JSON.stringify(normalized),
                                description: DOCKER_CLEANUP_POLICY_DESCRIPTION,
                                updatedBy: actorId,
                                updatedAt: new Date(),
                            },
                        })
                ).pipe(Effect.asVoid)
                return normalized
            })
        }
    }
}
