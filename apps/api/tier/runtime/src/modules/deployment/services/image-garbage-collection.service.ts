/**
 * DEPLOY-052 — image garbage collection with retention.
 *
 * Per service the sweep keeps the images the policy says must survive (see
 * `image-garbage-collection.policy.ts`), removes the rest from the engine and
 * records `imagePrunedAt` on each affected manifest so a rollback to that row
 * fails with a reason instead of starting a container from an image the node no
 * longer has. The engine is also read directly for the service's tags, because
 * row retention can delete a row and leave its tagged image behind with nothing
 * left to name it. After the per-service pass it prunes DANGLING images and
 * reports the bytes the engine reclaimed.
 *
 * What is NOT done here: removing containers (the runners reap superseded ones)
 * and deleting deployment rows (FEAT-050 owns row retention). The policy is read
 * from `service.deploymentRetention.maxImages`, default 5.
 */
import { Context, Effect, Option, Schedule } from 'effect'

import { DockerEngine, splitImageReference } from '@deployer/docker'
import type { EffectHostShape } from '@deployer/nest-effect'

import { Logger } from '@nestjs/common'

import { attempt } from '../../../core/effects'
import { createImageRepository } from '../builders/deployment-artifact-builder.service'
import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    computeImageGcPlan,
    imageRetentionLimit,
    manifestArtifactImage,
    type ImageGcConfig,
} from './image-garbage-collection.policy'

export const IMAGE_GC_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

export type ImageGcReport = {
    /** Services whose policy was applied. */
    services: number
    keptImages: number
    removedImages: string[]
    /** Deployment rows whose manifest now records that its image was pruned. */
    prunedDeployments: number
    dangling: { deleted: string[]; reclaimedBytes: number }
}

export type ImageGarbageCollectionShape = {
    readonly runSweep: () => Effect.Effect<
        ImageGcReport,
        never,
        DeploymentRepositoryPort | DockerEngine
    >
}

export class ImageGarbageCollectionService extends Context.Service<
    ImageGarbageCollectionService,
    ImageGarbageCollectionShape
