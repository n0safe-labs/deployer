import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { attentionEndpoints } from '@/domains/attention/endpoints'

import { approvalEndpoints } from './endpoints'

/**
 * Approval cache invalidations.
 *
 * A decision leaves the queue and changes the inbox row that raised it (one
 * approval may be the last one a request needs); a new request is an inbox row
 * the moment it is filed. Both writes name both reads, so the caller no longer
 * has to remember to reload either (§6.5).
 */
export const approvalInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof approvalEndpoints,
        InvalidationConfig<typeof approvalEndpoints>
    >
> = defineInvalidations(approvalEndpoints, {
    decide: ({ keys }) => [keys.list(), attentionEndpoints.list.key()],
    request: ({ keys }) => [keys.list(), attentionEndpoints.list.key()],
})
