import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Heartbeat monitor notification delivery ledger and test-send surface.
 *
 * Kept in its own contract module so the existing heartbeat-monitor contract
 * stays untouched; the BFF router composes it beside `monitorsContract` under a
 * separate namespace. Every exported symbol is prefixed `heartbeatNotification…`
 * so the BFF barrel can re-export this module without collisions.
 */

export const HEARTBEAT_NOTIFICATION_ROUTE_DEPENDENCY = 'notification-route'
export const HEARTBEAT_NOTIFICATION_CHANNEL_DEPENDENCY = 'notification-channel'
export const HEARTBEAT_NOTIFICATION_MANUAL_PATH =
    'Configure a notification route for heartbeat.late, heartbeat.down and heartbeat.recovered in Settings → Notifications with at least one configured channel; the monitor timeline and ping history stay visible meanwhile.'
export const HEARTBEAT_NOTIFICATION_CHANNEL_MANUAL_PATH =
    'Configure a notification channel in Settings → Notifications (or pick a different channel) and retry the test; no message was sent.'

export const heartbeatNotificationDeliveryKindSchema = z.enum([
    'late',
    'down',
    'recovered',
    'test',
])
export type HeartbeatNotificationDeliveryKind = z.output<
    typeof heartbeatNotificationDeliveryKindSchema
>

export const heartbeatNotificationDeliveryStatusSchema = z.enum([
    'pending',
    'delivered',
    'failed',
    'suppressed',
    'not_configured',
])
export type HeartbeatNotificationDeliveryStatus = z.output<
    typeof heartbeatNotificationDeliveryStatusSchema
>

export const heartbeatNotificationDeliverySchema = z.object({
    id: z.uuid(),
    monitorId: z.uuid(),
    /** The heartbeat timeline event id, or a deterministic test event id. */
    eventId: z.uuid(),
    /** Deterministic id passed to the dispatcher's delivery ledger. */
    deliveryEventId: z.uuid(),
    kind: heartbeatNotificationDeliveryKindSchema,
    channelId: z.uuid().nullable(),
    routeId: z.uuid().nullable(),
    status: heartbeatNotificationDeliveryStatusSchema,
    attempts: z.number().int().nonnegative(),
    nextAttemptAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    statusCode: z.number().int().nullable(),
    deliveredAt: z.iso.datetime().nullable(),
    occurredAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type HeartbeatNotificationDelivery = z.output<
    typeof heartbeatNotificationDeliverySchema
>

export const heartbeatNotificationDeliveriesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type HeartbeatNotificationDeliveriesQuery = z.output<
    typeof heartbeatNotificationDeliveriesQuerySchema
>

export const heartbeatNotificationDeliveriesSchema = z.object({
    items: z.array(heartbeatNotificationDeliverySchema),
    limit: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
})
export type HeartbeatNotificationDeliveries = z.output<
    typeof heartbeatNotificationDeliveriesSchema
>

export const heartbeatNotificationTestSendSchema = z.object({
    channelId: z.uuid(),
    /**
     * Caller-supplied idempotency key scoped to `(monitor, channel)`. Repeated
     * calls with the same key return the persisted delivery instead of sending
     * again; omitted keys are server-generated per request.
     */
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
})
export type HeartbeatNotificationTestSend = z.output<
    typeof heartbeatNotificationTestSendSchema
>

const deliveriesOps = standard.zod(
    heartbeatNotificationDeliveriesSchema,
    'heartbeatNotificationDeliveries'
)
const testSendOps = standard.zod(
    heartbeatNotificationDeliverySchema,
    'heartbeatNotificationTestSend'
)

const idParams = z.object({ id: z.uuid() })

export const heartbeatNotificationDeliveriesContract = deliveriesOps
    .list()
    .path('/monitors/{id}/notifications')
    .input((b) =>
        b.params(idParams).query(heartbeatNotificationDeliveriesQuerySchema)
    )
    .output(heartbeatNotificationDeliveriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatNotificationTestSendContract = testSendOps
    .create()
    .path('/monitors/{id}/notifications/test')
    .input((b) => b.params(idParams).body(heartbeatNotificationTestSendSchema))
    .output(heartbeatNotificationDeliverySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatNotificationsContract = oc.router({
    listDeliveries: heartbeatNotificationDeliveriesContract,
    testSend: heartbeatNotificationTestSendContract,
})

export type HeartbeatNotificationsContract =
    typeof heartbeatNotificationsContract
