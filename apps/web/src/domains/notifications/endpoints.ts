import { orpc } from '@/lib/orpc'

/**
 * Notification delivery endpoints (`OBS-013`).
 *
 * These are the delivery surfaces the API exposes: channel CRUD, a real test send
 * and the attempt ledger that send writes to. The attention inbox is a separate
 * contract (`orpc.attention`), so this module does not invent a read.
 */
export const notificationEndpoints = {
    list: orpc.push.channels.list,
    create: orpc.push.channels.create,
    update: orpc.push.channels.update,
    remove: orpc.push.channels.delete,
    test: orpc.push.channels.test,
    deliveries: orpc.push.channels.deliveries,
} as const
