'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { notificationOrpc } from './client'
import { notificationsEndpoints } from './endpoints'

/**
 * The full original invalidation list per write, preserved exactly.
 *
 * Before the trio migration every route write invalidated `[ROUTES]`, where
 * `ROUTES` was `notificationOrpc.routes.key()`, and `acknowledge` invalidated
 * `[ACKS]` = `notificationOrpc.acks.key()`. Each entry below lists the read
 * leaf key via `keys.<op>()` plus that verbatim namespace key, so the
 * breadth is kept, not narrowed to a single leaf (the declarative precedent).
 * No cross-domain keys: every original target is a notifications scope.
 */
export const notificationsInvalidations = defineInvalidations(
    notificationsEndpoints,
    {
        routeCreate: ({ keys }) => [
            keys.routes(),
            notificationOrpc.routes.key(),
        ],
        routeUpdate: ({ keys }) => [
            keys.routes(),
            notificationOrpc.routes.key(),
        ],
        routeDelete: ({ keys }) => [
            keys.routes(),
            notificationOrpc.routes.key(),
        ],
        acknowledge: ({ keys }) => [keys.acks(), notificationOrpc.acks.key()],
    }
)
