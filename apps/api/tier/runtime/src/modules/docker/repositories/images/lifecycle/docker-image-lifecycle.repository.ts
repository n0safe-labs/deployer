import { eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dockerImageSecurityLifecycle } from '@deployer/schema/global/runtime/docker-security-scan'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { tolerateMissingScanTable } from '../security/tolerate-missing-scan-table/tolerate-missing-scan-table'

import { planAliveLifecycle } from './image-lifecycle-plan'

export type AliveLifecycle = {
    readonly imageGeneration: number
    readonly revived: boolean
    /** The lifecycle event the change calls for, or `null` when nothing changed. */
    readonly event: 'image_created' | 'image_revived' | null
}

export type DockerImageLifecycleRepositoryShape = {
    /** Mark the image alive: create its row, revive a deleted one into a new generation, or refresh `lastSeenAt`. */
    readonly ensureAlive: (
        identifier: string
    ) => Effect.Effect<AliveLifecycle, StorageFailure, DatabasePort>
    /** Identifiers of every image currently marked alive. */
    readonly listAlive: () => Effect.Effect<string[], StorageFailure, DatabasePort>
    /** Mark these identifiers deleted. */
    readonly markDeleted: (
        identifiers: readonly string[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

/** The scan lifecycle of images: a constant that reads the database from the Effect context when a method runs. */
export class DockerImageLifecycleRepository extends Context.Service<
    DockerImageLifecycleRepository,
    DockerImageLifecycleRepositoryShape
>()('runtime/DockerImageLifecycleRepository') {
    static readonly live = class DockerImageLifecycleRepositoryImpl implements DockerImageLifecycleRepositoryShape {
        ensureAlive = (identifier: string) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const existingRows = yield* storage(database, (db) =>
                    db
                        .select({
                            currentGeneration:
                                dockerImageSecurityLifecycle.currentGeneration,
                            lifecycleState:
                                dockerImageSecurityLifecycle.lifecycleState,
                        })
                        .from(dockerImageSecurityLifecycle)
                        .where(
                            eq(
                                dockerImageSecurityLifecycle.imageIdentifierNormalized,
                                identifier
                            )
                        )
                        .limit(1)
                )
                const existing = existingRows[0] ?? null
                const plan = planAliveLifecycle(existing)

                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        if (plan.action === 'create') {
                            yield* db
                                .insert(dockerImageSecurityLifecycle)
                                .values({
                                    imageIdentifierNormalized: identifier,
                                    currentGeneration: 1,
                                    lifecycleState: 'alive',
                                    firstSeenAt: now,
                                    lastSeenAt: now,
                                    deletedAt: null,
                                    revivedAt: null,
                                    createdAt: now,
                                    updatedAt: now,
                                })
                            return
                        }
                        yield* db
                            .update(dockerImageSecurityLifecycle)
                            .set(
                                plan.action === 'revive'
                                    ? {
                                          currentGeneration: plan.generation,
                                          lifecycleState: 'alive',
                                          lastSeenAt: now,
                                          deletedAt: null,
                                          revivedAt: now,
                                          updatedAt: now,
                                      }
                                    : {
                                          lifecycleState: 'alive',
                                          lastSeenAt: now,
                                          updatedAt: now,
                                      }
                            )
                            .where(
                                eq(
                                    dockerImageSecurityLifecycle.imageIdentifierNormalized,
                                    identifier
                                )
                            )
                    })
                )

                return {
                    imageGeneration: plan.generation,
                    revived: plan.action === 'revive',
                    event: plan.event,
                }
            })

        listAlive = () =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            imageIdentifierNormalized:
                                dockerImageSecurityLifecycle.imageIdentifierNormalized,
                        })
                        .from(dockerImageSecurityLifecycle)
                        .where(
                            eq(
                                dockerImageSecurityLifecycle.lifecycleState,
                                'alive'
                            )
                        )
                )
                return rows.map((row) => row.imageIdentifierNormalized)
            }).pipe(tolerateMissingScanTable([] as string[]))

        markDeleted = (identifiers: readonly string[]) =>
            identifiers.length === 0
                ? Effect.void
                : Effect.gen(function* () {
                      const database = yield* DatabasePort
                      const now = new Date()
                      yield* storage(database, (db) =>
                          db
                              .update(dockerImageSecurityLifecycle)
                              .set({
                                  lifecycleState: 'deleted',
                                  deletedAt: now,
                                  updatedAt: now,
                              })
                              .where(
                                  inArray(
                                      dockerImageSecurityLifecycle.imageIdentifierNormalized,
                                      [...identifiers]
                                  )
                              )
                      ).pipe(Effect.asVoid)
                  })
    }
}
