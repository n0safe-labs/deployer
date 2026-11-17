import { orpc } from '@/lib/orpc'

/**
 * Notification delivery endpoints (`OBS-013`).
 *
 * These are the only notification surfaces the API exposes: channel CRUD plus a
 * real test send. There is no inbox/unread/history read (see
 * `docs/audit-2026-10-25/roadmap/web.md` WEB-076), so the UI does not invent one.
 */
export const notificationEndpoints = {
    list: orpc.push.channels.list,
    create: orpc.push.channels.create,
    update: orpc.push.channels.update,
    remove: orpc.push.channels.delete,
    test: orpc.push.channels.test,
} as const
