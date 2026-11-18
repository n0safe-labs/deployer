import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceOps } from './shared'

export const serviceDeleteContract = serviceOps
    .delete()
    .errors((e) => [
        // 404 for unknown service id; 409 when a service outside the deleted
        // subtree marks this one (or a descendant) as a REQUIRED dependency.
        ...standardDomainErrorContracts(e),
    ])
    .build()
