import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { sourceEndpoints } from './endpoints'

/** After a release-policy write, every release-policy read for it is stale. */
export const sourceInvalidations = defineInvalidations(sourceEndpoints, {
    policyWrite: () => [orpc.releases.policy.key()],
})
