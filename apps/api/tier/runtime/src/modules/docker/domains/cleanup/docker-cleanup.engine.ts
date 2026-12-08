/**
 * FEAT-051 — the narrow view of the Docker engine the cleanup sweeper needs.
 *
 * Everything except individual network removal and builder-cache pruning goes
 * through the existing `DockerEngine` shape. Dockerode has no `remove network`
 * on that shape (the platform only recreates overlays), and the builder cache
 * has no engine operation at all, so those two use the raw connection the
 * `DockerHost` already owns. The interface stays list/remove so the sweeper can
 * be tested with a fake engine and no daemon.
 */

import { Context, Data, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { DockerEngine, DockerHost } from '@deployer/docker'

import type {
    CleanupContainer,
    CleanupImage,
    CleanupNetwork,
    CleanupVolume,
} from './docker-cleanup.policy'

export class DockerCleanupEngineFailure extends Data.TaggedError(
    'DockerCleanupEngineFailure'
)<{
    readonly reason: string
}> {}

const describe = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

const failure = (operation: string, cause: unknown) =>
    new DockerCleanupEngineFailure({
        reason: `Could not ${operation}: ${describe(cause)}`,
    })

const isNotFound = (cause: unknown): boolean => {
    if (typeof cause !== 'object' || cause === null) return false
    const statusCode = (cause as { statusCode?: unknown }).statusCode
    if (statusCode === 404) return true
    return /no such (network|container|volume|image)/i.test(describe(cause))
}

const dateFromSeconds = (value: number | undefined): Date | null => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return null
    }
    const date = new Date(value * 1000)
    return Number.isNaN(date.getTime()) ? null : date
}

