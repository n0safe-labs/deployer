import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { topologyEndpoints } from './endpoints'

/**
 * Creating a service moves the services list, the groups tree and (for the
 * hooks that also persist a drafted release policy) the release-policy scope.
 *
 * `composeReviewPlan` / `composeReviewApply` have no entry: they are plain
 * async functions (not hooks), so there is no query client to invalidate
 * with here — their caller (`components/compose-review.tsx`) invalidates the
 * review read itself after they resolve, exactly as before.
 */
export const topologyInvalidations = defineInvalidations(topologyEndpoints, {
    servicesCreate: () => [
        orpc.services.key(),
        orpc.groups.key(),
        orpc.releases.policy.key(),
    ],
})
