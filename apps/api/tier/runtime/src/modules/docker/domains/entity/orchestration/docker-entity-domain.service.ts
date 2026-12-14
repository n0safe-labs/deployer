import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    type DockerContainer,
    type DockerContainerEntity,
    type DockerEntityKind,
    type DockerEntityStreamChunk,
    type DockerImage,
    type DockerImageEntity,
    type DockerNetwork,
    type DockerNetworkEntity,
    type DockerRuntimeEvent,
    type DockerVolume,
    type DockerVolumeEntity,
} from '@deployer/contracts-entities'
import type { DockerEntityListInput } from '@deployer/runtime-contracts/modules/docker/entity/shared'
import type { DockerEntityInspectInput } from '@deployer/runtime-contracts/modules/docker/entity/shared'

import {
    CatalogLocalPort,
    CatalogMeshPort,
    DockerCatalog,
} from '../../../catalog/docker-catalog'
import {
    ContainersLocalPort,
    ContainersMeshPort,
    DockerContainerResolution,
} from '../../containers/orchestration/docker-container-resolution/docker-container-resolution'
import {
    DockerImages,
    DockerImageCatalogPort,
} from '../../images/orchestration/docker-images.service'

import { DockerEntityCachePort } from './docker-entity-cache/docker-entity-cache.port'
import {
    buildEventChunk,
    buildRemovedChunk,
    fingerprintEtag,
    isRemovalAction,
    wrapAsEntity,
} from './entity-stream-rules/entity-stream-rules'

/** How long a cached entity list is served before it is fetched again. */
const LIST_TTL_MS = 2_000

export type DockerEntityListResult<TFlat, TEntity> = {
    flat: TFlat[]
    entities: TEntity[]
    etag: string
    hit: boolean
}

export type DockerEntityInspectResult<TEntity> = {
    entity: TEntity | null
    etag: string
}

/** Everything a caller must be able to see for these reads to run. */
export type DockerEntityDomainPorts =
    | DockerContainerResolution
    | ContainersMeshPort
    | ContainersLocalPort
    | DockerImages
    | DockerImageCatalogPort
    | DockerCatalog
    | CatalogMeshPort
    | CatalogLocalPort
    | DockerEntityCachePort

export type DockerEntityDomainShape = {
    readonly listContainerEntity: (
        input: DockerEntityListInput
    ) => Effect.Effect<
        DockerEntityListResult<DockerContainer, DockerContainerEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly listImageEntity: (
        input: DockerEntityListInput
    ) => Effect.Effect<
        DockerEntityListResult<DockerImage, DockerImageEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly listNetworkEntity: (
        input: DockerEntityListInput
    ) => Effect.Effect<
        DockerEntityListResult<DockerNetwork, DockerNetworkEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly listVolumeEntity: (
        input: DockerEntityListInput
    ) => Effect.Effect<
        DockerEntityListResult<DockerVolume, DockerVolumeEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly inspectContainerEntity: (
        input: DockerEntityInspectInput
    ) => Effect.Effect<
        DockerEntityInspectResult<DockerContainerEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly inspectImageEntity: (
        input: DockerEntityInspectInput
    ) => Effect.Effect<
        DockerEntityInspectResult<DockerImageEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly inspectNetworkEntity: (
        input: DockerEntityInspectInput
    ) => Effect.Effect<
        DockerEntityInspectResult<DockerNetworkEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    readonly inspectVolumeEntity: (
        input: DockerEntityInspectInput
    ) => Effect.Effect<
        DockerEntityInspectResult<DockerVolumeEntity>,
        unknown,
        DockerEntityDomainPorts
    >
    /** The chunk a runtime event stands for, or null when it is a kind this facade does not carry. */
    readonly enrichEvent: (
        event: DockerRuntimeEvent
    ) => Effect.Effect<
        DockerEntityStreamChunk | null,
        unknown,
        DockerEntityDomainPorts
    >
}

/**
 * The entity reads behind `docker.entity`.
 *
 * Every read IS the logic: it yields the collaborator that serves it (`DockerContainerResolution`, `DockerImages`,
 * `DockerCatalog`, the cache port) where it uses it, so a handler's `R` names them and the requirement gate audits
 * them. `fetchList`/`inspectEntity` are the two helpers more than one read shares.
 *
 * Streams are NOT here: `DockerEntityOrchestratorService` owns the RxJS boundary.
 */
export class DockerEntityDomainService extends Context.Service<
    DockerEntityDomainService,
    DockerEntityDomainShape
