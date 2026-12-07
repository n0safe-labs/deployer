import type { DockerRepository } from '../../facade/docker.repository'

/** Built by a factory in `DockerRepositoriesModule`. */
export class DockerImageSecurityRepository {
    constructor(private readonly dockerRepository: DockerRepository) {}

    streamImageSecurityScan(
        ...args: Parameters<DockerRepository['streamImageSecurityScan']>
    ): ReturnType<DockerRepository['streamImageSecurityScan']> {
        return this.dockerRepository.streamImageSecurityScan(...args)
    }

    getPersistedImageSecurityScan(
        ...args: Parameters<DockerRepository['getPersistedImageSecurityScan']>
    ): ReturnType<DockerRepository['getPersistedImageSecurityScan']> {
        return this.dockerRepository.getPersistedImageSecurityScan(...args)
    }

    listImageSecurityScanHistory(
        ...args: Parameters<DockerRepository['listImageSecurityScanHistory']>
    ): ReturnType<DockerRepository['listImageSecurityScanHistory']> {
        return this.dockerRepository.listImageSecurityScanHistory(...args)
    }

    ensureImageAutoScanEligibility(
        ...args: Parameters<DockerRepository['ensureImageAutoScanEligibility']>
    ): ReturnType<DockerRepository['ensureImageAutoScanEligibility']> {
        return this.dockerRepository.ensureImageAutoScanEligibility(...args)
    }

    reconcileImageLifecycleWithActiveSet(
        ...args: Parameters<
            DockerRepository['reconcileImageLifecycleWithActiveSet']
        >
    ): ReturnType<DockerRepository['reconcileImageLifecycleWithActiveSet']> {
        return this.dockerRepository.reconcileImageLifecycleWithActiveSet(
            ...args
        )
    }
}
