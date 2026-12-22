import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Generic inbound webhooks + runbook webhook trigger (H10 F5).
 *
 * Two surfaces with opposite trust shapes:
 *
 * 1. The ADMIN procedures below are authenticated oRPC. Secrets are write-only:
 *    create/rotate return the new secret exactly once; every read answers
 *    metadata and a `secretConfigured` boolean only. Tenant scope is resolved
 *    from the authenticated session server-side; no input carries an
 *    organization id.
 * 2. The receiver (`POST /inbound-webhooks/{endpointId}`) is a plain Nest route
 *    outside this contract: the endpoint id plus the shared HMAC/bearer secret
 *    is the credential, there is no session, and the signature covers the raw
 *    request bytes. It therefore carries no access declaration.
 */

export const INBOUND_WEBHOOK_AUTH_MODES = ['hmac_sha256', 'bearer'] as const
export const inboundWebhookAuthModeSchema = z.enum(INBOUND_WEBHOOK_AUTH_MODES)
export type InboundWebhookAuthMode = z.output<
    typeof inboundWebhookAuthModeSchema
>

export const INBOUND_WEBHOOK_EVENT_STATUSES = [
    'received',
    'verified',
    'duplicate',
    'rejected',
    'unmatched',
    'triggered',
    'trigger_failed',
    'rate_limited',
] as const
export const inboundWebhookEventStatusSchema = z.enum(
    INBOUND_WEBHOOK_EVENT_STATUSES
)
export type InboundWebhookEventStatus = z.output<
    typeof inboundWebhookEventStatusSchema
>

export const INBOUND_WEBHOOK_DEFAULT_MAX_PAYLOAD_BYTES = 65_536
export const INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES = 256
export const INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES = 1_048_576
export const INBOUND_WEBHOOK_DEFAULT_RATE_LIMIT = 60
export const INBOUND_WEBHOOK_MIN_RATE_LIMIT = 1
export const INBOUND_WEBHOOK_MAX_RATE_LIMIT = 10_000
export const INBOUND_WEBHOOK_DEFAULT_GRACE_SECONDS = 3_600
export const INBOUND_WEBHOOK_MAX_EVENT_TYPES = 50
export const INBOUND_WEBHOOK_MAX_PATTERN_LENGTH = 200

/** Exact event name, bare `*`, or a prefix wildcard ending in `*`. */
export const inboundWebhookEventPatternSchema = z
    .string()
    .trim()
    .min(1)
    .max(INBOUND_WEBHOOK_MAX_PATTERN_LENGTH)
    .regex(
        /^(?:\*|[A-Za-z0-9][A-Za-z0-9_.:-]{0,198}\*?)$/,
        'Use an exact event name (letters, digits, _, ., :, -) or a bounded prefix wildcard ending in *'
    )

export const inboundWebhookEventTypesSchema = z
    .array(inboundWebhookEventPatternSchema)
    .min(1)
    .max(INBOUND_WEBHOOK_MAX_EVENT_TYPES)

export const inboundWebhookRunbookTriggerConfigSchema = z
    .object({
        dedupeKey: z.string().trim().min(1).max(200).optional(),
        reason: z.string().trim().min(1).max(2_000).optional(),
    })
    .strict()
export type InboundWebhookRunbookTriggerConfig = z.output<
    typeof inboundWebhookRunbookTriggerConfigSchema
>

export const inboundWebhookSecretSchema = z.string().trim().min(16).max(256)