>()('runtime/DockerEntityDomainService') {
    static readonly live = class DockerEntityDomainServiceImpl implements DockerEntityDomainShape {
        /**
         * A cached list: the fetch runs only on a miss, then the flat rows are wrapped as entities.
         *
         * `fetch` arrives closed over the collaborators it reads: the cache takes it into a Promise, where there is no
         * Effect context left to yield from.
         */
        private fetchList<TFlat, TEntity>(
            kind: DockerEntityKind,
            fetch: Effect.Effect<TFlat[], unknown>
        ): Effect.Effect<
            DockerEntityListResult<TFlat, TEntity>,
            unknown,
            DockerEntityCachePort
        > {
            return Effect.gen(function* () {
                const cache = yield* DockerEntityCachePort
                const { payload, etag, hit } = yield* fromAbortable(
                    (signal) =>
                        cache.getOrCompute(kind, async () => {
                            signal.throwIfAborted()
                            return {
                                payload: await Effect.runPromise(fetch),
                                ttlMs: LIST_TTL_MS,
                            }
                        }),
                    (error) => error
                )
                const entities = payload.map((flat) =>
                    wrapAsEntity<TEntity>(flat)
                )
                return { flat: payload, entities, etag, hit }
            })
        }

        /** An inspect read: a miss (or a failed lookup) is `entity: null` plus a stable missing etag. */
        private inspectEntity<TEntity>(
            kind: DockerEntityKind,
            input: DockerEntityInspectInput,
            fetch: Effect.Effect<TEntity | null, unknown>
        ): Effect.Effect<DockerEntityInspectResult<TEntity>, unknown> {
            return Effect.map(
                fetch.pipe(Effect.catch(() => Effect.succeed(null))),
                (entity) => ({
                    entity,
                    etag: entity
                        ? fingerprintEtag(entity)
                        : `"missing-${kind}-${input.id}"`,
                })
            )
        }

        /** The container page, with the resolution's mesh/local ports closed over. */
        private readContainerPage(
            resolution: DockerContainerResolution['Service'],
            mesh: ContainersMeshPort['Service'],
            local: ContainersLocalPort['Service'],
            limit: number,
            offset: number
        ): Effect.Effect<DockerContainer[], unknown> {
            return resolution.listContainers({ limit, offset }).pipe(
                Effect.map((result) => result.data),
                Effect.provideService(ContainersMeshPort, mesh),
                Effect.provideService(ContainersLocalPort, local)
            )
        }

        /** The image page, with the catalog port closed over. */
        private readImagePage(
            images: DockerImages['Service'],
            catalog: DockerImageCatalogPort['Service'],
            limit: number,
            offset: number
        ): Effect.Effect<DockerImage[], unknown> {
            return images.list({ limit, offset }).pipe(
                Effect.map((result) => result.data),
                Effect.provideService(DockerImageCatalogPort, catalog)
            )
        }

        /** The network page, with the catalog's mesh/local ports closed over. */
        private readNetworkPage(
            catalog: DockerCatalog['Service'],
            mesh: CatalogMeshPort['Service'],
            local: CatalogLocalPort['Service'],
            limit: number,
            offset: number
        ): Effect.Effect<DockerNetwork[], unknown> {
            return catalog.listNetworks({ limit, offset }).pipe(
                Effect.map((result) => result.data),
                Effect.provideService(CatalogMeshPort, mesh),
                Effect.provideService(CatalogLocalPort, local)
            )
        }

        /** The volume page, with the catalog's mesh/local ports closed over. */
        private readVolumePage(
            catalog: DockerCatalog['Service'],
            mesh: CatalogMeshPort['Service'],
            local: CatalogLocalPort['Service'],
            limit: number,
            offset: number
        ): Effect.Effect<DockerVolume[], unknown> {
            return catalog.listVolumes({ limit, offset }).pipe(
                Effect.map((result) => result.data),
                Effect.provideService(CatalogMeshPort, mesh),
                Effect.provideService(CatalogLocalPort, local)
            )
        }

        listContainerEntity(
            input: DockerEntityListInput
        ): ReturnType<DockerEntityDomainShape['listContainerEntity']> {
            return Effect.gen({ self: this }, function* () {
                const resolution = yield* DockerContainerResolution
                const mesh = yield* ContainersMeshPort
                const local = yield* ContainersLocalPort
                return yield* this.fetchList<
                    DockerContainer,
                    DockerContainerEntity
                >(
                    'container',
                    this.readContainerPage(
                        resolution,
                        mesh,
                        local,
                        input.limit,
                        input.offset
                    )
                )
            })
        }

        listImageEntity(
            input: DockerEntityListInput
        ): ReturnType<DockerEntityDomainShape['listImageEntity']> {
            return Effect.gen({ self: this }, function* () {
                const images = yield* DockerImages
                const catalog = yield* DockerImageCatalogPort
                return yield* this.fetchList<DockerImage, DockerImageEntity>(
                    'image',
                    this.readImagePage(
                        images,
                        catalog,
                        input.limit,
                        input.offset
                    )
                )
            })
        }

        listNetworkEntity(
            input: DockerEntityListInput
        ): ReturnType<DockerEntityDomainShape['listNetworkEntity']> {
            return Effect.gen({ self: this }, function* () {
                const catalog = yield* DockerCatalog
                const mesh = yield* CatalogMeshPort
                const local = yield* CatalogLocalPort
                return yield* this.fetchList<
                    DockerNetwork,
                    DockerNetworkEntity
                >(
                    'network',
                    this.readNetworkPage(
                        catalog,
                        mesh,
                        local,
                        input.limit,
                        input.offset
                    )
                )
            })
        }

        listVolumeEntity(
            input: DockerEntityListInput
        ): ReturnType<DockerEntityDomainShape['listVolumeEntity']> {
            return Effect.gen({ self: this }, function* () {
                const catalog = yield* DockerCatalog
                const mesh = yield* CatalogMeshPort
                const local = yield* CatalogLocalPort
                return yield* this.fetchList<DockerVolume, DockerVolumeEntity>(
                    'volume',
                    this.readVolumePage(
                        catalog,
                        mesh,
                        local,
                        input.limit,
                        input.offset
                    )
                )
            })
        }

        inspectContainerEntity(
            input: DockerEntityInspectInput
        ): ReturnType<DockerEntityDomainShape['inspectContainerEntity']> {
            return Effect.gen({ self: this }, function* () {
                const resolution = yield* DockerContainerResolution
                const mesh = yield* ContainersMeshPort
                const local = yield* ContainersLocalPort
                return yield* this.inspectEntity<DockerContainerEntity>(
                    'container',
                    input,
                    this.readContainerPage(
                        resolution,
                        mesh,
                        local,
                        500,
                        0
                    ).pipe(
                        Effect.map((list): DockerContainerEntity | null => {
                            const found = list.find(
                                (container) => container.id === input.id
                            )
                            return found
                                ? { ...found, relations: undefined }
                                : null
                        })
                    )
                )
            })
        }

        inspectImageEntity(
            input: DockerEntityInspectInput
        ): ReturnType<DockerEntityDomainShape['inspectImageEntity']> {
            return Effect.gen({ self: this }, function* () {
                const images = yield* DockerImages
                const catalog = yield* DockerImageCatalogPort
                return yield* this.inspectEntity<DockerImageEntity>(
                    'image',
                    input,
                    this.readImagePage(images, catalog, 500, 0).pipe(
                        Effect.map((list): DockerImageEntity | null => {
                            const found = list.find(
                                (image) => image.id === input.id
                            )
                            return found
                                ? { ...found, relations: undefined }
                                : null
                        })
                    )
                )
            })
        }

        inspectNetworkEntity(
            input: DockerEntityInspectInput
        ): ReturnType<DockerEntityDomainShape['inspectNetworkEntity']> {
            return Effect.gen({ self: this }, function* () {
                const catalog = yield* DockerCatalog
                const mesh = yield* CatalogMeshPort
                const local = yield* CatalogLocalPort
                return yield* this.inspectEntity<DockerNetworkEntity>(
                    'network',
                    input,
                    this.readNetworkPage(catalog, mesh, local, 500, 0).pipe(
                        Effect.map((list): DockerNetworkEntity | null => {
                            const found = list.find(
                                (network) => network.id === input.id
                            )
                            return found
                                ? { ...found, relations: undefined }
                                : null
                        })
                    )
                )
            })
        }

        inspectVolumeEntity(
            input: DockerEntityInspectInput
        ): ReturnType<DockerEntityDomainShape['inspectVolumeEntity']> {
            return Effect.gen({ self: this }, function* () {
                const catalog = yield* DockerCatalog
                const mesh = yield* CatalogMeshPort
                const local = yield* CatalogLocalPort
                return yield* this.inspectEntity<DockerVolumeEntity>(
                    'volume',
                    input,
                    this.readVolumePage(catalog, mesh, local, 500, 0).pipe(
                        Effect.map((list): DockerVolumeEntity | null => {
                            const found = list.find(
                                (volume) => volume.name === input.id
                            )
                            return found
                                ? { ...found, relations: undefined }
                                : null
                        })
                    )
                )
            })
        }

        enrichEvent(
            event: DockerRuntimeEvent
        ): ReturnType<DockerEntityDomainShape['enrichEvent']> {
            return Effect.gen({ self: this }, function* () {
                const id = event.actorId
                if (!id) {
                    return null
                }

                if (isRemovalAction(event.source, event.action)) {
                    const kind = event.source
                    if (
                        kind !== 'container' &&
                        kind !== 'image' &&
                        kind !== 'network' &&
                        kind !== 'volume'
                    )
                        return null
                    return buildRemovedChunk(kind, event, id)
                }

                if (event.source === 'container') {
                    const { entity } = yield* this.inspectContainerEntity({
                        kind: 'container',
                        id,
                    })
                    return entity
                        ? buildEventChunk('container', entity, event)
                        : null
                }
                if (event.source === 'image') {
                    const { entity } = yield* this.inspectImageEntity({
                        kind: 'image',
                        id,
                    })
                    return entity
                        ? buildEventChunk('image', entity, event)
                        : null
                }
                if (event.source === 'network') {
                    const { entity } = yield* this.inspectNetworkEntity({
                        kind: 'network',
                        id,
                    })
                    return entity
                        ? buildEventChunk('network', entity, event)
                        : null
                }
                if (event.source === 'volume') {
                    const { entity } = yield* this.inspectVolumeEntity({
                        kind: 'volume',
                        id,
                    })
                    return entity
                        ? buildEventChunk('volume', entity, event)
                        : null
                }
                return null
            })
        }
    }
}
