import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Outbound webhooks (FEAT-082).
 *
 * A subscription copies selected platform events to one operator-chosen HTTP
 * endpoint. The runtime owns the subscriptions, the encrypted HMAC secret, the
 * delivery ledger and the retry policy; the event bus is the only source of
 * events (no second producer).
 *
 * `secret` and header VALUES are write-only: the API accepts them on create,
 * update and rotation, and read responses report only `secretConfigured`,
 * `secretRotatedAt` and header NAMES. Both are sealed at rest. The one
 * exception is the answer to create and rotate: it carries the resolved secret
 * exactly once (generated when the caller omitted one) so the receiver can be
 * configured. No read ever returns it again.
 *
 * Every request carries `X-Deployer-Signature: v1=<hex>`, where the HMAC-SHA256
 * covers `<X-Deployer-Timestamp>.<X-Deployer-Delivery>.<raw body>`,
 * `X-Deployer-Timestamp` is unix seconds, `X-Deployer-Event` is the normalized
 * event type and `X-Deployer-Delivery` is the event id. After a secret rotation
 * the previous key remains valid for a bounded grace window, during which the
 * same request also carries `X-Deployer-Signature-Previous: v1=<hex>` signed
 * with the previous key. After `previousSecretExpiresAt` passes it is neither
 * emitted nor accepted. Receivers verify with the current secret and, while
 * the grace is active, also accept the previous header.
 *
 * ── EVENT VOCABULARY ───────────────────────────────────────────────────────
 * `deployment.succeeded`, `deployment.failed` and `deployment.cancelled` are
 * aliases over the one `deployment.status.updated` outbox event: the consumer
 * maps the status in the envelope, exactly like the notification normalizer.
 * `service.down` / `service.up`, `backup.failed` and `backup.succeeded` are in
 * the vocabulary because callers may subscribe to them; whether a producer
 * exists today is a property of the event bus, not of this contract.
 */

export const WEBHOOK_EVENT_TYPES = [
    'deployment.created',
    'deployment.status.updated',
    'deployment.succeeded',
    'deployment.failed',
    'deployment.cancelled',
    'deployment.deleted',
    'service.created',
    'service.updated',
    'service.deleted',
    'service.activation.updated',
    'service.down',
    'service.up',
    'node.up',
    'node.down',
    'node.silent',
    'node.removed',
    'node.workloads.evacuated',
    'mesh.link.up',
    'mesh.link.down',
    'mesh.link.relayed',
    'mesh.handshake.stale',
    'certificate.expiring',
    'certificate.expired',
    'certificate.renewed',
    'approval.requested',
    'platform.health.down',
    'platform.health.up',
    'backup.failed',
    'backup.succeeded',
] as const

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number]

export const webhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES)

/**
 * Header names are RFC 7230 tokens. Hop-by-hop and framing headers are refused
 * because the transport owns them; signing headers are refused because the
 * sender computes them from the stored secret.
 */
export const WEBHOOK_HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
export const WEBHOOK_RESERVED_HEADERS = [
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'upgrade',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'content-type',
    'user-agent',
    'x-deployer-signature',
    'x-deployer-signature-previous',
    'x-deployer-timestamp',
    'x-deployer-event',
    'x-deployer-delivery',
    'x-deployer-attempt',
] as const

export const webhookHeadersSchema = z
    .record(
        z
            .string()
            .min(1)
            .max(120)
            .regex(
                WEBHOOK_HEADER_NAME_PATTERN,
                'Header names may contain letters, digits and RFC token punctuation only'
            ),
        z
            .string()
            .max(4096)
            .refine((value) => !/[\r\n]/.test(value), {
                message: 'Header values may not contain line breaks',
            })
    )
    .refine(
        (headers) =>
            !Object.keys(headers).some((name) =>
                (WEBHOOK_RESERVED_HEADERS as readonly string[]).includes(
                    name.toLowerCase()
                )
            ),
        {
            message:
                'Framing, transport and signing headers are set by the sender',
        }
    )
    .refine((headers) => Object.keys(headers).length <= 32, {
        message: 'At most 32 custom headers are allowed',
    })
