import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { serviceAddDependencyContract } from './add'
import { serviceDependencyGraphContract } from './graph'
import { serviceGetDependenciesContract } from './list'
import { serviceRemoveDependencyContract } from './remove'
import { serviceUpdateDependencyContract } from './update'

export const serviceDependenciesContract = oc
    .meta(openapi({ tags: ['Service Dependencies'] }))
    .router({
        list: serviceGetDependenciesContract,
        graph: serviceDependencyGraphContract,
        add: serviceAddDependencyContract,
        update: serviceUpdateDependencyContract,
        remove: serviceRemoveDependencyContract,
    })

export {
    serviceGetDependenciesContract,
    serviceDependencyGraphContract,
    serviceAddDependencyContract,
    serviceUpdateDependencyContract,
    serviceRemoveDependencyContract,
}

export {
    serviceDependenciesListOutputSchema,
    dependencyEdgeSchema,
} from './list'

export {
    serviceDependencyAddBodySchema,
    serviceDependencyAddOutputSchema,
} from './add'

export {
    serviceDependencyUpdateBodySchema,
    serviceDependencyUpdateOutputSchema,
} from './update'

export {
    resolvedDependencyEdgeSchema,
    serviceDependencyGraphOutputSchema,
} from './graph'

export {
    serviceDependencyTargetModeSchema,
    serviceDependencySeedSchema,
    serviceDependencyLifecycleSchema,
    serviceDependencyLinkSchema,
    serviceDependencyLinkValueSchema,
    serviceDependencyTargetConfigSchema,
    defaultServiceDependencyTargetConfig,
    readServiceDependencyTargetConfig,
    cascadeDisposition,
} from './shared'

export type { ServiceDependencyTargetConfig } from './shared'