const dateFromString = (value: string | undefined): Date | null => {
    if (typeof value !== 'string' || value.length === 0) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

const positiveNumber = (value: number | undefined): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : null

const containerFrom = (info: {
    readonly Id: string
    readonly Names: readonly string[]
    readonly Image: string
    readonly ImageID: string
    readonly State: string
    readonly Created: number
    readonly Labels?: Readonly<Record<string, string>>
    readonly Mounts?: readonly {
        readonly Type?: string
        readonly Name?: string
    }[]
}): CleanupContainer => ({
    id: info.Id,
    name: info.Names[0] ?? info.Id,
    image: info.Image,
    imageId: info.ImageID,
    state: info.State,
    createdAt: dateFromSeconds(info.Created),
    labels: info.Labels ?? {},
    volumeNames: (info.Mounts ?? []).flatMap((mount) =>
        mount.Type === 'volume' && mount.Name !== undefined ? [mount.Name] : []
    ),
})

export type DockerCleanupEngineShape = {
    readonly listContainers: () => Effect.Effect<
        readonly CleanupContainer[],
        DockerCleanupEngineFailure,
        DockerEngine
    >
    readonly listImages: () => Effect.Effect<
        readonly CleanupImage[],
        DockerCleanupEngineFailure,
        DockerEngine
    >
    readonly listVolumes: () => Effect.Effect<
        readonly CleanupVolume[],
        DockerCleanupEngineFailure,
        DockerEngine
    >
    readonly listNetworks: () => Effect.Effect<
        readonly CleanupNetwork[],
        DockerCleanupEngineFailure,
        DockerEngine
    >
    /** False when the engine refused; the caller records the refusal and continues. */
    readonly removeContainer: (
        idOrName: string
    ) => Effect.Effect<boolean, never, DockerEngine>
    readonly removeImage: (
        reference: string
    ) => Effect.Effect<boolean, never, DockerEngine>
    readonly removeVolume: (
        name: string
    ) => Effect.Effect<boolean, never, DockerEngine>
    readonly removeNetwork: (
        name: string
    ) => Effect.Effect<boolean, never, DockerHost>
    /** Null when the prune failed. */
    readonly pruneBuilderCache: () => Effect.Effect<
        number | null,
        never,
        DockerHost
    >
}

export class DockerCleanupEngine extends Context.Service<
    DockerCleanupEngine,
    DockerCleanupEngineShape
>()('runtime/DockerCleanupEngine') {
    static readonly live = class DockerCleanupEngineImpl implements DockerCleanupEngineShape {
        listContainers(): ReturnType<
            DockerCleanupEngineShape['listContainers']
        > {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* engine.containers.list({ all: true }).pipe(
                    Effect.map((containers) => containers.map(containerFrom)),
                    Effect.mapError((cause) =>
                        failure('list containers', cause)
                    )
                )
            })
        }

        listImages(): ReturnType<DockerCleanupEngineShape['listImages']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* engine.images.list().pipe(
                    Effect.map((images) =>
                        images.map((image) => ({
                            id: image.Id,
                            tags: image.RepoTags,
                            digests: image.RepoDigests,
                            createdAt: dateFromSeconds(image.Created),
                            sizeBytes: positiveNumber(image.Size) ?? 0,
                        }))
                    ),
                    Effect.mapError((cause) => failure('list images', cause))
                )
            })
        }

        listVolumes(): ReturnType<DockerCleanupEngineShape['listVolumes']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* engine.volumes.list().pipe(
                    Effect.map((volumes) =>
                        volumes.map((volume) => ({
                            name: volume.Name,
                            driver: volume.Driver ?? null,
                            createdAt: dateFromString(volume.CreatedAt),
                            labels: volume.Labels,
                            usageBytes: positiveNumber(volume.UsageData?.Size),
                        }))
                    ),
                    Effect.mapError((cause) => failure('list volumes', cause))
                )
            })
        }

        listNetworks(): ReturnType<DockerCleanupEngineShape['listNetworks']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* engine.networks.list().pipe(
                    Effect.map((networks) =>
                        networks.map((network) => ({
                            id: network.Id,
                            name: network.Name,
                            driver: network.Driver ?? null,
                            scope: network.Scope ?? null,
                            createdAt: dateFromString(network.Created),
                            labels: network.Labels,
                            containerIds: Object.keys(network.Containers),
                        }))
                    ),
                    Effect.mapError((cause) => failure('list networks', cause))
                )
            })
        }

        removeContainer(
            idOrName: string
        ): Effect.Effect<boolean, never, DockerEngine> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* removeEffect(`container ${idOrName}`, () =>
                    engine.containers.remove(idOrName)
                )
            })
        }

        removeImage(
            reference: string
        ): Effect.Effect<boolean, never, DockerEngine> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* removeEffect(`image ${reference}`, () =>
                    engine.images.remove(reference)
                )
            })
        }

        removeVolume(
            name: string
        ): Effect.Effect<boolean, never, DockerEngine> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                return yield* removeEffect(`volume ${name}`, () =>
                    engine.volumes.remove(name)
                )
            })
        }

        removeNetwork(name: string): Effect.Effect<boolean, never, DockerHost> {
            return Effect.gen(function* () {
                const host = yield* DockerHost
                return yield* removeEffect(`network ${name}`, () =>
                    fromAbortable(
                        (signal) =>
                            host.client
                                .getNetwork(name)
                                .remove({ abortSignal: signal }),
                        (cause) => cause
                    ).pipe(Effect.asVoid)
                )
            })
        }

        pruneBuilderCache(): Effect.Effect<number | null, never, DockerHost> {
            return Effect.gen(function* () {
                const host = yield* DockerHost
                return yield* fromAbortable(
                    (signal) =>
                        host.client.pruneBuilder({ abortSignal: signal }),
                    (cause) => cause
                ).pipe(
                    Effect.map(
                        (result) => positiveNumber(result.SpaceReclaimed) ?? 0
                    ),
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Docker cleanup could not prune the builder cache: ${describe(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
            })
        }
    }
}

function removeEffect(
    label: string,
    run: () => Effect.Effect<void, unknown>
): Effect.Effect<boolean> {
    return run().pipe(
        Effect.as(true),
        Effect.catch((cause) =>
            isNotFound(cause)
                ? Effect.succeed(true)
                : Effect.logWarning(
                      `Docker cleanup could not remove ${label}: ${describe(cause)}`
                  ).pipe(Effect.as(false))
        )
    )
}
