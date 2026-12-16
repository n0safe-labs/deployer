import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { dockerContainerProcessesContract } from './list'
import { dockerContainerProcessSignalContract } from './signal'

export const dockerContainerProcessesNamespaceContract = oc
    .meta(
        openapi({ tags: ['Docker Container Processes'], prefix: '/processes' })
    )
    .router({
        list: dockerContainerProcessesContract,
        signal: dockerContainerProcessSignalContract,
    })

export {
    dockerContainerProcessesContract,
    dockerContainerProcessSignalContract,
}
