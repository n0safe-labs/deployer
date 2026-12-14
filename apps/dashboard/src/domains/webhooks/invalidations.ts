import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { webhooksEndpoints } from './endpoints'

/** Every write, test or rotation moves the one webhooks scope. */
const WEBHOOK_KEYS = () => [orpc.webhooks.key()]

export const webhooksInvalidations = defineInvalidations(webhooksEndpoints, {
    create: WEBHOOK_KEYS,
    update: WEBHOOK_KEYS,
    delete: WEBHOOK_KEYS,
    test: WEBHOOK_KEYS,
    rotateSecret: WEBHOOK_KEYS,
    redeliver: WEBHOOK_KEYS,
})
