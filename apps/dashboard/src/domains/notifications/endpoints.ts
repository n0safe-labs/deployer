'use client'

import { notificationOrpc } from './client'

/**
 * The notifications routing oRPC endpoints, flat by operation.
 *
 * The reads (`routes`, `acks`) ride along so `invalidations.ts` can derive
 * their keys from this record; the writes are the four the routing screen's
 * toast hooks call (`routeCreate`, `routeUpdate`, `routeDelete`,
 * `acknowledge`).
 *
 * `preferences` / `updatePreferences` belong to the personal-preferences
 * screen, and `digests` / `digestFlush` stay on the route-local client:
 * `useFlushDigests` is deliberately a bare `useMutation` (its typed per-channel
 * outcome is a result, not a toast success), so neither leaf is needed here.
 */
export const notificationsEndpoints = {
    routes: notificationOrpc.routes,
    routeCreate: notificationOrpc.routeCreate,
    routeUpdate: notificationOrpc.routeUpdate,
    routeDelete: notificationOrpc.routeDelete,
    acks: notificationOrpc.acks,
    acknowledge: notificationOrpc.acknowledge,
} as const

export type NotificationsEndpoints = typeof notificationsEndpoints