export const inboundWebhookEndpointSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    name: z.string(),
    enabled: z.boolean(),
    authMode: inboundWebhookAuthModeSchema,
    eventTypes: z.array(z.string()),
    maxPayloadBytes: z.number().int().positive(),
    rateLimitPerMinute: z.number().int().positive(),
    runbookId: z.uuid().nullable(),
    runbookTriggerConfig: z.record(z.string(), z.unknown()),
    /** Whether a sealed shared secret is stored; the value never appears here. */
    secretConfigured: z.boolean(),
    secretRotatedAt: z.iso.datetime().nullable(),
    previousSecretExpiresAt: z.iso.datetime().nullable(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type InboundWebhookEndpoint = z.output<
    typeof inboundWebhookEndpointSchema
>

export const inboundWebhookEndpointListSchema = z.object({
    items: z.array(inboundWebhookEndpointSchema),
})
export type InboundWebhookEndpointList = z.output<
    typeof inboundWebhookEndpointListSchema
>

export const inboundWebhookEndpointCreateSchema = z
    .object({
        name: z.string().trim().min(1).max(120),
        projectId: z.uuid().nullable().optional(),
        enabled: z.boolean().default(true),
        authMode: inboundWebhookAuthModeSchema.default('hmac_sha256'),
        eventTypes: inboundWebhookEventTypesSchema,
        maxPayloadBytes: z
            .number()
            .int()
            .min(INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES)
            .max(INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES)
            .default(INBOUND_WEBHOOK_DEFAULT_MAX_PAYLOAD_BYTES),
        rateLimitPerMinute: z
            .number()
            .int()
            .min(INBOUND_WEBHOOK_MIN_RATE_LIMIT)
            .max(INBOUND_WEBHOOK_MAX_RATE_LIMIT)
            .default(INBOUND_WEBHOOK_DEFAULT_RATE_LIMIT),
        runbookId: z.uuid().nullable().optional(),
        runbookTriggerConfig: inboundWebhookRunbookTriggerConfigSchema.default(
            {}
        ),
        /** Optional explicit secret; omitted generates a fresh 256-bit hex key. */
        secret: inboundWebhookSecretSchema.optional(),
    })
    .strict()
export type InboundWebhookEndpointCreate = z.output<
    typeof inboundWebhookEndpointCreateSchema
>

/**
 * The update body has no `.default()` wrappers: a label-only PATCH must not
 * silently reset event types, payload bounds, auth mode or the runbook binding.
 */
export const inboundWebhookEndpointUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(120).optional(),
        projectId: z.uuid().nullable().optional(),
        enabled: z.boolean().optional(),
        authMode: inboundWebhookAuthModeSchema.optional(),
        eventTypes: inboundWebhookEventTypesSchema.optional(),
        maxPayloadBytes: z
            .number()
            .int()
            .min(INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES)
            .max(INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES)
            .optional(),
        rateLimitPerMinute: z
            .number()
            .int()
            .min(INBOUND_WEBHOOK_MIN_RATE_LIMIT)
            .max(INBOUND_WEBHOOK_MAX_RATE_LIMIT)
            .optional(),
        runbookId: z.uuid().nullable().optional(),
        runbookTriggerConfig:
            inboundWebhookRunbookTriggerConfigSchema.optional(),
        expectedRowVersion: z.number().int().min(1),
    })
    .strict()
export type InboundWebhookEndpointUpdate = z.output<
    typeof inboundWebhookEndpointUpdateSchema
>

export const inboundWebhookSecretRevealSchema = z.object({
    endpoint: inboundWebhookEndpointSchema,
    /** Shown once on create/rotate; never returned by a read. */
    secret: z.string(),
})
export type InboundWebhookSecretReveal = z.output<
    typeof inboundWebhookSecretRevealSchema
>

export const inboundWebhookRotateSecretSchema = z
    .object({
        secret: inboundWebhookSecretSchema.optional(),
        graceSeconds: z.number().int().min(0).max(86_400).default(3_600),
        expectedRowVersion: z.number().int().min(1).optional(),
    })
    .strict()
export type InboundWebhookRotateSecret = z.output<
    typeof inboundWebhookRotateSecretSchema
>

export const inboundWebhookRotateSecretResultSchema = z.object({
    endpoint: inboundWebhookEndpointSchema,
    secret: z.string(),
    previousSecretExpiresAt: z.iso.datetime().nullable(),
})
export type InboundWebhookRotateSecretResult = z.output<
    typeof inboundWebhookRotateSecretResultSchema
>

export const inboundWebhookToggleSchema = z
    .object({
        expectedRowVersion: z.number().int().min(1).optional(),
    })
    .strict()
export type InboundWebhookToggle = z.output<typeof inboundWebhookToggleSchema>

export const inboundWebhookDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type InboundWebhookDeleteResult = z.output<
    typeof inboundWebhookDeleteResultSchema
>

export const inboundWebhookTestResultSchema = z.object({
    ok: z.literal(true),
    endpointId: z.uuid(),
    runbook: z
        .object({
            id: z.uuid(),
            name: z.string(),
            enabled: z.boolean(),
            triggerKind: z.literal('webhook'),
        })
        .nullable(),
    reason: z.string().nullable(),
    checkedAt: z.iso.datetime(),
})
export type InboundWebhookTestResult = z.output<
    typeof inboundWebhookTestResultSchema
>

export const inboundWebhookEventSchema = z.object({
    id: z.uuid(),
    endpointId: z.uuid(),
    organizationId: z.string(),
    eventType: z.string(),
    idempotencyKey: z.string().nullable(),
    /** Redacted, bounded stored payload. Never carries auth headers/secrets. */
    payload: z.record(z.string(), z.unknown()),
    payloadBytes: z.number().int().nonnegative(),
    status: inboundWebhookEventStatusSchema,
    matchedRunbookId: z.uuid().nullable(),
    runbookRunId: z.string().nullable(),
    error: z.string().nullable(),
    sourceIp: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    receivedAt: z.iso.datetime(),
    processedAt: z.iso.datetime().nullable(),
})
export type InboundWebhookEvent = z.output<typeof inboundWebhookEventSchema>

