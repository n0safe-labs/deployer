import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { configSourceEndpoints } from './endpoints'

/**
 * Applying or rolling back moves the live state and the head the surface shows,
 * so the whole config-source read set is stale — not only the status.
 */
export const configSourceInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof configSourceEndpoints,
        InvalidationConfig<typeof configSourceEndpoints>
    >
> = defineInvalidations(configSourceEndpoints, {
    apply: ({ keys }) => [
        keys.status(),
        keys.history(),
        keys.diff(),
        keys.plan(),
    ],
    rollback: ({ keys }) => [
        keys.status(),
        keys.history(),
        keys.diff(),
        keys.plan(),
    ],
})