>()('runtime/ImageGarbageCollectionService') {
    static readonly live = class ImageGarbageCollectionServiceImpl implements ImageGarbageCollectionShape {
        runSweep(): ReturnType<ImageGarbageCollectionShape['runSweep']> {
            return Effect.gen(function* () {
                const empty: ImageGcReport = {
                    services: 0,
                    keptImages: 0,
                    removedImages: [],
                    prunedDeployments: 0,
                    dangling: { deleted: [], reclaimedBytes: 0 },
                }

                // `host.fork` may run this without the module's ports wired; a
                // missing one is a wiring problem to report once, not an outage.
                const repositoryOption = yield* Effect.serviceOption(
                    DeploymentRepositoryPort
                )
                const repository = repositoryOption.pipe(
                    Option.filter((value) => value != null)
                )
                if (Option.isNone(repository)) {
                    yield* Effect.logWarning(
                        'Image GC skipped: no deployment repository is wired on this host'
                    )
                    return empty
                }
                const dockerOption = yield* Effect.serviceOption(DockerEngine)
                if (Option.isNone(dockerOption)) {
                    yield* Effect.logWarning(
                        'Image GC skipped: no docker engine is wired on this host'
                    )
                    return empty
                }
                const docker = dockerOption.value

                const targets = yield* attempt(() =>
                    repository.value.findRetentionTargets()
                ).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image GC could not list services: ${String(error)}`
                        ).pipe(Effect.as([]))
                    )
                )

                const report: ImageGcReport = { ...empty }

                // Row retention deletes the rows of old deployments while `keepArtifacts`
                // leaves their tagged images on the engine, so the service's tags are read
                // from the engine too — otherwise disk usage would keep growing.
                const engineImages = yield* docker.images
                    .list()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Image GC could not list engine images: ${String(error)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                // An unreferenced tag is only removable when the containers are known:
                // a preview may still RUN an image whose deployment row is gone.
                const running = yield* docker.containers
                    .list({ all: true })
                    .pipe(
                        Effect.map((containers) => ({
                            ok: true as const,
                            imageIds: new Set(
                                containers.flatMap((container) =>
                                    container.ImageID ? [container.ImageID] : []
                                )
                            ),
                        })),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Image GC will not prune unreferenced tags: container list failed: ${String(error)}`
                            ).pipe(
                                Effect.as({
                                    ok: false as const,
                                    imageIds: new Set<string>(),
                                })
                            )
                        )
                    )
                const tagsByRepository = new Map<string, string[]>()
                for (const image of engineImages) {
                    if (running.imageIds.has(image.Id)) continue
                    for (const tag of image.RepoTags ?? []) {
                        const { repository } = splitImageReference(tag)
                        const tags = tagsByRepository.get(repository) ?? []
                        tags.push(tag)
                        tagsByRepository.set(repository, tags)
                    }
                }

                for (const target of targets) {
                    const config: ImageGcConfig | null =
                        target.deploymentRetention
                    const limit = imageRetentionLimit(config)
                    if (limit === 0) continue

                    yield* Effect.gen(function* () {
                        const rows = yield* attempt(() =>
                            repository.value.findRetentionCandidates(target.id)
                        )
                        const candidates = rows.map((row) => ({
                            id: row.id,
                            status: row.status,
                            createdAt: row.createdAt,
                            containerImage: row.containerImage,
                            artifactImage: manifestArtifactImage(
                                row.releaseManifest
                            ),
                        }))
                        const rollbackTargetIds = yield* attempt(() =>
                            repository.value.findRollbackTargetDeploymentIds(
                                target.id
                            )
                        )
                        const repositoryName = createImageRepository(target.id)
                        const referenced = new Set(
                            candidates.flatMap((candidate) =>
                                [
                                    candidate.containerImage,
                                    candidate.artifactImage,
                                ].filter(
                                    (reference): reference is string =>
                                        reference !== null
                                )
                            )
                        )
                        // `:cache` is the next build's cache source, never garbage.
                        const cacheTag = `${repositoryName}:cache`
                        const unreferencedImages = running.ok
                            ? (
                                  tagsByRepository.get(repositoryName) ?? []
                              ).filter(
                                  (tag) =>
                                      tag !== cacheTag && !referenced.has(tag)
                              )
                            : []
                        const plan = computeImageGcPlan({
                            candidates,
                            rollbackTargetIds,
                            unreferencedImages,
                            limit,
                        })

                        for (const prunable of plan.prune) {
                            // Remove every reference: untagging alone keeps the layers
                            // addressable by digest and frees nothing.
                            let removedAll = true
                            for (const reference of prunable.references) {
                                const removedNow = yield* docker.images
                                    .remove(reference)
                                    .pipe(
                                        Effect.as(true),
                                        Effect.catch((error) =>
                                            Effect.logWarning(
                                                `Image GC: could not remove ${reference} for service ${target.id}: ${String(error)}`
                                            ).pipe(Effect.as(false))
                                        )
                                    )
                                if (!removedNow) removedAll = false
                            }
                            if (!removedAll) continue

                            report.removedImages.push(prunable.image)
                            if (prunable.deploymentIds.length > 0) {
                                yield* attempt(() =>
                                    repository.value.markImagePruned(
                                        prunable.deploymentIds,
                                        new Date()
                                    )
                                )
                                report.prunedDeployments +=
                                    prunable.deploymentIds.length
                            }
                        }

                        report.services += 1
                        report.keptImages += plan.keep.length
                        if (plan.prune.length > 0) {
                            yield* Effect.logInfo(
                                `Image GC: service ${target.id} kept ${String(plan.keep.length)} image(s), pruned ${String(plan.prune.length)} (maxImages ${String(limit)})`
                            )
                        }
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Image GC failed for service ${target.id}: ${String(error)}`
                            )
                        )
                    )
                }

                const dangling = yield* docker.images.prune().pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Image GC: dangling prune failed: ${String(error)}`
                        ).pipe(
                            Effect.as({
                                deleted: [] as string[],
                                reclaimedBytes: 0,
                            })
                        )
                    )
                )

                report.dangling = dangling
                yield* Effect.logInfo(
                    `Image GC: ${String(report.services)} service(s), removed ${String(report.removedImages.length)} image(s), dangling prune freed ${String(dangling.reclaimedBytes)} byte(s)`
                )
                return report
            })
        }
    }
}

export const IMAGE_GARBAGE_COLLECTION = Symbol(
    'runtime:image-garbage-collection'
)

const STARTUP_DELAY_MS = 5 * 60 * 1000

/** Schedules the sweep; the handle carries the shutdown hook Nest calls on the provider. */
export function startImageGarbageCollection(
    host: EffectHostShape,
    intervalMs: number = IMAGE_GC_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('ImageGarbageCollection')
    const stop = host.fork(
        'runtime/image-garbage-collection',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const gc = yield* ImageGarbageCollectionService
                        yield* gc.runSweep()
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Image GC run failed: ${String(error)}`
                                )
                            })
                        )
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )
    logger.log(
        `Image garbage collection scheduled every ${String(intervalMs / 3_600_000)} hours`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
