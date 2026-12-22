import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { inboundWebhooksEndpoints } from './endpoints'

/** Every write, test or rotation moves the inbound webhook endpoints and event ledger. */
const INBOUND_KEYS = () => [orpc.inboundWebhooks.key()]

export const inboundWebhooksInvalidations = defineInvalidations(
    inboundWebhooksEndpoints,
    {
        create: INBOUND_KEYS,
        update: INBOUND_KEYS,
        enable: INBOUND_KEYS,
        disable: INBOUND_KEYS,
        rotateSecret: INBOUND_KEYS,
        delete: INBOUND_KEYS,
        test: INBOUND_KEYS,
    }
)