export const inboundWebhookEventListSchema = z.object({
    items: z.array(inboundWebhookEventSchema),
})
export type InboundWebhookEventList = z.output<
    typeof inboundWebhookEventListSchema
>

export const inboundWebhookEventListQuerySchema = z.object({
    endpointId: z.uuid().optional(),
    status: inboundWebhookEventStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type InboundWebhookEventListQuery = z.output<
    typeof inboundWebhookEventListQuerySchema
>

const endpointOps = standard.zod(
    inboundWebhookEndpointSchema,
    'inboundWebhookEndpoint'
)
const endpointListOps = standard.zod(
    inboundWebhookEndpointListSchema,
    'inboundWebhookEndpointList'
)
const secretRevealOps = standard.zod(
    inboundWebhookSecretRevealSchema,
    'inboundWebhookSecretReveal'
)
const rotateOps = standard.zod(
    inboundWebhookRotateSecretResultSchema,
    'inboundWebhookRotateSecretResult'
)
const deleteOps = standard.zod(
    inboundWebhookDeleteResultSchema,
    'inboundWebhookDeleteResult'
)
const testOps = standard.zod(
    inboundWebhookTestResultSchema,
    'inboundWebhookTestResult'
)
const eventOps = standard.zod(inboundWebhookEventSchema, 'inboundWebhookEvent')
const eventListOps = standard.zod(
    inboundWebhookEventListSchema,
    'inboundWebhookEventList'
)

export const inboundWebhookListContract = endpointListOps
    .list()
    .path('/inbound-webhooks')
    .input(z.object({}).optional())
    .output(inboundWebhookEndpointListSchema)
    .summary('List inbound webhook endpoints for the active organization')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Static route declared before `/inbound-webhooks/{id}`. */
export const inboundWebhookListEventsContract = eventListOps
    .list()
    .path('/inbound-webhooks/events')
    .input((b) => b.query(inboundWebhookEventListQuerySchema))
    .output(inboundWebhookEventListSchema)
    .summary('List persisted inbound webhook events, newest first')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookGetEventContract = eventOps
    .read()
    .path('/inbound-webhooks/events/{eventId}')
    .input((b) => b.params(z.object({ eventId: z.uuid() })))
    .output(inboundWebhookEventSchema)
    .summary('Read one persisted inbound webhook event')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookGetContract = endpointOps
    .read()
    .path('/inbound-webhooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(inboundWebhookEndpointSchema)
    .summary('Read one inbound webhook endpoint (secret excluded)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookCreateContract = secretRevealOps
    .create()
    .path('/inbound-webhooks')
    .input((b) => b.body(inboundWebhookEndpointCreateSchema))
    .output(inboundWebhookSecretRevealSchema)
    .summary('Create an inbound webhook endpoint and reveal its secret once')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookUpdateContract = endpointOps
    .patch()
    .path('/inbound-webhooks/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(inboundWebhookEndpointUpdateSchema)
    )
    .output(inboundWebhookEndpointSchema)
    .summary('Update an inbound webhook endpoint')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookEnableContract = endpointOps
    .create()
    .path('/inbound-webhooks/{id}/enable')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(inboundWebhookToggleSchema.optional())
    )
    .output(inboundWebhookEndpointSchema)
    .summary('Enable an inbound webhook endpoint')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookDisableContract = endpointOps
    .create()
    .path('/inbound-webhooks/{id}/disable')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(inboundWebhookToggleSchema.optional())
    )
    .output(inboundWebhookEndpointSchema)
    .summary('Disable an inbound webhook endpoint')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookRotateSecretContract = rotateOps
    .create()
    .path('/inbound-webhooks/{id}/rotate-secret')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(inboundWebhookRotateSecretSchema)
    )
    .output(inboundWebhookRotateSecretResultSchema)
    .summary('Rotate the shared secret and reveal the new value once')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookDeleteContract = deleteOps
    .delete()
    .path('/inbound-webhooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(inboundWebhookDeleteResultSchema)
    .summary('Delete an inbound webhook endpoint and its event ledger')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhookTestContract = testOps
    .create()
    .path('/inbound-webhooks/{id}/test')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(inboundWebhookTestResultSchema)
    .summary('Validate the endpoint runbook binding without firing a run')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboundWebhooksContract = oc.router({
    list: inboundWebhookListContract,
    listEvents: inboundWebhookListEventsContract,
    getEvent: inboundWebhookGetEventContract,
    get: inboundWebhookGetContract,
    create: inboundWebhookCreateContract,
    update: inboundWebhookUpdateContract,
    enable: inboundWebhookEnableContract,
    disable: inboundWebhookDisableContract,
    rotateSecret: inboundWebhookRotateSecretContract,
    delete: inboundWebhookDeleteContract,
    test: inboundWebhookTestContract,
})

export type InboundWebhooksContract = typeof inboundWebhooksContract
