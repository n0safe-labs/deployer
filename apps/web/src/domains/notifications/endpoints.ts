import { orpc } from '@/lib/orpc'

/**
 * Notification delivery endpoints (`OBS-013`).
 *
 * These are the only delivery surfaces the API exposes: channel CRUD plus a real
 * test send. Delivery attempts are recorded but no procedure lists them, and the
 * attention inbox is a separate contract (`orpc.attention`), so this module does
 * not invent a read (see `docs/audit-2026-10-25/roadmap/web.md` WEB-076).
 */
export const notificationEndpoints = {
    list: orpc.push.channels.list,
    create: orpc.push.channels.create,
    update: orpc.push.channels.update,
    remove: orpc.push.channels.delete,
    test: orpc.push.channels.test,
} as const