export type WebhookHeaders = z.output<typeof webhookHeadersSchema>

export const webhookRetryPolicySchema = z
    .object({
        maxAttempts: z.number().int().min(1).max(10).default(5),
        backoffBaseMs: z.number().int().min(250).max(60_000).default(1000),
        backoffMaxMs: z.number().int().min(1000).max(3_600_000).default(60_000),
    })
    .refine((policy) => policy.backoffMaxMs >= policy.backoffBaseMs, {
        message: 'The maximum backoff must be at least the base backoff',
    })
export type WebhookRetryPolicy = z.output<typeof webhookRetryPolicySchema>

/**
 * An update carries only the fields the caller changed, so it must NOT apply
 * the create-time defaults (an omitted `maxAttempts` must not reset a stored 8
 * to 5).
 */
export const webhookRetryPolicyPatchSchema = z
    .object({
        maxAttempts: z.number().int().min(1).max(10).optional(),
        backoffBaseMs: z.number().int().min(250).max(60_000).optional(),
        backoffMaxMs: z.number().int().min(1000).max(3_600_000).optional(),
    })
    .refine(
        (policy) =>
            policy.backoffBaseMs === undefined ||
            policy.backoffMaxMs === undefined ||
            policy.backoffMaxMs >= policy.backoffBaseMs,
        { message: 'The maximum backoff must be at least the base backoff' }
    )
export type WebhookRetryPolicyPatch = z.output<
    typeof webhookRetryPolicyPatchSchema
>

export const webhookDeliveryStatusSchema = z.enum([
    'pending',
    'delivering',
    'retrying',
    'delivered',
    'failed',
    'dead-letter',
])
export type WebhookDeliveryStatus = z.output<typeof webhookDeliveryStatusSchema>

export const webhookAttemptStatusSchema = z.enum(['delivered', 'failed'])
export type WebhookAttemptStatus = z.output<typeof webhookAttemptStatusSchema>

export const webhookDeliverySchema = z.object({
    id: z.uuid(),
    subscriptionId: z.uuid(),
    /** The subscription name at read time; null only if the row was detached. */
    subscriptionName: z.string().nullable(),
    eventId: z.uuid(),
    /** The normalized event type the subscriber selected (e.g. `deployment.failed`). */
    eventType: z.string(),
    status: webhookDeliveryStatusSchema,
    /** Attempts already spent (the count, not the last attempt number). */
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    nextAttemptAt: z.string().nullable(),
    /** The last HTTP status the target answered with, or null. */
    lastStatusCode: z.number().int().nullable(),
    /** Bounded, redacted sentence. Never a header, secret or target URL. */
    lastError: z.string().nullable(),
    occurredAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    completedAt: z.string().nullable(),
})
export type WebhookDelivery = z.output<typeof webhookDeliverySchema>

export const webhookDeliveryAttemptSchema = z.object({
    id: z.uuid(),
    deliveryId: z.uuid(),
    /** 1-based attempt number. */
    attempt: z.number().int().positive(),
    status: webhookAttemptStatusSchema,
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    /** Redacted request snapshot; never the signature, secret or custom headers. */
    requestPayload: z.unknown(),
    /** Bounded, redacted response body; null when the target never answered. */
    responseBody: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string(),
    createdAt: z.string(),
})
export type WebhookDeliveryAttempt = z.output<
    typeof webhookDeliveryAttemptSchema
>

