import { Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import {
    dockerRuntimeCatalogSchema,
    type DockerContainer,
    type DockerImageInspectDetail,
    type DockerRuntimeCatalog,
    type DockerRuntimeEvent,
} from '@deployer/contracts-entities'
import type {
    DockerodeContainerList,
    DockerodeImageInspect,
} from '@deployer/contracts-entities'
import type { IContainerLinkResolver } from '@deployer/docker'
import {
    DockerEngine,
    type DockerEngineShape,
    type DockerHostShape,
    type ScannerPoolShape,
} from '@deployer/docker'
import type { DockerContainerListInput } from '@deployer/runtime-contracts/modules/docker/containers/shared'
import type { DockerImageListInput } from '@deployer/runtime-contracts/modules/docker/images/list'
import type { DockerNetworkListInput } from '@deployer/runtime-contracts/modules/docker/networks/list'
import type { DockerRegistryListInput } from '@deployer/runtime-contracts/modules/docker/registries/list'
import type { DockerStackListInput } from '@deployer/runtime-contracts/modules/docker/stacks/list'
import type { DockerVolumeListInput } from '@deployer/runtime-contracts/modules/docker/volumes/list'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'
import { keysetPageOptions } from '@deployer/shared/core/utils/keyset-cursor.utils'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { RuntimeNotFound } from '../../../../core/runtime.errors'
import {} from '../containers/engine/container-inspect-reading/container-inspect-reading'
import {
    getFilterEntry,
    matchEq,
    matchNullableStringEq,
    matchString,
    paginate,
    sortItems,
} from '../../../../shared/docker/list-query'
import {
    ContainerNotFound,
    DockerContainersRepository,
    type DockerContainersRepositoryShape,
} from '../containers/engine/docker-containers/docker-containers.repository'
import {
    DockerContainerLinksLookup,
    type DockerContainerLinksLookupShape,
} from '../containers/links/docker-container-links-lookup.repository'
import {
    groupContainersIntoStacks,
    stackNameOf,
} from '../containers/stacks/stack-grouping'
import {
    parseRegistryAndRepository,
    resolvePrimaryImageTag,
    normalizeImageDigest,
} from '../images/engine/docker-image-identity'
import {
    toStringArray,
    normalizeImageIdentifier,
    buildCanonicalImageIdentifier,
} from '../images/engine/docker-image-reference/docker-image-reference'
import {
    DockerImagesRepository,
    ImageNotFound,
    type DockerImagesRepositoryShape,
} from '../images/engine/docker-images/docker-images.repository'
import { deriveRegistries } from '../images/engine/docker-registries/docker-registries'
import {
    buildImageInspectDetail,
    containersUsingImage,
    identifyInspectedImage,
    scanTargetsOf,
} from '../images/engine/image-inspect-detail/image-inspect-detail'
import {
    DockerImageLifecycleRepository,
    type DockerImageLifecycleRepositoryShape,
} from '../images/lifecycle/docker-image-lifecycle.repository'
import { DockerImageScannerService } from '../images/security/docker-image-scanner/docker-image-scanner.service'
import {
    DockerImageScansStore,
    type DockerImageScansStoreShape,
    type ScanHistoryPage,
} from '../images/security/docker-image-scans.store'
import {
    computeScanHash,
    isScanOlderThan,
    shouldScanGeneration,
    toPersistedScan,
} from '../images/security/scan-storage/scan-storage'
import { buildScanEvent } from '../images/security/scanner-output/scanner-output'
import {
    DockerNetworksRepository,
    type DockerNetworksRepositoryShape,
} from '../networks/docker-networks.repository'
import {
    DockerRuntimeActivitiesStore,
    type DockerRuntimeActivitiesStoreShape,
} from '../runtime/docker-runtime-activities.store'
import { buildRuntimeActivityRecord } from '../runtime/runtime-activity-mapping'
import {
    DockerVolumesRepository,
    type DockerVolumesRepositoryShape,
} from '../volumes/docker-volumes.repository'

import type { ContainerDockerodeNormalizer } from '../../../../shared/docker/container-dockerode-normalizer.service'
import type {
    ResolvedImageSecurityScan,
    DockerImageLifecycleUpsertResult,
    RawImageSecurityScan,
    ScannerRunProgressOptions,
} from '../images/security/docker-image-scanner/docker-image-scanner.types'

/** Built by a factory in `DockerRepositoriesModule`: the module resolves the collaborators, the class only holds them. */
export class DockerRepository {
    private localDockerDaemonId: string | null | undefined
    private localDockerDaemonIdLoadPromise: Promise<string | null> | null = null
    private readonly scanner: DockerImageScannerService

    constructor(
        private readonly dockerEngine: DockerEngineShape,
        private readonly scannerPool: ScannerPoolShape,
        private readonly dockerHost: DockerHostShape,
        private readonly globalDatabaseService: GlobalDatabaseServiceShape,
        private readonly normalizer: ContainerDockerodeNormalizer,
        private readonly linkResolver?: IContainerLinkResolver,
        private readonly networks: DockerNetworksRepositoryShape = new DockerNetworksRepository.live(),
        private readonly volumes: DockerVolumesRepositoryShape = new DockerVolumesRepository.live(),
        private readonly images: DockerImagesRepositoryShape = new DockerImagesRepository.live(),
        private readonly lifecycle: DockerImageLifecycleRepositoryShape = new DockerImageLifecycleRepository.live(),
        private readonly containers: DockerContainersRepositoryShape = new DockerContainersRepository.live(),
        private readonly activities: DockerRuntimeActivitiesStoreShape = new DockerRuntimeActivitiesStore.live(),
        private readonly scans: DockerImageScansStoreShape = new DockerImageScansStore.live(),
        private readonly linkLookup: DockerContainerLinksLookupShape = new DockerContainerLinksLookup.live()
    ) {
        this.scanner = new DockerImageScannerService(
            dockerEngine,
            scannerPool,
            dockerHost,
            {
                read: (identifiers) =>
                    this.readPersistedImageSecurityScan(identifiers),
                persist: (imageId, scan) =>
                    this.persistImageSecurityScan(imageId, scan),
            }
        )
    }

    async getLocalDockerDaemonId(): Promise<string | null> {
        if (typeof this.localDockerDaemonId !== 'undefined') {
            return this.localDockerDaemonId
        }

        if (this.localDockerDaemonIdLoadPromise) {
            return this.localDockerDaemonIdLoadPromise
        }

        this.localDockerDaemonIdLoadPromise = (async () => {
            try {
                const daemonId = await runPromiseUnwrapped(
                    this.dockerEngine.info().pipe(
                        Effect.map((info) =>
                            typeof info.ID === 'string' &&
                            info.ID.trim().length > 0
                                ? info.ID.trim()
                                : null
                        ),
                        // An unreachable engine simply has no daemon id.
                        Effect.orElseSucceed(() => null)
                    )
                )

                this.localDockerDaemonId = daemonId
                return daemonId
            } finally {
                this.localDockerDaemonIdLoadPromise = null
            }
        })()

        return this.localDockerDaemonIdLoadPromise
    }

    private async listRawContainers(): Promise<DockerodeContainerList[]> {
        return runPromiseUnwrapped(
            this.containers.listRaw.pipe(
                Effect.provideService(DockerEngine, this.dockerEngine)
            )
        )
    }

    /** A raw engine container as the runtime's entity, enriched with its deployment/service links when a resolver is present. */
    private toDockerContainer(
        container: DockerodeContainerList
    ): DockerContainer {
        const labels = container.Labels
        const rawName = container.Names[0]?.replace(/^\//, '') ?? ''
        const rawId = container.Id
        const rawImage = container.Image ?? 'unknown-image'

        const enrichment = this.linkResolver?.resolveEnrichment(
            labels,
            rawName || rawId,
            rawId,
            rawImage,
            labels['deployer.network_mode'] ?? null
        ) ?? {
            projectId: labels['com.docker.compose.project'] ?? rawId,
            serviceId: labels['com.docker.compose.service'] ?? rawId,
            environment: null,
            managedBy: 'orphan' as const,
            managedReason: null,
            managedDeploymentId: null,
            managedServiceId: null,
            managedProjectId: null,
            managedImageRef: null,
            managedNetworkMode: null,
            logsStreamId: null,
        }

        return this.normalizer.normalizeContainer(container, enrichment)
    }

    async listContainers(input: DockerContainerListInput) {
        const rawContainers = await this.listRawContainers()

        const mapped = rawContainers.map((container) =>
            this.toDockerContainer(container)
        )

        const filtered = mapped.filter((item) => {
            const nameMatch = matchString(
                item.name,
                getFilterEntry(input, 'name')
            )
            const statusMatch = matchEq(
                item.status,
                getFilterEntry(input, 'status')
            )
            const projectMatch = matchEq(
                item.projectId,
                getFilterEntry(input, 'projectId')
            )
            const serviceMatch = matchEq(
                item.serviceId,
                getFilterEntry(input, 'serviceId')
            )
            const managedByMatch = matchEq(
                item.managedBy,
                getFilterEntry(input, 'managedBy')
            )
            const managedDeploymentMatch = matchNullableStringEq(
                item.managedDeploymentId,
                getFilterEntry(input, 'managedDeploymentId')
            )
            const managedServiceMatch = matchNullableStringEq(
                item.managedServiceId,
                getFilterEntry(input, 'managedServiceId')
            )
            const managedProjectMatch = matchNullableStringEq(
                item.managedProjectId,
                getFilterEntry(input, 'managedProjectId')
            )

            return (
                nameMatch &&
                statusMatch &&
                projectMatch &&
                serviceMatch &&
                managedByMatch &&
                managedDeploymentMatch &&
                managedServiceMatch &&
                managedProjectMatch
            )
        })

        const sortValue = (item: DockerContainer, sortBy: string) => {
            switch (sortBy) {
                case 'name':
                    return item.name
                case 'status':
                    return item.status
                case 'createdAt':
                    return item.createdAt
                case 'updatedAt':
                    return item.updatedAt
                default:
                    return item.updatedAt
            }
        }

        const sorted = sortItems(filtered, input, sortValue, (item) => item.id)

        return paginate(
            sorted,
            input,
            keysetPageOptions<DockerContainer>(
                input,
                sortValue,
                (item) => item.id
            )
        )
    }

    async inspectContainer(containerId: string) {
        try {
            return await runPromiseUnwrapped(
                this.containers
                    .inspect(containerId)
                    .pipe(
                        Effect.provideService(DockerEngine, this.dockerEngine)
                    )
            )
        } catch (error: unknown) {
            if (error instanceof ContainerNotFound) {
                throw new RuntimeNotFound({
                    reason: `Container '${containerId}' not found`,
                })
            }
            throw error
        }
    }

    async inspectImage(imageId: string) {
        const inspect = await this.inspectImageWithCandidates(imageId)

        const generatedAt = new Date().toISOString()
        const identity = identifyInspectedImage(inspect, imageId)

        const rawContainers = await this.listRawContainers()
        const securityScan = await this.scanner.resolveImageVulnerabilities(
            identity.inspectId,
            scanTargetsOf(identity),
            { allowFreshScan: false }
        )

        return buildImageInspectDetail({
            inspect,
            identity,
            generatedAt,
            usedByContainerIds: containersUsingImage(rawContainers, identity),
            securityScan,
        })
    }

    async streamImageSecurityScan(
        imageId: string,
        options: ScannerRunProgressOptions = {}
    ): Promise<ResolvedImageSecurityScan> {
        const inspect = await this.inspectImageWithCandidates(imageId)

        const identity = identifyInspectedImage(inspect, imageId)
        const inspectId = identity.inspectId
        const scanTargets = scanTargetsOf(identity)

        options.onEvent?.(
            buildScanEvent({
                imageId: inspectId,
                type: 'status',
                stage: 'queued',
                scanner: null,
                progress: 0,
                message: 'Queued security scan',
                logLine: null,
            })
        )

        const scanResult =
            await this.scanner.scanImageVulnerabilitiesWithProgress(
                inspectId,
                scanTargets,
                options
            )
        await this.persistImageSecurityScan(inspectId, scanResult)

        return {
            vulnerabilities: scanResult.vulnerabilities,
            scanSummary: {
                ...scanResult.scanSummary,
                cached: false,
            },
        }
    }

    async getPersistedImageSecurityScan(
        imageId: string,
        options?: { maxAgeMs?: number | null }
    ): Promise<ResolvedImageSecurityScan | null> {
        const inspect = await this.inspectImageWithCandidates(imageId)

        const identity = identifyInspectedImage(inspect, imageId)
        const inspectId = identity.inspectId
        const scanTargets = scanTargetsOf(identity)

        const persisted = await this.readPersistedImageSecurityScan([
            inspectId,
            ...scanTargets,
        ])
        if (!persisted) {
            return null
        }

        if (
            isScanOlderThan(
                persisted.scanSummary.scannedAt,
                options?.maxAgeMs,
                Date.now()
            )
        ) {
            return null
        }

        return {
            vulnerabilities: persisted.vulnerabilities,
            scanSummary: {
                ...persisted.scanSummary,
                cached: true,
            },
        }
    }

    /**
     * FEAT-067: the scan a deployment gate evaluates for the image it is about to run.
     *
     * The image reference is inspected first, so the cache lookup covers the image id AND its tags; a
     * persisted scan for the same image is reused, and only a missing one starts the scanners. A
     * digest-pinned reference resolves to the same identity, so the gate scans the bytes that will run
     * rather than a mutable tag someone else moved.
     */
    async resolveImageSecurityScan(
        imageId: string
    ): Promise<ResolvedImageSecurityScan> {
        const inspect = await this.inspectImageWithCandidates(imageId)
        const identity = identifyInspectedImage(inspect, imageId)
        return this.scanner.resolveImageVulnerabilities(
            identity.inspectId,
            scanTargetsOf(identity)
        )
    }

    /** Stored scan history for one engine image, newest first, as the history table keeps it. */
    async listImageSecurityScanHistory(input: {
        imageId: string
        limit: number
        cursor?: string
    }): Promise<ScanHistoryPage> {
        return this.runOnDatabase(this.scans.history(input))
    }

    async ensureImageAutoScanEligibility(
        imageId: string,
        options: { maxAgeMs?: number } = {}
    ): Promise<{
        imageIdentifierNormalized: string
        imageGeneration: number
        shouldScan: boolean
    }> {
        const lifecycle = await this.ensureImageLifecycleAlive(imageId)

        const lastUpdated = await this.runOnDatabase(
            this.scans.lastUpdated(
                lifecycle.imageIdentifierNormalized,
                lifecycle.imageGeneration
            )
        )

        return {
            imageIdentifierNormalized: lifecycle.imageIdentifierNormalized,
            imageGeneration: lifecycle.imageGeneration,
            shouldScan: shouldScanGeneration(
                lastUpdated,
                options.maxAgeMs,
                Date.now()
            ),
        }
    }

    async reconcileImageLifecycleWithActiveSet(
        activeImageIds: string[]
    ): Promise<void> {
        const normalizedActiveCandidates = await Promise.all(
            activeImageIds.map((id) => this.resolveLifecycleIdentifier(id))
        )
        const normalizedActive = [
            ...new Set(
                normalizedActiveCandidates
                    .map((resolved) => resolved.imageIdentifierNormalized)
                    .filter((id) => id.length > 0)
            ),
        ]

        const aliveIdentifiers = await this.runOnDatabase(
            this.lifecycle.listAlive()
        )

        const activeSet = new Set(normalizedActive)
        const toMarkDeleted = aliveIdentifiers.filter(
            (identifier) => !activeSet.has(identifier)
        )

        if (toMarkDeleted.length === 0) {
            return
        }

        await this.runOnDatabase(this.lifecycle.markDeleted(toMarkDeleted))

        for (const deletedIdentifier of toMarkDeleted) {
            await this.emitImageLifecycleRuntimeEvent(
                'delete',
                'image_deleted',
                {
                    imageIdentifierNormalized: deletedIdentifier,
                }
            )
        }
    }

    private async resolveLifecycleIdentifier(imageId: string): Promise<{
        imageIdentifierNormalized: string
    }> {
        const inspect = await this.inspectImageWithCandidates(imageId)
        const inspectId =
            typeof inspect.Id === 'string' && inspect.Id.length > 0
                ? inspect.Id
                : imageId
        const repoTags = toStringArray(
            inspect.RepoTags as string | string[] | undefined
        ).filter((tag) => tag !== '<none>:<none>')
        const repoDigests = toStringArray(
            inspect.RepoDigests as string | string[] | undefined
        ).filter((digest) => digest !== '<none>@<none>')

        const primaryRef =
            resolvePrimaryImageTag(repoTags, repoDigests) ?? imageId
        const parsed = parseRegistryAndRepository(primaryRef)
        const normalizedDigest = normalizeImageDigest(repoDigests[0] ?? null)

        return {
            imageIdentifierNormalized: buildCanonicalImageIdentifier({
                registry: parsed.registry,
                repository: parsed.repository,
                digest: normalizedDigest,
                fallbackId: inspectId,
            }),
        }
    }

    private async ensureImageLifecycleAlive(
        imageId: string
    ): Promise<DockerImageLifecycleUpsertResult> {
        const lifecycleKey = await this.resolveLifecycleIdentifier(imageId)
        const normalizedIdentifier = lifecycleKey.imageIdentifierNormalized
        if (normalizedIdentifier.length === 0) {
            return {
                imageIdentifierNormalized: '',
                imageGeneration: 1,
                revived: false,
            }
        }

        const alive = await this.runOnDatabase(
            this.lifecycle.ensureAlive(normalizedIdentifier)
        )
        if (alive.event !== null) {
            await this.emitImageLifecycleRuntimeEvent('create', alive.event, {
                imageIdentifierNormalized: normalizedIdentifier,
            })
        }

        return {
            imageIdentifierNormalized: normalizedIdentifier,
            imageGeneration: alive.imageGeneration,
            revived: alive.revived,
        }
    }

    private async emitImageLifecycleRuntimeEvent(
        action: 'create' | 'delete',
        lifecycleEventType: 'image_created' | 'image_deleted' | 'image_revived',
        payload: { imageIdentifierNormalized: string }
    ): Promise<void> {
        const event: DockerRuntimeEvent = {
            type: 'docker_event',
            source: 'image',
            action,
            actorId: payload.imageIdentifierNormalized,
            actorAttributes: {
                lifecycleEventType,
                lifecycleState: lifecycleEventType.replace('image_', ''),
            },
            scope: 'local',
            from: 'docker-image-lifecycle',
            eventId: `lifecycle:${lifecycleEventType}:${payload.imageIdentifierNormalized}:${String(Date.now())}`,
            nodeId: null,
            timestamp: new Date().toISOString(),
            timestampNano: null,
            raw: { synthetic: true, lifecycle: 'image_identifier' },
            payload: {
                imageId: payload.imageIdentifierNormalized,
                imageName: null,
                repository: null,
                tag: null,
            },
        }
        await this.runOnDatabase(
            this.activities.insert(
                buildRuntimeActivityRecord(event, new Date())
            )
        )
    }

    private async inspectImageWithCandidates(
        imageId: string
    ): Promise<DockerodeImageInspect> {
        try {
            return await runPromiseUnwrapped(
                this.images
                    .inspectResolved(imageId)
                    .pipe(
                        Effect.provideService(DockerEngine, this.dockerEngine)
                    )
            )
        } catch (error: unknown) {
            if (error instanceof ImageNotFound) {
                throw new RuntimeNotFound({
                    reason: `Image '${imageId}' not found`,
                })
            }
            throw error
        }
    }

    /** The engine's description of an image, or null when it cannot be inspected (missing or engine error). */
    private inspectImageOrNull(image: string) {
        return runPromiseUnwrapped(
            this.dockerEngine.images
                .inspect(image)
                .pipe(Effect.orElseSucceed(() => null))
        )
    }

    private async readPersistedImageSecurityScan(
        imageCandidates: string[]
    ): Promise<{
        vulnerabilities: DockerImageInspectDetail['vulnerabilities']
        scanSummary: RawImageSecurityScan['scanSummary']
    } | null> {
        const normalizedCandidates = [
            ...new Set(
                imageCandidates
                    .map((candidate) => normalizeImageIdentifier(candidate))
                    .filter((candidate) => candidate.length > 0)
            ),
        ]

        if (normalizedCandidates.length === 0) {
            return null
        }

        const persisted = await this.runOnDatabase(
            this.scans.findLatest(normalizedCandidates)
        )
        return persisted === null ? null : toPersistedScan(persisted)
    }

    private async persistImageSecurityScan(
        inspectId: string,
        scanResult: RawImageSecurityScan
    ): Promise<void> {
        const lifecycle = await this.ensureImageLifecycleAlive(inspectId)
        if (lifecycle.imageIdentifierNormalized.length === 0) {
            return
        }

        await this.runOnDatabase(
            this.scans.save({
                imageId: inspectId,
                imageIdentifierNormalized: lifecycle.imageIdentifierNormalized,
                imageGeneration: lifecycle.imageGeneration,
                scanHash: computeScanHash(
                    lifecycle.imageIdentifierNormalized,
                    lifecycle.imageGeneration,
                    scanResult
                ),
                scan: scanResult,
            })
        )
    }

    /** Run a lifecycle query against the shared runtime database the Nest module owns. */
    private runOnDatabase<A, E>(
        effect: Effect.Effect<A, E, RuntimeDb | RuntimeDatabasePort>
    ): Promise<A> {
        return runPromiseUnwrapped(
            effect.pipe(
                Effect.provideService(RuntimeDb, RuntimeDb.live),
                Effect.provideService(
                    RuntimeDatabasePort,
                    this.globalDatabaseService
                )
            )
        )
    }

    private formatError(error: unknown): string {
        return error instanceof Error ? error.message : String(error)
    }

    async listImages(input: DockerImageListInput) {
        const mapped = await runPromiseUnwrapped(
            this.images.list.pipe(
                Effect.provideService(DockerEngine, this.dockerEngine)
            )
        )

        const filtered = mapped.filter((item) => {
            const registryMatch = matchString(
                item.registry,
                getFilterEntry(input, 'registry')
            )
            const repositoryMatch = matchString(
                item.repository,
                getFilterEntry(input, 'repository')
            )
            const tagMatch = matchString(
                item.tag ?? '',
                getFilterEntry(input, 'tag')
            )
            return registryMatch && repositoryMatch && tagMatch
        })

        const sorted = sortItems(filtered, input, (item, sortBy) => {
            switch (sortBy) {
                case 'createdAt':
                    return item.createdAt
                case 'registry':
                    return item.registry
                case 'repository':
                    return item.repository
                case 'lastSeenAt':
                default:
                    return item.lastSeenAt
            }
        })

        return paginate(sorted, input)
    }

    async listNetworks(input: DockerNetworkListInput) {
        const mapped = await runPromiseUnwrapped(
            this.networks.list.pipe(
                Effect.provideService(DockerEngine, this.dockerEngine)
            )
        )

        const filtered = mapped.filter((item) => {
            const nameMatch = matchString(
                item.name,
                getFilterEntry(input, 'name')
            )
            const driverMatch = matchEq(
                item.driver,
                getFilterEntry(input, 'driver')
            )
            const scopeMatch = matchEq(
                item.scope,
                getFilterEntry(input, 'scope')
            )
            return nameMatch && driverMatch && scopeMatch
        })

        const sorted = sortItems(filtered, input, (item, sortBy) => {
            switch (sortBy) {
                case 'name':
                    return item.name
                case 'createdAt':
                    return item.createdAt
                case 'updatedAt':
                default:
                    return item.updatedAt
            }
        })

        return paginate(sorted, input)
    }

    async listVolumes(input: DockerVolumeListInput) {
        const mapped = await runPromiseUnwrapped(
            this.volumes.list.pipe(
                Effect.provideService(DockerEngine, this.dockerEngine)
            )
        )

        const filtered = mapped.filter((item) => {
            const nameMatch = matchString(
                item.name,
                getFilterEntry(input, 'name')
            )
            const driverMatch = matchEq(
                item.driver,
                getFilterEntry(input, 'driver')
            )
            return nameMatch && driverMatch
        })

        const sorted = sortItems(filtered, input, (item, sortBy) => {
            switch (sortBy) {
                case 'name':
                    return item.name
                case 'createdAt':
                    return item.createdAt
                case 'updatedAt':
                default:
                    return item.updatedAt
            }
        })

        return paginate(sorted, input)
    }

    async listRegistries(input: DockerRegistryListInput) {
        const images = await this.listImages({
            limit: 10_000,
            offset: 0,
            sortBy: 'lastSeenAt',
            sortDirection: 'desc',
            filter: {},
        })

        const mapped = deriveRegistries(images.data)

        const filtered = mapped.filter((item) => {
            const nameMatch = matchString(
                item.name,
                getFilterEntry(input, 'name')
            )
            const statusMatch = matchEq(
                item.status,
                getFilterEntry(input, 'status')
            )
            const primaryMatch = matchEq(
                item.isPrimary,
                getFilterEntry(input, 'isPrimary')
            )
            return nameMatch && statusMatch && primaryMatch
        })

        const sorted = sortItems(filtered, input, (item, sortBy) => {
            switch (sortBy) {
                case 'name':
                    return item.name
                case 'url':
                    return item.url
                case 'createdAt':
                    return item.createdAt
                case 'updatedAt':
                default:
                    return item.updatedAt
            }
        })

        return paginate(sorted, input)
    }

    async listStacks(input: DockerStackListInput) {
        const rawContainers = await this.listRawContainers()

        const mapped = groupContainersIntoStacks(
            rawContainers.map((raw) => ({
                stackName: stackNameOf(raw.Labels),
                container: this.toDockerContainer(raw),
            })),
            new Date().toISOString()
        )

        const filtered = mapped.filter((item) => {
            const nameMatch = matchString(
                item.name,
                getFilterEntry(input, 'name')
            )
            const statusMatch = matchEq(
                item.status,
                getFilterEntry(input, 'status')
            )
            const projectMatch = matchEq(
                item.projectId,
                getFilterEntry(input, 'projectId')
            )
            return nameMatch && statusMatch && projectMatch
        })

        const sorted = sortItems(filtered, input, (item, sortBy) => {
            switch (sortBy) {
                case 'name':
                    return item.name
                case 'projectId':
                    return item.projectId
                case 'createdAt':
                    return item.createdAt
                case 'updatedAt':
                default:
                    return item.updatedAt
            }
        })

        return paginate(sorted, input)
    }

    async getRuntimeCatalogSnapshot(): Promise<DockerRuntimeCatalog> {
        const [containers, images, networks, volumes, registries, stacks] =
            await Promise.all([
                this.listContainers({
                    limit: 500,
                    offset: 0,
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
                this.listImages({
                    limit: 500,
                    offset: 0,
                    sortBy: 'lastSeenAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
                this.listNetworks({
                    limit: 500,
                    offset: 0,
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
                this.listVolumes({
                    limit: 500,
                    offset: 0,
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
                this.listRegistries({
                    limit: 500,
                    offset: 0,
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
                this.listStacks({
                    limit: 500,
                    offset: 0,
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    filter: {},
                }),
            ])

        return dockerRuntimeCatalogSchema.parse({
            containers: containers.data,
            images: images.data,
            networks: networks.data,
            volumes: volumes.data,
            registries: registries.data,
            stacks: stacks.data,
        })
    }
}
