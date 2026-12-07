import { Context } from 'effect'

import { AppLogger } from '@n0safe-labs/logger'

import type { DockerContainerInspectStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/containers/shared'
import type { DockerRuntimeActivityStreamInput } from '@deployer/runtime-contracts/modules/docker/runtime/activity-stream'
import type { DockerRuntimeEventsStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/runtime/shared'

import type { DockerRuntimeActivityDomainService } from './docker-runtime-activity-domain.service'
import type { DockerRuntimeStreamOrchestratorService } from '../../../common/runtime/docker-runtime-stream-orchestrator.service'

class DockerRuntimeOrchestratorServiceImpl {
    private readonly apiLogger = new AppLogger('api').scope(
        DockerRuntimeOrchestratorServiceImpl.name
    )
    private readonly scopedLogger = this.apiLogger.log

    private readonly debugLogger = this.apiLogger.createContextFilterLogger({
        defaultClassName: DockerRuntimeOrchestratorServiceImpl.name,
        filterEnvVar: 'APP_DEBUG_CONTEXT_FILTER',
        channel: 'docker-runtime-orchestrator',
    })

    constructor(
        private readonly dockerRuntimeActivityDomainService: DockerRuntimeActivityDomainService,
        private readonly dockerRuntimeStreamOrchestratorService: DockerRuntimeStreamOrchestratorService
    ) {}

    stream(input: DockerRuntimeEventsStreamQueryInput) {
        this.debug('DockerRuntimeOrchestratorService.stream', {
            since: input.since,
            until: input.until,
            hasFilter: Boolean(input.filter),
        })

        return this.dockerRuntimeActivityDomainService.stream(input)
    }

    streamRuntimeActivities(input: DockerRuntimeActivityStreamInput = {}) {
        this.debug('DockerRuntimeOrchestratorService.streamRuntimeActivities', {
            source: input.source,
            action: input.action,
        })

        return this.dockerRuntimeActivityDomainService.streamActivities(input)
    }

    streamContainerInspect(input: DockerContainerInspectStreamQueryInput) {
        return this.dockerRuntimeStreamOrchestratorService.streamContainerInspect(
            input
        )
    }

    private debug(source: string, context?: Record<string, unknown>): void {
        this.scopedLogger.info(
            `[docker-runtime-orchestrator] ${source}`,
            context ?? {}
        )
        this.debugLogger.debug(source, context)
    }
}

/** The shape IS the implementation, derived rather than restated. */
export type DockerRuntimeOrchestratorShape =
    DockerRuntimeOrchestratorServiceImpl

/**
 * The runtime's streams, as an Effect service: a procedure yields it instead of taking it in a constructor.
 *
 * Every method returns the stream its collaborator builds, so a `.effect()` handler returns it and the boundary converts
 * it once — there is no Observable to carry.
 */
export class DockerRuntimeOrchestratorService extends Context.Service<
    DockerRuntimeOrchestratorService,
    DockerRuntimeOrchestratorShape
>()('runtime/DockerRuntimeOrchestratorService') {
    static readonly live = DockerRuntimeOrchestratorServiceImpl
}