export const webhookSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    /** http(s) only, no embedded credentials. */
    url: z.string(),
    eventTypes: z.array(webhookEventTypeSchema),
    /** Null = platform-wide; a scoped subscription only receives matching events. */
    projectId: z.string().nullable(),
    /** Null = every environment in the project (or platform-wide). */
    environmentId: z.string().nullable(),
    /** The operator's switch. A disabled subscription is never delivered. */
    enabled: z.boolean(),
    /** The platform activation flag. Inactive subscriptions are never delivered. */
    active: z.boolean(),
    /** Header names only. Values are write-only and sealed at rest. */
    headerNames: z.array(z.string()),
    /** The HMAC secret is always configured (generated when none is supplied). */
    secretConfigured: z.boolean(),
    /** When the secret last changed, or null before the first rotation. */
    secretRotatedAt: z.string().nullable(),
    /** When the previous rotation secret stops being accepted/emitted; null if none. */
    previousSecretExpiresAt: z.string().nullable(),
    timeoutMs: z.number().int().positive(),
    retry: webhookRetryPolicySchema,
    createdAt: z.string(),
    updatedAt: z.string(),
    lastDelivery: webhookDeliverySchema.nullable(),
})
export type Webhook = z.output<typeof webhookSchema>

export const webhookListSchema = z.object({
    webhooks: z.array(webhookSchema),
    generatedAt: z.string(),
})
export type WebhookList = z.output<typeof webhookListSchema>

/**
 * The answer to create and to `rotateSecret`: the subscription as every read
 * renders it, plus the resolved HMAC secret EXACTLY ONCE. The screen shows it
 * in a one-shot dialog; it is never persisted client-side and no later read
 * carries it.
 */
export const webhookSecretRevealSchema = z.object({
    webhook: webhookSchema,
    secret: z.string(),
})
export type WebhookSecretReveal = z.output<typeof webhookSecretRevealSchema>

export const webhookCreateBodySchema = z.object({
    name: z.string().trim().min(1).max(120),
    url: z.string().trim().min(1).max(2048),
    eventTypes: z.array(webhookEventTypeSchema).min(1).max(30),
    enabled: z.boolean().default(true),
    active: z.boolean().default(true),
    projectId: z.uuid().nullable().optional(),
    environmentId: z.uuid().nullable().optional(),
    headers: webhookHeadersSchema.optional(),
    /** Generated when omitted; the resolved value is returned once by create. */
    secret: z.string().trim().min(16).max(256).optional(),
    timeoutMs: z.number().int().min(1000).max(30_000).default(10_000),
    retry: webhookRetryPolicyPatchSchema.optional(),
})
export type WebhookCreateBody = z.output<typeof webhookCreateBodySchema>

export const webhookUpdateBodySchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    url: z.string().trim().min(1).max(2048).optional(),
    eventTypes: z.array(webhookEventTypeSchema).min(1).max(30).optional(),
    enabled: z.boolean().optional(),
    active: z.boolean().optional(),
    projectId: z.uuid().nullable().optional(),
    environmentId: z.uuid().nullable().optional(),
    /** Omit to keep the stored headers; null clears them. */
    headers: webhookHeadersSchema.nullable().optional(),
    /** Omit to keep the stored secret; a value replaces it. Never returned. */
    secret: z.string().trim().min(16).max(256).optional(),
    timeoutMs: z.number().int().min(1000).max(30_000).optional(),
    retry: webhookRetryPolicyPatchSchema.optional(),
})
export type WebhookUpdateBody = z.output<typeof webhookUpdateBodySchema>

export const webhookRotateSecretBodySchema = z.object({
    /** Generated when omitted; the resolved value is returned once by rotateSecret. */
    secret: z.string().trim().min(16).max(256).optional(),
    /** Bounded grace during which the previous secret is still accepted (0 disables). */
    graceSeconds: z.number().int().min(0).max(604_800).optional(),
})
export type WebhookRotateSecretBody = z.output<
    typeof webhookRotateSecretBodySchema
>

export const webhookTestResultSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    /** The synthetic event id, so the attempt is findable in the ledger. */
    eventId: z.uuid(),
    at: z.string(),
})
export type WebhookTestResult = z.output<typeof webhookTestResultSchema>

export const webhookDeleteResultSchema = z.object({ deleted: z.literal(true) })

/**
 * One page of the delivery ledger, newest first.
 *
 * `cursor` is the opaque `nextCursor` of the previous page (an ISO timestamp
 * plus the delivery id). Keyset pagination means a delivery that arrives while
 * the operator pages does not shift the rows already shown, and paging never
 * rescans the ledger from the top. `search` is a case-insensitive substring of
 * the event type or the subscription name as it was read.
 */
