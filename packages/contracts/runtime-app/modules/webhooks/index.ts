import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    WEBHOOKS_FEATURE,
    WEBHOOKS_FEATURE_SCOPES,
    WEBHOOKS_MANAGE_SCOPE,
    WEBHOOKS_PROCEDURE_REGISTRY_ADDITIONS,
    WEBHOOKS_READ_SCOPE,
} from './registry'

export const runtimeWebhookRefusalSchema = z.object({
    code: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
    message: z.string(),
})

export type RuntimeWebhookRefusal = z.infer<typeof runtimeWebhookRefusalSchema>

const runtimeWebhookEventFiltersSchema = z
    .array(z.string().trim().min(1).max(200))
    .max(50)
    .default(['*'])

export const runtimeWebhookEndpointSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    eventFilters: z.array(z.string()),
    maxBodyBytes: z.number().int(),
    rateLimitPerMinute: z.number().int(),
    forwardTimeoutMs: z.number().int(),
    publicPath: z.string().nullable(),
    publicBaseUrlConfigured: z.boolean(),
    signingSecretRotatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeWebhookEndpoint = z.infer<
    typeof runtimeWebhookEndpointSchema
>

export const runtimeWebhookEndpointCreateInputSchema = z
    .object({
        name: z.string().trim().min(1).max(100),
        enabled: z.boolean().default(true),
        eventFilters: runtimeWebhookEventFiltersSchema,
        maxBodyBytes: z.number().int().min(256).max(1048576).default(65536),
        rateLimitPerMinute: z.number().int().min(1).max(10000).default(60),
        forwardTimeoutMs: z.number().int().min(100).max(60000).default(10000),
    })
    .strict()

export type RuntimeWebhookEndpointCreateInput = z.input<
    typeof runtimeWebhookEndpointCreateInputSchema
>

export const runtimeWebhookEndpointCreateSchema = z.object({
    endpoint: runtimeWebhookEndpointSchema,
    publicToken: z.string(),
    publicPath: z.string(),
    signingSecret: z.string(),
    webhookSecretHeader: z.string(),
    signatureHeader: z.string(),
})

export type RuntimeWebhookEndpointCreate = z.infer<
    typeof runtimeWebhookEndpointCreateSchema
>

export const runtimeWebhookEndpointRotateSecretInputSchema = z
    .object({
        rotateToken: z.boolean().default(false),
    })
    .strict()

export type RuntimeWebhookEndpointRotateSecretInput = z.input<
    typeof runtimeWebhookEndpointRotateSecretInputSchema
>

export const runtimeWebhookEndpointRotateSecretSchema = z.object({
    endpoint: runtimeWebhookEndpointSchema,
    signingSecret: z.string(),
    publicToken: z.string().nullable(),
    publicPath: z.string().nullable(),
})

export type RuntimeWebhookEndpointRotateSecret = z.infer<
    typeof runtimeWebhookEndpointRotateSecretSchema
>

export const runtimeWebhookEndpointParamsSchema = z.object({
    endpointId: z.uuid(),
})

export type RuntimeWebhookEndpointParams = z.infer<
    typeof runtimeWebhookEndpointParamsSchema
>

export const runtimeWebhookEndpointDeleteSchema = z.object({
    deleted: z.literal(true),
})

export type RuntimeWebhookEndpointDelete = z.infer<
    typeof runtimeWebhookEndpointDeleteSchema
>

export const runtimeWebhookEndpointsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    endpoints: z.array(runtimeWebhookEndpointSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeWebhookEndpointsList = z.infer<
    typeof runtimeWebhookEndpointsListSchema
>

export const runtimeWebhookInboundDeliveryStatusSchema = z.enum([
    'received',
    'forwarded',
    'failed',
    'refused',
    'rejected',
    'rate_limited',
    'ignored',
])

export type RuntimeWebhookInboundDeliveryStatus = z.infer<
    typeof runtimeWebhookInboundDeliveryStatusSchema
>

export const runtimeWebhookInboundDeliverySchema = z.object({
    id: z.uuid(),
    endpointId: z.uuid(),
    eventType: z.string().nullable(),
    idempotencyKey: z.string().nullable(),
    status: runtimeWebhookInboundDeliveryStatusSchema,
    signatureVerified: z.boolean(),
    bodySha256: z.string(),
    bodySizeBytes: z.number().int().nonnegative(),
    httpStatus: z.number().int().nullable(),
    forwardStatusCode: z.number().int().nullable(),
    attempts: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative().nullable(),
    lastError: z.string().nullable(),
    refusal: runtimeWebhookRefusalSchema.nullable(),
    receivedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
})

export type RuntimeWebhookInboundDelivery = z.infer<
    typeof runtimeWebhookInboundDeliverySchema
>

export const runtimeWebhookInboundDeliveriesQuerySchema = z.object({
    endpointId: z.uuid().optional(),
    status: runtimeWebhookInboundDeliveryStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(1024).optional(),
})

export type RuntimeWebhookInboundDeliveriesQuery = z.input<
    typeof runtimeWebhookInboundDeliveriesQuerySchema
>

export const runtimeWebhookInboundDeliveriesSchema = z.object({
    deliveries: z.array(runtimeWebhookInboundDeliverySchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeWebhookInboundDeliveries = z.infer<
    typeof runtimeWebhookInboundDeliveriesSchema
>

export const runtimeWebhookSubscriptionSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    url: z.string(),
    enabled: z.boolean(),
    eventFilters: z.array(z.string()),
    timeoutMs: z.number().int(),
    maxAttempts: z.number().int(),
    backoffBaseMs: z.number().int(),
    backoffMaxMs: z.number().int(),
    secretRotatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeWebhookSubscription = z.infer<
    typeof runtimeWebhookSubscriptionSchema
>

export const runtimeWebhookSubscriptionCreateInputSchema = z
    .object({
        name: z.string().trim().min(1).max(100),
        url: z
            .string()
            .trim()
            .min(1)
            .max(2048)
            .regex(/^https?:\/\/[^\s]+$/i, 'url must be an http(s) URL'),
        eventFilters: runtimeWebhookEventFiltersSchema,
        enabled: z.boolean().default(true),
        timeoutMs: z.number().int().min(100).max(30000).default(10000),
        maxAttempts: z.number().int().min(1).max(20).default(5),
        backoffBaseMs: z.number().int().min(100).max(60000).default(1000),
        backoffMaxMs: z.number().int().min(100).max(3600000).default(60000),
        secret: z.string().min(32).max(256).optional(),
    })
    .strict()
    .refine((value) => value.backoffMaxMs >= value.backoffBaseMs, {
        message: 'backoffMaxMs must be greater than or equal to backoffBaseMs',
        path: ['backoffMaxMs'],
    })

export type RuntimeWebhookSubscriptionCreateInput = z.input<
    typeof runtimeWebhookSubscriptionCreateInputSchema
>

export const runtimeWebhookSubscriptionCreateSchema = z.object({
    subscription: runtimeWebhookSubscriptionSchema,
    signingSecret: z.string(),
    signatureHeader: z.string(),
})

export type RuntimeWebhookSubscriptionCreate = z.infer<
    typeof runtimeWebhookSubscriptionCreateSchema
>

export const runtimeWebhookSubscriptionParamsSchema = z.object({
    subscriptionId: z.uuid(),
})

export type RuntimeWebhookSubscriptionParams = z.infer<
    typeof runtimeWebhookSubscriptionParamsSchema
>

export const runtimeWebhookSubscriptionDeleteSchema = z.object({
    deleted: z.literal(true),
})

export type RuntimeWebhookSubscriptionDelete = z.infer<
    typeof runtimeWebhookSubscriptionDeleteSchema
>

export const runtimeWebhookSubscriptionsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    subscriptions: z.array(runtimeWebhookSubscriptionSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeWebhookSubscriptionsList = z.infer<
    typeof runtimeWebhookSubscriptionsListSchema
>

export const runtimeWebhookOutboundDeliveryStatusSchema = z.enum([
    'pending',
    'delivering',
    'retrying',
    'delivered',
    'failed',
    'dead_letter',
    'refused',
])

export type RuntimeWebhookOutboundDeliveryStatus = z.infer<
    typeof runtimeWebhookOutboundDeliveryStatusSchema
>

export const runtimeWebhookOutboundDeliverySchema = z.object({
    id: z.uuid(),
    subscriptionId: z.uuid(),
    eventId: z.string(),
    eventType: z.string(),
    payload: z.record(z.string(), z.unknown()),
    status: runtimeWebhookOutboundDeliveryStatusSchema,
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    nextAttemptAt: z.iso.datetime().nullable(),
    lastStatusCode: z.number().int().nullable(),
    lastError: z.string().nullable(),
    refusal: runtimeWebhookRefusalSchema.nullable(),
    deliveredAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeWebhookOutboundDelivery = z.infer<
    typeof runtimeWebhookOutboundDeliverySchema
>

export const runtimeWebhookOutboundDeliveriesQuerySchema = z.object({
    subscriptionId: z.uuid().optional(),
    status: runtimeWebhookOutboundDeliveryStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(1024).optional(),
})

export type RuntimeWebhookOutboundDeliveriesQuery = z.input<
    typeof runtimeWebhookOutboundDeliveriesQuerySchema
>

export const runtimeWebhookOutboundDeliveriesSchema = z.object({
    deliveries: z.array(runtimeWebhookOutboundDeliverySchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeWebhookOutboundDeliveries = z.infer<
    typeof runtimeWebhookOutboundDeliveriesSchema
>

export const runtimeWebhooksInboundListContract = standard
    .zod(runtimeWebhookEndpointsListSchema, 'runtimeWebhookEndpointsList')
    .list()
    .path('/v1/webhooks/inbound')
    .input((b) => b.query(z.object({})))
    .output(runtimeWebhookEndpointsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksInboundCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/webhooks/inbound',
})
    .input((b) => b.body(runtimeWebhookEndpointCreateInputSchema))
    .output(runtimeWebhookEndpointCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksInboundRotateSecretContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/webhooks/inbound/{endpointId}/rotate-secret',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeWebhookEndpointParamsSchema)
            .body(runtimeWebhookEndpointRotateSecretInputSchema)
    )
    .output(runtimeWebhookEndpointRotateSecretSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksInboundDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/webhooks/inbound/{endpointId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeWebhookEndpointParamsSchema))
    .output(runtimeWebhookEndpointDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksInboundDeliveriesContract = standard
    .zod(
        runtimeWebhookInboundDeliveriesSchema,
        'runtimeWebhookInboundDeliveries'
    )
    .list()
    .path('/v1/webhooks/inbound/deliveries')
    .input((b) => b.query(runtimeWebhookInboundDeliveriesQuerySchema))
    .output(runtimeWebhookInboundDeliveriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksOutboundListContract = standard
    .zod(
        runtimeWebhookSubscriptionsListSchema,
        'runtimeWebhookSubscriptionsList'
    )
    .list()
    .path('/v1/webhooks/outbound')
    .input((b) => b.query(z.object({})))
    .output(runtimeWebhookSubscriptionsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksOutboundCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/webhooks/outbound',
})
    .input((b) => b.body(runtimeWebhookSubscriptionCreateInputSchema))
    .output(runtimeWebhookSubscriptionCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksOutboundDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/webhooks/outbound/{subscriptionId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeWebhookSubscriptionParamsSchema))
    .output(runtimeWebhookSubscriptionDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksOutboundDeliveriesContract = standard
    .zod(
        runtimeWebhookOutboundDeliveriesSchema,
        'runtimeWebhookOutboundDeliveries'
    )
    .list()
    .path('/v1/webhooks/outbound/deliveries')
    .input((b) => b.query(runtimeWebhookOutboundDeliveriesQuerySchema))
    .output(runtimeWebhookOutboundDeliveriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeWebhooksContract = oc.router({
    inbound: oc.router({
        list: runtimeWebhooksInboundListContract,
        create: runtimeWebhooksInboundCreateContract,
        rotateSecret: runtimeWebhooksInboundRotateSecretContract,
        delete: runtimeWebhooksInboundDeleteContract,
        deliveries: runtimeWebhooksInboundDeliveriesContract,
    }),
    outbound: oc.router({
        list: runtimeWebhooksOutboundListContract,
        create: runtimeWebhooksOutboundCreateContract,
        delete: runtimeWebhooksOutboundDeleteContract,
        deliveries: runtimeWebhooksOutboundDeliveriesContract,
    }),
})

export type RuntimeWebhooksContract = typeof runtimeWebhooksContract

export const domainAppWebhooksInboundListContract = standard
    .zod(runtimeWebhookEndpointsListSchema, 'domainAppWebhookEndpointsList')
    .list()
    .path('/app/v1/runtime/webhooks/inbound')
    .input((b) => b.query(z.object({})))
    .output(runtimeWebhookEndpointsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksInboundCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/webhooks/inbound',
})
    .input((b) => b.body(runtimeWebhookEndpointCreateInputSchema))
    .output(runtimeWebhookEndpointCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksInboundRotateSecretContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/webhooks/inbound/{endpointId}/rotate-secret',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeWebhookEndpointParamsSchema)
            .body(runtimeWebhookEndpointRotateSecretInputSchema)
    )
    .output(runtimeWebhookEndpointRotateSecretSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksInboundDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/webhooks/inbound/{endpointId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeWebhookEndpointParamsSchema))
    .output(runtimeWebhookEndpointDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksInboundDeliveriesContract = standard
    .zod(
        runtimeWebhookInboundDeliveriesSchema,
        'domainAppWebhookInboundDeliveries'
    )
    .list()
    .path('/app/v1/runtime/webhooks/inbound/deliveries')
    .input((b) => b.query(runtimeWebhookInboundDeliveriesQuerySchema))
    .output(runtimeWebhookInboundDeliveriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksOutboundListContract = standard
    .zod(
        runtimeWebhookSubscriptionsListSchema,
        'domainAppWebhookSubscriptionsList'
    )
    .list()
    .path('/app/v1/runtime/webhooks/outbound')
    .input((b) => b.query(z.object({})))
    .output(runtimeWebhookSubscriptionsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksOutboundCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/webhooks/outbound',
})
    .input((b) => b.body(runtimeWebhookSubscriptionCreateInputSchema))
    .output(runtimeWebhookSubscriptionCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksOutboundDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/webhooks/outbound/{subscriptionId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeWebhookSubscriptionParamsSchema))
    .output(runtimeWebhookSubscriptionDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppWebhooksOutboundDeliveriesContract = standard
    .zod(
        runtimeWebhookOutboundDeliveriesSchema,
        'domainAppWebhookOutboundDeliveries'
    )
    .list()
    .path('/app/v1/runtime/webhooks/outbound/deliveries')
    .input((b) => b.query(runtimeWebhookOutboundDeliveriesQuerySchema))
    .output(runtimeWebhookOutboundDeliveriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
