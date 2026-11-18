import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { roleEndpoints } from './endpoints'

/**
 * Role domain cache invalidations (MF-08): every write changes the catalogue
 * the matrix and the pickers read, so each one names `list` — not just `delete`.
 */
export const roleInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof roleEndpoints,
        InvalidationConfig<typeof roleEndpoints>
    >
> = defineInvalidations(roleEndpoints, {
    create: ({ keys }) => [keys.list()],
    update: ({ keys }) => [keys.list()],
    remove: ({ keys }) => [keys.list()],
})
