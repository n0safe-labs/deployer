import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { notificationEndpoints } from './endpoints'

/** Any channel change makes the list stale; a test send changes nothing the list shows. */
export const notificationInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof notificationEndpoints,
        InvalidationConfig<typeof notificationEndpoints>
    >
> = defineInvalidations(notificationEndpoints, {
    create: ({ keys }) => [keys.list()],
    update: ({ keys }) => [keys.list()],
    remove: ({ keys }) => [keys.list()],
    // A test writes a ledger row before it returns: the "last attempt" column
    // and the ledger both read it, so both go stale.
    test: ({ keys }) => [keys.deliveries()],
})
