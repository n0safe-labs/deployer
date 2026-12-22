import { orpc } from '@/lib/orpc'

/** The inbound webhook admin procedures, flat-aliased over the BFF contract. */
export const inboundWebhooksEndpoints = {
    list: orpc.inboundWebhooks.list,
    get: orpc.inboundWebhooks.get,
    create: orpc.inboundWebhooks.create,
    update: orpc.inboundWebhooks.update,
    enable: orpc.inboundWebhooks.enable,
    disable: orpc.inboundWebhooks.disable,
    rotateSecret: orpc.inboundWebhooks.rotateSecret,
    delete: orpc.inboundWebhooks.delete,
    test: orpc.inboundWebhooks.test,
    listEvents: orpc.inboundWebhooks.listEvents,
    getEvent: orpc.inboundWebhooks.getEvent,
} as const

export type InboundWebhooksEndpoints = typeof inboundWebhooksEndpoints
