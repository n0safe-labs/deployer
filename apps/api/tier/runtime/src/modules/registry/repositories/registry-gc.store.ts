import { eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'

import { REGISTRY_GC_RECLAIM_KEY } from '@deployer/runtime-contracts'
import { appConfig } from '@deployer/schema/global/platform/app-config'
import {
    deploymentRollbacks,
    deployments,
    environmentPromotions,
} from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    PlatformDatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import type { RegistryGcReferences } from '../registry-gc/registry-gc.policy'

/**
 * The durable inputs and output of a registry GC run.
 *
 * References are read from the deployment ledger: a deployment row still names
 * the image it ran (or built), a rollback names the deployment it can restore,
 * and a promotion names the source and target it moved between environments.
 * The GC never guesses a reference from a container name.
 */
export type RegistryGcStoreRequirements = DatabasePort | PlatformDatabasePort

export type RegistryGcStoreShape = {
    readonly listProtectedReferences: () => Effect.Effect<
        RegistryGcReferences,
        RuntimeInvalid,
        RegistryGcStoreRequirements
    >
    /** Add this run's reclaimed bytes to the cumulative `app_config` ledger. */
    readonly recordReclaimedBytes: (
        bytes: number
    ) => Effect.Effect<void, RuntimeInvalid, RegistryGcStoreRequirements>
}

const DIGEST_PATTERN = /@(sha256:[a-f0-9]{64})/i

function artifactImage(releaseManifest: unknown): string | null {
    if (typeof releaseManifest !== 'object' || releaseManifest === null) {
        return null
    }
    const artifact = (releaseManifest as Record<string, unknown>).artifact
    if (typeof artifact !== 'object' || artifact === null) return null
    const image = (artifact as Record<string, unknown>).image
    return typeof image === 'string' && image.trim().length > 0
        ? image.trim()
        : null
}

function collectDigest(
    digest: string | null,
    manifestDigests: Set<string>
): void {
    if (digest === null) return
    const normalized = digest.trim().toLowerCase()
    if (/^sha256:[a-f0-9]{64}$/.test(normalized)) {
        manifestDigests.add(normalized)
    }
}

function collectReference(
    image: string | null,
    imageReferences: Set<string>,
    manifestDigests: Set<string>
): void {
    if (image === null) return
    const normalized = image.trim().toLowerCase()
    if (normalized.length === 0) return
    imageReferences.add(normalized)
    const digest = DIGEST_PATTERN.exec(normalized)?.[1]
    if (digest !== undefined) manifestDigests.add(digest)
    collectDigest(normalized, manifestDigests)
}

function readFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The registry garbage-collection references could not be read.',
    })
}

function wrap<A>(
    effect: Effect.Effect<A, unknown, RegistryGcStoreRequirements>
): Effect.Effect<A, RuntimeInvalid, RegistryGcStoreRequirements> {
    return effect.pipe(Effect.mapError(() => readFailure()))
}

function parseReclaimedBytes(value: string | undefined): number {
    if (value === undefined) return 0
    try {
        const parsed: unknown = JSON.parse(value)
        if (typeof parsed !== 'object' || parsed === null) return 0
        const bytes = (parsed as Record<string, unknown>).bytes
        return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
            ? Math.floor(bytes)
            : 0
    } catch {
        return 0
    }
}

