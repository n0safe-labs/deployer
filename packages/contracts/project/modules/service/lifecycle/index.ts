import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { serviceDeletionImpactContract } from './deletion-impact'
import { serviceToggleActiveContract } from './toggle-active'

export const serviceLifecycleContract = oc
    .meta(openapi({ tags: ['Service Lifecycle'] }))
    .router({
        toggleActive: serviceToggleActiveContract,
        deletionImpact: serviceDeletionImpactContract,
    })

export { serviceToggleActiveContract, serviceDeletionImpactContract }
