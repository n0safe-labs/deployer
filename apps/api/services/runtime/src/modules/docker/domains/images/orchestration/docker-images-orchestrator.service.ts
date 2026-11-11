import { AppLogger } from '@deployer/logger'
import type { DockerImageInspectQueryInput } from '@deployer/runtime-contracts/modules/docker/images/inspect'
import type { DockerImageListInput } from '@deployer/runtime-contracts/modules/docker/images/list'
import type { DockerImageInspectStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/images/stream-inspect'

import type { DockerImagesApplicationService } from '../application/docker-images-application.service'

/** Built by a factory in `DockerImagesModule`. */
export class DockerImagesOrchestratorService {
    private readonly apiLogger = new AppLogger('api').scope(
        DockerImagesOrchestratorService.name
    )
    private readonly scopedLogger = this.apiLogger.log

    private readonly debugLogger = this.apiLogger.createContextFilterLogger({
        defaultClassName: DockerImagesOrchestratorService.name,
        filterEnvVar: 'APP_DEBUG_CONTEXT_FILTER',
        channel: 'docker-images-orchestrator',
    })

    constructor(
        private readonly dockerImagesApplicationService: DockerImagesApplicationService
    ) {}

    async inspectImage(input: DockerImageInspectQueryInput) {
        this.debug('DockerImagesOrchestratorService.inspectImage', {
            imageId: input.imageId,
        })

        return this.dockerImagesApplicationService.inspectImage(input)
    }

    streamImageInspect(input: DockerImageInspectStreamQueryInput) {
        this.debug('DockerImagesOrchestratorService.streamImageInspect', {
            imageId: input.imageId,
            refreshIntervalMs: input.refreshIntervalMs,
        })

        return this.dockerImagesApplicationService.streamImageInspect(input)
    }

    listImages(input: DockerImageListInput = {} as DockerImageListInput) {
        this.debug('DockerImagesOrchestratorService.listImages', {
            limit: input.limit,
            offset: input.offset,
            hasFilter: Boolean(input.filter),
        })

        return this.dockerImagesApplicationService.listImages(input)
    }

    private debug(source: string, context?: Record<string, unknown>): void {
        this.scopedLogger.info(
            `[docker-images-orchestrator] ${source}`,
            context ?? {}
        )
        this.debugLogger.debug(source, context)
    }
}
