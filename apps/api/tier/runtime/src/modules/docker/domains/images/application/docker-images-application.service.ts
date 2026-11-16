import type {
    DockerImageInspectDetail,
    DockerImageSecurityScanEvent,
} from '@deployer/contracts-entities'
import type { DockerError } from '@deployer/docker'
import type { DockerImageInspectQueryInput } from '@deployer/runtime-contracts/modules/docker/images/inspect'
import type { DockerImageListInput } from '@deployer/runtime-contracts/modules/docker/images/list'
import type { DockerImageInspectStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/images/stream-inspect'
import type { DockerImageSecurityScanStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/security/scanning/images/stream'

import type { DockerRuntimeStreamOrchestratorService } from '../../../common/runtime/docker-runtime-stream-orchestrator.service'
import type { DockerImageCatalogRepository } from '../../../repositories/images/catalog/docker-image-catalog.repository'
import type {
    DockerImageSecurityScanServiceShape,
    EnsureImageSecurityScanOptions,
    EnsureImageSecurityScanResult,
} from '../security/docker-image-security-scan.service'
import type { Effect, Stream } from 'effect'

/** Built by a factory in `DockerImagesModule`. */
export class DockerImagesApplicationService {
    constructor(
        private readonly dockerImageCatalogRepository: DockerImageCatalogRepository,
        private readonly dockerRuntimeStreamOrchestratorService: DockerRuntimeStreamOrchestratorService,
        private readonly dockerImageSecurityScanService: DockerImageSecurityScanServiceShape
    ) {}

    async inspectImage(
        input: DockerImageInspectQueryInput
    ): Promise<DockerImageInspectDetail> {
        return this.dockerImageCatalogRepository.inspectImage(
            input.imageId.trim()
        )
    }

    streamImageInspect(
        input: DockerImageInspectStreamQueryInput
    ): Stream.Stream<DockerImageInspectDetail, DockerError> {
        return this.dockerRuntimeStreamOrchestratorService.streamImageInspect(
            input
        )
    }

    streamImageSecurityScan(
        input: DockerImageSecurityScanStreamQueryInput
    ): Effect.Effect<Stream.Stream<DockerImageSecurityScanEvent, unknown>> {
        return this.dockerImageSecurityScanService.streamImageSecurityScan(
            input
        )
    }

    ensureImageSecurityScan(
        input: DockerImageSecurityScanStreamQueryInput,
        options: EnsureImageSecurityScanOptions = {}
    ): Promise<EnsureImageSecurityScanResult> {
        return this.dockerImageSecurityScanService.ensureImageSecurityScan(
            input,
            options
        )
    }

    async listImages(input: DockerImageListInput) {
        return this.dockerImageCatalogRepository.listImages(input)
    }
}
