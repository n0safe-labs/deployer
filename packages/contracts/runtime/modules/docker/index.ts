import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { dockerCleanupContract } from './cleanup'
import {
    dockerContainersContract,
    dockerContainerCreateDirectoryContract,
    dockerContainerDeletePathContract,
    dockerContainerFilesContract,
    dockerListContainersContract,
    dockerListContainersGroupedContract,
    dockerContainerLogsStreamContract,
    dockerContainerLinkedListContract,
    dockerContainerProcessLogsStreamContract,
    dockerContainerProcessesContract,
    dockerContainerProcessesStreamContract,
    dockerContainerReadFileContract,
    dockerContainerRenamePathContract,
    dockerContainerInspectContract,
    dockerContainerRuntimeActionContract,
    dockerContainerInspectStreamContract,
    dockerContainerTerminalCloseContract,
    dockerContainerTerminalInputContract,
    dockerContainerTerminalOpenContract,
    dockerContainerTerminalStreamContract,
    dockerContainerWriteFileContract,
} from './containers'
import {
    dockerEntityContract,
    dockerEntityStreamContract,
    dockerEntityInspectContract,
    dockerEntityListContract,
    dockerEntityListInputSchema,
    dockerEntityInspectInputSchema,
    dockerEntityStreamInputSchema,
} from './entity'
import {
    dockerImagesContract,
    dockerImageInspectContract,
    dockerImageSecurityScanStreamContract,
    dockerImageSecurityScanHistoryContract,
    dockerImageInspectStreamContract,
    dockerListImagesContract,
} from './images'
import { dockerNetworksContract, dockerListNetworksContract } from './networks'
import {
    dockerRuntimeContract,
    dockerRuntimeEventsStreamContract,
    dockerRuntimeSnapshotContract,
} from './runtime'
import { dockerSwarmDataContract } from './swarm'
import { dockerVolumesContract, dockerListVolumesContract } from './volumes'

export const dockerContract = oc
    .meta(openapi({ tags: ['Core Docker'], prefix: '/docker' }))
    .router({
        cleanup: dockerCleanupContract,
        containers: dockerContainersContract,
        images: dockerImagesContract,
        networks: dockerNetworksContract,
        volumes: dockerVolumesContract,
        runtime: dockerRuntimeContract,
        entity: dockerEntityContract,
        swarmData: dockerSwarmDataContract,
    })

export * from './cleanup'
export * from './swarm'
export { composeStacksContract } from './stacks/contracts'
export * from './stacks'

export type DockerContract = typeof dockerContract

export {
    dockerContainersContract,
    dockerContainerCreateDirectoryContract,
    dockerContainerDeletePathContract,
    dockerContainerFilesContract,
    dockerListContainersContract,
    dockerListContainersGroupedContract,
    dockerContainerLogsStreamContract,
    dockerContainerLinkedListContract,
    dockerContainerProcessLogsStreamContract,
    dockerContainerProcessesContract,
    dockerContainerProcessesStreamContract,
    dockerContainerReadFileContract,
    dockerContainerRenamePathContract,
    dockerContainerInspectContract,
    dockerContainerRuntimeActionContract,
    dockerContainerInspectStreamContract,
    dockerContainerTerminalCloseContract,
    dockerContainerTerminalInputContract,
    dockerContainerTerminalOpenContract,
    dockerContainerTerminalStreamContract,
    dockerContainerWriteFileContract,
    dockerImagesContract,
    dockerImageInspectContract,
    dockerImageSecurityScanStreamContract,
    dockerImageSecurityScanHistoryContract,
    dockerImageInspectStreamContract,
    dockerListImagesContract,
    dockerNetworksContract,
    dockerListNetworksContract,
    dockerVolumesContract,
    dockerListVolumesContract,
    dockerRuntimeContract,
    dockerRuntimeEventsStreamContract,
    dockerRuntimeSnapshotContract,
    dockerEntityContract,
    dockerEntityListContract,
    dockerEntityInspectContract,
    dockerEntityStreamContract,
    dockerEntityListInputSchema,
    dockerEntityInspectInputSchema,
    dockerEntityStreamInputSchema,
}

export type {
    DockerEntityListInput,
    DockerEntityInspectInput,
    DockerEntityStreamInput,
} from './entity'
