import { orpc } from '@/lib/orpc'

/** The webhooks domain's oRPC endpoints, flat-aliased. */
export const webhooksEndpoints = {
    list: orpc.webhooks.list,
    deliveries: orpc.webhooks.deliveries,
    delivery: orpc.webhooks.delivery,
    create: orpc.webhooks.create,
    update: orpc.webhooks.update,
    delete: orpc.webhooks.delete,
    test: orpc.webhooks.test,
    rotateSecret: orpc.webhooks.rotateSecret,
    redeliver: orpc.webhooks.redeliver,
} as const

export type WebhooksEndpoints = typeof webhooksEndpoints