export const webhookDeliveryQuerySchema = z.object({
    subscriptionId: z.uuid().optional(),
    status: webhookDeliveryStatusSchema.optional(),
    cursor: z.string().min(1).max(300).optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})

export const webhookDeliveriesSchema = z.object({
    deliveries: z.array(webhookDeliverySchema),
    /** The cursor for the next (older) page; null when this page is the end. */
    nextCursor: z.string().nullable(),
    generatedAt: z.string(),
})
export type WebhookDeliveries = z.output<typeof webhookDeliveriesSchema>

export const webhookDeliveryDetailSchema = z.object({
    delivery: webhookDeliverySchema,
    attempts: z.array(webhookDeliveryAttemptSchema),
    /** The redacted event payload snapshot the delivery was built from. */
    payload: z.unknown(),
    generatedAt: z.string(),
})
export type WebhookDeliveryDetail = z.output<typeof webhookDeliveryDetailSchema>

const listOps = standard.zod(webhookListSchema, 'webhookList')
const createOps = standard.zod(webhookSecretRevealSchema, 'webhookCreate')
const updateOps = standard.zod(webhookSchema, 'webhookUpdate')
const deleteOps = standard.zod(webhookDeleteResultSchema, 'webhookDelete')
const testOps = standard.zod(webhookTestResultSchema, 'webhookTest')
const rotateOps = standard.zod(webhookSecretRevealSchema, 'webhookRotateSecret')
// A re-delivery takes no body: the entity schema is only the operation's
// carrier, so `create()` does not demand a delivery-shaped body.
const redeliverOps = standard.zod(z.object({}), 'webhookRedeliver')
const deliveriesOps = standard.zod(webhookDeliveriesSchema, 'webhookDeliveries')
const deliveryOps = standard.zod(webhookDeliveryDetailSchema, 'webhookDelivery')

export const webhookListContract = listOps
    .read()
    .path('/webhooks')
    .input(z.object({}))
    .output(webhookListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create, and answer the resolved secret once. */
export const webhookCreateContract = createOps
    .create()
    .path('/webhooks')
    .input((b) => b.body(webhookCreateBodySchema))
    .output(webhookSecretRevealSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const webhookUpdateContract = updateOps
    .patch()
    .path('/webhooks/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(webhookUpdateBodySchema)
    )
    .output(webhookSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const webhookDeleteContract = deleteOps
    .delete()
    .path('/webhooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(webhookDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Send one synthetic event through the REAL signing/transport path. */
export const webhookTestContract = testOps
    .create()
    .path('/webhooks/{id}/test')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(webhookTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Replace the HMAC secret and answer the resolved value once. */
export const webhookRotateSecretContract = rotateOps
    .create()
    .path('/webhooks/{id}/secret')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(webhookRotateSecretBodySchema.optional())
    )
    .output(webhookSecretRevealSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const webhookDeliveriesContract = deliveriesOps
    .list()
    .path('/webhooks/deliveries')
    .input((b) => b.query(webhookDeliveryQuerySchema))
    .output(webhookDeliveriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const webhookDeliveryContract = deliveryOps
    .read()
    .path('/webhooks/deliveries/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(webhookDeliveryDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Re-send one delivery as a NEW delivery: fresh event id, the stored redacted
 * payload, the same subscription and the real signing/SSRF path. The original
 * row (and its attempts) is never modified.
 */
export const webhookRedeliverContract = redeliverOps
    .create()
    .path('/webhooks/deliveries/{id}/redeliver')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(webhookDeliverySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const webhookContract = oc.meta(openapi({ tags: ['Webhooks'] })).router({
    list: webhookListContract,
    create: webhookCreateContract,
    update: webhookUpdateContract,
    delete: webhookDeleteContract,
    test: webhookTestContract,
    rotateSecret: webhookRotateSecretContract,
    deliveries: webhookDeliveriesContract,
    delivery: webhookDeliveryContract,
    redeliver: webhookRedeliverContract,
})

export type WebhookContract = typeof webhookContract