class RegistryGcStoreImpl implements RegistryGcStoreShape {
    listProtectedReferences(): ReturnType<
        RegistryGcStoreShape['listProtectedReferences']
    > {
        return wrap(
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const imageReferences = new Set<string>()
                        const manifestDigests = new Set<string>()

                        // Every deployment row still names the image it ran/built;
                        // row retention deletes old rows, so a deleted row releases
                        // its reference here too.
                        const rows = yield* db
                            .select({
                                containerImage: deployments.containerImage,
                                imageDigest: deployments.imageDigest,
                                releaseManifest: deployments.releaseManifest,
                            })
                            .from(deployments)
                        for (const row of rows) {
                            collectReference(
                                row.containerImage,
                                imageReferences,
                                manifestDigests
                            )
                            collectDigest(row.imageDigest, manifestDigests)
                            collectReference(
                                artifactImage(row.releaseManifest),
                                imageReferences,
                                manifestDigests
                            )
                        }

                        // Explicit, even though the deployment query above usually
                        // covers them: a rollback/promotion must stay restorable
                        // even if a later query narrows what "deployment" means.
                        const rollbackRows = yield* db
                            .select({ image: deployments.containerImage })
                            .from(deploymentRollbacks)
                            .innerJoin(
                                deployments,
                                eq(
                                    deployments.id,
                                    deploymentRollbacks.toDeploymentId
                                )
                            )
                        for (const row of rollbackRows) {
                            collectReference(
                                row.image,
                                imageReferences,
                                manifestDigests
                            )
                        }

                        const promotionRows = yield* db
                            .select({ image: deployments.containerImage })
                            .from(environmentPromotions)
                            .innerJoin(
                                deployments,
                                eq(
                                    deployments.id,
                                    environmentPromotions.sourceDeploymentId
                                )
                            )
                        for (const row of promotionRows) {
                            collectReference(
                                row.image,
                                imageReferences,
                                manifestDigests
                            )
                        }
                        const targetRows = yield* db
                            .select({ image: deployments.containerImage })
                            .from(environmentPromotions)
                            .innerJoin(
                                deployments,
                                eq(
                                    deployments.id,
                                    environmentPromotions.targetDeploymentId
                                )
                            )
                        for (const row of targetRows) {
                            collectReference(
                                row.image,
                                imageReferences,
                                manifestDigests
                            )
                        }

                        return { imageReferences, manifestDigests }
                    })
                )
            })
        )
    }

    recordReclaimedBytes(
        bytes: number
    ): ReturnType<RegistryGcStoreShape['recordReclaimedBytes']> {
        if (!Number.isFinite(bytes) || bytes <= 0) return Effect.void
        return wrap(
            Effect.gen(function* () {
                const platformOption = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                if (Option.isSome(platformOption)) {
                    const existing = yield* platformOption.value.getConfig(
                        REGISTRY_GC_RECLAIM_KEY
                    )
                    const total =
                        parseReclaimedBytes(existing?.value) + Math.floor(bytes)
                    const value = JSON.stringify({
                        bytes: total,
                        lastRunAt: new Date().toISOString(),
                    })
                    yield* platformOption.value.upsertConfig({
                        key: REGISTRY_GC_RECLAIM_KEY,
                        value,
                        description:
                            'Cumulative bytes reclaimed by the registry blob GC (written by runtime).',
                    })
                    return
                }
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const existingRows = yield* db
                            .select({ value: appConfig.value })
                            .from(appConfig)
                            .where(eq(appConfig.key, REGISTRY_GC_RECLAIM_KEY))
                            .limit(1)
                        const existing = existingRows[0]
                        const total =
                            parseReclaimedBytes(existing?.value) +
                            Math.floor(bytes)
                        const value = JSON.stringify({
                            bytes: total,
                            lastRunAt: new Date().toISOString(),
                        })
                        yield* db
                            .insert(appConfig)
                            .values({
                                key: REGISTRY_GC_RECLAIM_KEY,
                                value,
                                description:
                                    'Cumulative bytes reclaimed by the registry blob GC (written by runtime).',
                                updatedAt: new Date(),
                            })
                            .onConflictDoUpdate({
                                target: appConfig.key,
                                set: { value, updatedAt: new Date() },
                            })
                    })
                )
            })
        )
    }
}

export class RegistryGcStore extends Context.Service<
    RegistryGcStore,
    RegistryGcStoreShape
>()('runtime/RegistryGcStore') {
    static readonly live = RegistryGcStoreImpl
}
