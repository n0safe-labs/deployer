import { Context, Effect, type Stream } from 'effect'

import type { DockerImageInspectDetail } from '@deployer/contracts-entities'
import type { DockerError } from '@deployer/docker'
import type { DockerImageInspectQueryInput } from '@deployer/runtime-contracts/modules/docker/images/inspect'
import type { DockerImageListInput } from '@deployer/runtime-contracts/modules/docker/images/list'
import type { DockerImageInspectStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/images/stream-inspect'

import type { DockerImagesApplicationService } from '../application/docker-images-application.service'

/**
 * The image catalog, as an Effect service.
 *
 * The application layer is a Promise Nest provider (the auto-scan listener runs it out of request), so it arrives through
 * a port — the same shape `CatalogLocalPort` uses for `DockerRepository`. The point is that a handler now *declares*
 * `DockerImages` in its `R`, so the requirement gate audits the dependency instead of the orchestrator hiding it behind a
 * Promise call.
 */
export class DockerImageCatalogPort extends Context.Service<
    DockerImageCatalogPort,
    Pick<
        DockerImagesApplicationService,
        'listImages' | 'inspectImage' | 'streamImageInspect'
    >
>()('runtime/DockerImageCatalogPort') {}

export type DockerImagesShape = {
    readonly list: (
        input: DockerImageListInput
    ) => Effect.Effect<
        Awaited<ReturnType<DockerImagesApplicationService['listImages']>>,
        unknown,
        DockerImageCatalogPort
    >
    readonly inspect: (
        input: DockerImageInspectQueryInput
    ) => Effect.Effect<
        Awaited<ReturnType<DockerImagesApplicationService['inspectImage']>>,
        unknown,
        DockerImageCatalogPort
    >
    readonly streamInspect: (
        input: DockerImageInspectStreamQueryInput
    ) => Effect.Effect<
        Stream.Stream<DockerImageInspectDetail, DockerError>,
        unknown,
        DockerImageCatalogPort
    >
}

/** Everything a caller must be able to see for these reads to run. */
export type DockerImagesPorts = DockerImageCatalogPort

export class DockerImages extends Context.Service<
    DockerImages,
    DockerImagesShape
>()('runtime/DockerImages') {
    static readonly live = class DockerImagesImpl implements DockerImagesShape {
        list(
            input: DockerImageListInput
        ): ReturnType<DockerImagesShape['list']> {
            return Effect.gen(function* () {
                const catalog = yield* DockerImageCatalogPort
                return yield* Effect.tryPromise({
                    try: () => catalog.listImages(input),
                    catch: (error) => error,
                })
            })
        }

        inspect(
            input: DockerImageInspectQueryInput
        ): ReturnType<DockerImagesShape['inspect']> {
            return Effect.gen(function* () {
                const catalog = yield* DockerImageCatalogPort
                return yield* Effect.tryPromise({
                    try: () => catalog.inspectImage(input),
                    catch: (error) => error,
                })
            })
        }

        streamInspect(
            input: DockerImageInspectStreamQueryInput
        ): ReturnType<DockerImagesShape['streamInspect']> {
            return Effect.gen(function* () {
                const catalog = yield* DockerImageCatalogPort
                return catalog.streamImageInspect(input)
            })
        }
    }
}
