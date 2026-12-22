import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    RuntimeWebhookEndpoint,
    RuntimeWebhookEndpointCreate,
    RuntimeWebhookEndpointRotateSecret,
    RuntimeWebhookEndpointsList,
    RuntimeWebhookInboundDeliveries,
    RuntimeWebhookInboundDelivery,
    RuntimeWebhookOutboundDeliveries,
    RuntimeWebhookOutboundDelivery,
    RuntimeWebhookRefusal,
    RuntimeWebhookSubscription,
    RuntimeWebhookSubscriptionCreate,
    RuntimeWebhookSubscriptionsList,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import {
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppWebhookForwardPort,
    type WebhookForwardFailure,
    type WebhookForwardRefusal,
    type WebhookForwardResult,
} from './runtime-app.webhooks.forward'
import {
    RuntimeAppWebhooksRepository,
    recordWebhookAudit,
    type RuntimeAppWebhookDeliveryRecord,
    type RuntimeAppWebhookEndpointRecord,
    type RuntimeAppWebhookEndpointView,
    type RuntimeAppWebhookInboundDeliveryPatch,
    type RuntimeAppWebhookInboundDeliveryRecord,
    type RuntimeAppWebhookOutboundDeliveryFilter,
    type RuntimeAppWebhookSubscriptionRecord,
    type RuntimeAppWebhookSubscriptionView,
    type RuntimeAppWebhooksRepositoryShape,
} from './runtime-app.webhooks.repository'
import {
    RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
    RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE,
    RUNTIME_APP_WEBHOOK_INBOUND_DELIVERY_STATUSES,
    RUNTIME_APP_WEBHOOK_OUTBOUND_DELIVERY_STATUSES,
    RUNTIME_APP_WEBHOOK_SECRET_HEADER,
    RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER,
    RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
    encodeWebhookDeliveryCursor,
    eventMatchesFilters,
    generateWebhookSigningSecret,
    generateWebhookToken,
    hashWebhookToken,
    normalizeIdempotencyKey,
    normalizeInboundWebhookCreateInput,
    normalizeOutboundWebhookCreateInput,
    normalizeRotateSecretInput,
    parseDeliveryStatus,
    parseWebhookDeliveryCursor,
    parseWebhookListLimit,
    publicWebhookPath,
    resolveRuntimeAppWebhookConfig,
    safeWebhookHeaders,
    sanitizeWebhookError,
    validateWebhookUrl,
    verifyWebhookSignature,
    webhookBodySha256,
    type InboundWebhookCreateValues,
    type RuntimeAppWebhookConfig,
    type RuntimeAppWebhookInboundDeliveryStatus,
    type RuntimeAppWebhookOutboundDeliveryStatus,
    type WebhookSignatureVerification,
} from './runtime-app.webhooks.rules'

export type RuntimeAppWebhooksServiceOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly config?: Partial<RuntimeAppWebhookConfig>
    readonly resolveHost?: TargetGuardOptions['resolve']
}

export type PublicInboundDeliveryInput = {
    readonly token: string
    readonly rawBody: Buffer | Uint8Array | string | null | undefined
    readonly headers: unknown
    readonly sourceIp?: string | null
    readonly now?: Date
}

export type PublicInboundDeliveryResult = {
    readonly httpStatus: number
    readonly body: Record<string, unknown>
    readonly headers?: Record<string, string>
}

export type RuntimeAppWebhooksServiceRequirements =
    RuntimeAppWebhooksRepository | RuntimeAppWebhookForwardPort

export type RuntimeAppWebhooksServiceShape = {
    readonly listInbound: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeWebhookEndpointsList,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly createInbound: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeWebhookEndpointCreate,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly rotateInboundSecret: (
        claims: WorkloadAssertionClaims,
        endpointId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeWebhookEndpointRotateSecret,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly deleteInbound: (
        claims: WorkloadAssertionClaims,
        endpointId: string
    ) => Effect.Effect<
        { readonly deleted: true },
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly listInboundDeliveries: (
        claims: WorkloadAssertionClaims,
        query: unknown
    ) => Effect.Effect<
        RuntimeWebhookInboundDeliveries,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly handlePublicDelivery: (
        input: PublicInboundDeliveryInput
    ) => Effect.Effect<
        PublicInboundDeliveryResult,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly listOutbound: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeWebhookSubscriptionsList,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly createOutbound: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeWebhookSubscriptionCreate,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly deleteOutbound: (
        claims: WorkloadAssertionClaims,
        subscriptionId: string
    ) => Effect.Effect<
        { readonly deleted: true },
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
    readonly listOutboundDeliveries: (
        claims: WorkloadAssertionClaims,
        query: unknown
    ) => Effect.Effect<
        RuntimeWebhookOutboundDeliveries,
        RuntimeAppG03ServiceError,
        RuntimeAppWebhooksServiceRequirements
    >
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NIL_UUID = '00000000-0000-0000-0000-000000000000'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toIso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime())
        ? date.toISOString()
        : new Date(0).toISOString()
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as Record<string, unknown>
    if (record.code === '23505' || record.code === '23505') return true
    const message =
        typeof record.message === 'string'
            ? record.message
            : cause instanceof Error
              ? cause.message
              : ''
    if (/duplicate key|unique constraint|unique conflict/i.test(message)) {
        return true
    }
    const inner = record.cause
    return inner !== undefined && inner !== cause
        ? isUniqueViolation(inner)
        : false
}

function headerValue(headers: unknown, name: string): string | null {
    if (headers === null || headers === undefined) return null
    const lower = name.toLowerCase()
    if (
        typeof headers === 'object' &&
        typeof (headers as { get?: unknown }).get === 'function'
    ) {
        const value = (headers as { get(key: string): unknown }).get(name)
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    for (const [key, value] of Object.entries(
        headers as Record<string, unknown>
    )) {
        if (key.toLowerCase() !== lower) continue
        if (typeof value === 'string' && value.length > 0) return value
        if (Array.isArray(value)) {
            const first = value.find(
                (entry): entry is string =>
                    typeof entry === 'string' && entry.length > 0
            )
            if (first !== undefined) return first
        }
    }
    return null
}

function headerForForward(headers: unknown, name: string): string | null {
    const value = headerValue(headers, name)
    if (value === null) return null
    if (/[\r\n\u0000]/.test(value)) return null
    return value.length > 4096 ? value.slice(0, 4096) : value
}

function normalizeEventTypeHeader(raw: string | null): string {
    if (raw === null) return 'webhook.inbound'
    const cleaned = raw
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, 200)
    return cleaned.length > 0 ? cleaned : 'webhook.inbound'
}

function normalizeBody(
    raw: Buffer | Uint8Array | string | null | undefined
): Buffer | null {
    if (raw === null || raw === undefined) return null
    if (Buffer.isBuffer(raw)) return raw
    if (typeof raw === 'string') return Buffer.from(raw, 'utf8')
    if (raw instanceof Uint8Array) return Buffer.from(raw)
    return null
}

function claimsFromEndpoint(
    endpoint: Pick<
        RuntimeAppWebhookEndpointRecord,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'environment'
        | 'serviceId'
        | 'deploymentId'
        | 'workloadId'
    >
): RuntimeAppWebhookAuditClaims {
    return {
        organizationId: endpoint.organizationId,
        projectId: endpoint.projectId ?? NIL_UUID,
        environmentId: endpoint.environmentId ?? NIL_UUID,
        environment: endpoint.environment ?? '',
        serviceId: endpoint.serviceId,
        deploymentId: endpoint.deploymentId,
        sub: endpoint.workloadId,
        requestId: 'webhook-public',
        traceparent: null,
    }
}

type RuntimeAppWebhookAuditClaims = Parameters<
    typeof recordWebhookAudit
>[1]['claims']

function store<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => {
            void cause
            return new RuntimeAppG03UnavailableError(
                'webhook_store_unavailable',
                'Runtime app webhook store is unavailable',
                {
                    dependency: 'runtime-database',
                    reason: 'webhook_store_unavailable',
                }
            )
        },
    })
}

function invalid(
    reason: string,
    message: string
): RuntimeAppG03InvalidArgumentError {
    return new RuntimeAppG03InvalidArgumentError(reason, message)
}

function notFound(reason: string, message: string): RuntimeAppG03NotFoundError {
    return new RuntimeAppG03NotFoundError(reason, message)
}

function quota(
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03QuotaExceededError {
    return new RuntimeAppG03QuotaExceededError(reason, message, details)
}

function refusalMessage(
    refusal: Pick<
        WebhookForwardRefusal,
        'code' | 'dependency' | 'manualPath' | 'message'
    >
): string {
    return sanitizeWebhookError(
        refusal.message.length > 0 ? refusal.message : refusal.code,
        500
    )
}

function errorBody(
    code: string,
    reason: string,
    message: string,
    extra: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        accepted: false,
        status: 'rejected',
        error: { code, reason, message, ...extra },
    }
}

function mapInboundRefusal(
    row: Pick<
        RuntimeAppWebhookInboundDeliveryRecord,
        'lastError' | 'refusalCode' | 'dependency' | 'manualPath'
    >
): RuntimeWebhookRefusal | null {
    if (row.refusalCode === null) return null
    return {
        code: row.refusalCode,
        dependency: row.dependency ?? '',
        manualPath: row.manualPath ?? '',
        message: row.lastError ?? row.refusalCode,
    }
}

function mapOutboundRefusal(
    row: Pick<
        RuntimeAppWebhookDeliveryRecord,
        'lastError' | 'refusalCode' | 'dependency' | 'manualPath'
    >
): RuntimeWebhookRefusal | null {
    if (row.refusalCode === null) return null
    return {
        code: row.refusalCode,
        dependency: row.dependency ?? '',
        manualPath: row.manualPath ?? '',
        message: row.lastError ?? row.refusalCode,
    }
}

type ForwardFailurePatch = {
    readonly status: 'refused'
    readonly httpStatus: number
    readonly forwardStatusCode: number | null
    readonly durationMs: number
    readonly lastError: string
    readonly refusalCode: string
    readonly dependency: string
    readonly manualPath: string
    readonly completedAt: Date
    readonly updatedAt: Date
}

/**
 * Runtime-app public webhook routes (inbound endpoints + outbound
 * subscriptions) and the public receiver handler: token lookup, persisted rate
 * limit, HMAC verification with timestamp tolerance, idempotency replay,
 * event filters, workload forward, redacted ledger and audit.
 */
export class RuntimeAppWebhooksService extends Context.Service<
    RuntimeAppWebhooksService,
    RuntimeAppWebhooksServiceShape
>()('runtime/RuntimeAppWebhooksService') {
    static readonly live = class RuntimeAppWebhooksServiceImpl implements RuntimeAppWebhooksServiceShape {
        readonly config: RuntimeAppWebhookConfig
        private readonly now: () => Date
        private readonly resolveHost: TargetGuardOptions['resolve'] | undefined

        constructor(options: RuntimeAppWebhooksServiceOptions = {}) {
            this.config = {
                ...resolveRuntimeAppWebhookConfig(options.env),
                ...(options.config ?? {}),
            }
            this.now = options.now ?? (() => new Date())
            this.resolveHost = options.resolveHost
        }

        private endpointView(
            row: RuntimeAppWebhookEndpointView,
            publicPath: string | null
        ): RuntimeWebhookEndpoint {
            return {
                id: row.id,
                name: row.name,
                enabled: row.enabled,
                eventFilters: [...row.eventFilters],
                maxBodyBytes: row.maxBodyBytes,
                rateLimitPerMinute: row.rateLimitPerMinute,
                forwardTimeoutMs: row.forwardTimeoutMs,
                publicPath,
                publicBaseUrlConfigured: this.config.publicBaseUrl !== null,
                signingSecretRotatedAt: toIso(row.secretRotatedAt),
                createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
                updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
            }
        }

        private subscriptionView(
            row: RuntimeAppWebhookSubscriptionView
        ): RuntimeWebhookSubscription {
            return {
                id: row.id,
                name: row.name,
                url: row.url,
                enabled: row.enabled,
                eventFilters: [...row.eventFilters],
                timeoutMs: row.timeoutMs,
                maxAttempts: row.maxAttempts,
                backoffBaseMs: row.backoffBaseMs,
                backoffMaxMs: row.backoffMaxMs,
                secretRotatedAt: toIso(row.secretRotatedAt),
                createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
                updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
            }
        }

        private publicPathFor(token: string): string {
            const relative = publicWebhookPath(token)
            return this.config.publicBaseUrl === null
                ? relative
                : `${this.config.publicBaseUrl}${relative}`
        }

        private inboundDeliveryView(
            row: RuntimeAppWebhookInboundDeliveryRecord
        ): RuntimeWebhookInboundDelivery {
            return {
                id: row.id,
                endpointId: row.endpointId,
                eventType: row.eventType,
                idempotencyKey: row.idempotencyKey,
                status: row.status,
                signatureVerified: row.signatureVerified,
                bodySha256: row.bodySha256,
                bodySizeBytes: row.bodySizeBytes,
                httpStatus: row.httpStatus,
                forwardStatusCode: row.forwardStatusCode,
                attempts: row.attempts,
                durationMs: row.durationMs,
                lastError: row.lastError,
                refusal: mapInboundRefusal(row),
                receivedAt: toIso(row.receivedAt) ?? new Date(0).toISOString(),
                completedAt: toIso(row.completedAt),
            }
        }

        private outboundDeliveryView(
            row: RuntimeAppWebhookDeliveryRecord
        ): RuntimeWebhookOutboundDelivery {
            const active =
                row.status === 'pending' ||
                row.status === 'retrying' ||
                row.status === 'delivering'
            return {
                id: row.id,
                subscriptionId: row.subscriptionId,
                eventId: row.eventId,
                eventType: row.eventType,
                payload: row.payload,
                status: row.status,
                attempts: row.attempts,
                maxAttempts: row.maxAttempts,
                nextAttemptAt: active ? toIso(row.nextAttemptAt) : null,
                lastStatusCode: row.lastStatusCode,
                lastError: row.lastError,
                refusal: mapOutboundRefusal(row),
                deliveredAt: toIso(row.deliveredAt),
                completedAt: toIso(row.completedAt),
                createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
                updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
            }
        }

        private audit(
            repository: RuntimeAppWebhooksRepositoryShape,
            claims: RuntimeAppWebhookAuditClaims,
            action: string,
            resourceType: string,
            resourceId: string | null,
            outcome: 'allowed' | 'denied' | 'failed',
            reason: string | null,
            metadata: Record<string, unknown> | null
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                recordWebhookAudit(repository, {
                    claims,
                    action,
                    resourceType,
                    resourceId,
                    outcome,
                    reason,
                    metadata,
                    createdAt: this.now(),
                })
            )
        }

        listInbound(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppWebhooksServiceShape['listInbound']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppWebhooksRepository
                const rows = yield* store(() =>
                    repository.listEndpoints(claims)
                )
                const generatedAt = this.now().toISOString()
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    endpoints: rows.map((row) => this.endpointView(row, null)),
                    generatedAt,
                }
            })
        }

        createInbound(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): ReturnType<RuntimeAppWebhooksServiceShape['createInbound']> {
            return Effect.gen({ self: this }, function* () {
                const normalized = normalizeInboundWebhookCreateInput(input)
                if (!normalized.ok) {
                    return yield* Effect.fail(
                        invalid(normalized.reason, normalized.message)
                    )
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const endpointCount = yield* store(() =>
                    repository.countActiveEndpoints(claims)
                )
                if (endpointCount >= this.config.maxEndpoints) {
                    return yield* Effect.fail(
                        quota(
                            'webhook_endpoint_quota_exceeded',
                            'Webhook endpoint quota exceeded for this workload',
                            { limit: this.config.maxEndpoints }
                        )
                    )
                }
                const now = this.now()
                const createdSince = yield* store(() =>
                    repository.countCreatesSince(
                        claims,
                        new Date(now.getTime() - 60_000)
                    )
                )
                if (createdSince >= this.config.createRateLimitPerMinute) {
                    return yield* Effect.fail(
                        quota(
                            'webhook_create_rate_limited',
                            'Webhook create rate limit exceeded',
                            {
                                limitPerMinute:
                                    this.config.createRateLimitPerMinute,
                            }
                        )
                    )
                }
                const values: InboundWebhookCreateValues = normalized.value
                const token = generateWebhookToken()
                const secret = generateWebhookSigningSecret()
                const id = randomUUID()
                const row: RuntimeAppWebhookEndpointRecord = {
                    id,
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    name: values.name,
                    enabled: values.enabled,
                    tokenHash: hashWebhookToken(token),
                    secret,
                    secretRotatedAt: null,
                    eventFilters: values.eventFilters,
                    maxBodyBytes: values.maxBodyBytes,
                    rateLimitPerMinute: values.rateLimitPerMinute,
                    forwardTimeoutMs: values.forwardTimeoutMs,
                    createdBy: claims.act,
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* store(() =>
                    repository.insertEndpoint(row)
                )
                const publicPath = this.publicPathFor(token)
                yield* this.audit(
                    repository,
                    claims,
                    'webhooks.inbound.create',
                    'runtime_app_webhook_endpoint',
                    inserted.id,
                    'allowed',
                    null,
                    {
                        name: values.name,
                        enabled: values.enabled,
                        eventFilters: values.eventFilters,
                        maxBodyBytes: values.maxBodyBytes,
                        rateLimitPerMinute: values.rateLimitPerMinute,
                        forwardTimeoutMs: values.forwardTimeoutMs,
                    }
                )
                return {
                    endpoint: this.endpointView(inserted, publicPath),
                    publicToken: token,
                    publicPath,
                    signingSecret: secret,
                    webhookSecretHeader: RUNTIME_APP_WEBHOOK_SECRET_HEADER,
                    signatureHeader: RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER,
                }
            })
        }

        rotateInboundSecret(
            claims: WorkloadAssertionClaims,
            endpointId: string,
            input: unknown
        ): ReturnType<RuntimeAppWebhooksServiceShape['rotateInboundSecret']> {
            return Effect.gen({ self: this }, function* () {
                const normalized = normalizeRotateSecretInput(input)
                if (!normalized.ok) {
                    return yield* Effect.fail(
                        invalid(normalized.reason, normalized.message)
                    )
                }
                if (
                    typeof endpointId !== 'string' ||
                    endpointId.trim() === ''
                ) {
                    return yield* Effect.fail(
                        invalid(
                            'invalid_endpoint_id',
                            'Webhook endpoint id is required'
                        )
                    )
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const existing = yield* store(() =>
                    repository.findEndpoint(claims, endpointId)
                )
                if (existing === null) {
                    return yield* Effect.fail(
                        notFound(
                            'webhook_endpoint_not_found',
                            'Webhook endpoint not found'
                        )
                    )
                }
                const now = this.now()
                const secret = generateWebhookSigningSecret()
                const token = normalized.rotateToken
                    ? generateWebhookToken()
                    : null
                const updated = yield* store(() =>
                    repository.updateEndpoint(claims, endpointId, {
                        secret,
                        secretRotatedAt: now,
                        updatedAt: now,
                        ...(token === null
                            ? {}
                            : { tokenHash: hashWebhookToken(token) }),
                    })
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        notFound(
                            'webhook_endpoint_not_found',
                            'Webhook endpoint not found'
                        )
                    )
                }
                const publicPath =
                    token === null ? null : this.publicPathFor(token)
                yield* this.audit(
                    repository,
                    claims,
                    'webhooks.inbound.rotateSecret',
                    'runtime_app_webhook_endpoint',
                    updated.id,
                    'allowed',
                    null,
                    { rotateToken: normalized.rotateToken }
                )
                return {
                    endpoint: this.endpointView(updated, publicPath),
                    signingSecret: secret,
                    publicToken: token,
                    publicPath,
                }
            })
        }

        deleteInbound(
            claims: WorkloadAssertionClaims,
            endpointId: string
        ): ReturnType<RuntimeAppWebhooksServiceShape['deleteInbound']> {
            return Effect.gen({ self: this }, function* () {
                if (
                    typeof endpointId !== 'string' ||
                    endpointId.trim() === ''
                ) {
                    return yield* Effect.fail(
                        invalid(
                            'invalid_endpoint_id',
                            'Webhook endpoint id is required'
                        )
                    )
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const now = this.now()
                const deleted = yield* store(() =>
                    repository.deleteEndpoint(claims, endpointId, now)
                )
                if (deleted === null) {
                    return yield* Effect.fail(
                        notFound(
                            'webhook_endpoint_not_found',
                            'Webhook endpoint not found'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'webhooks.inbound.delete',
                    'runtime_app_webhook_endpoint',
                    endpointId,
                    'allowed',
                    null,
                    { name: deleted.name }
                )
                return { deleted: true } as const
            })
        }

        listInboundDeliveries(
            claims: WorkloadAssertionClaims,
            query: unknown
        ): ReturnType<RuntimeAppWebhooksServiceShape['listInboundDeliveries']> {
            return Effect.gen({ self: this }, function* () {
                if (!isRecord(query)) {
                    return yield* Effect.fail(
                        invalid('invalid_query', 'Query must be an object')
                    )
                }
                const limitParsed = parseWebhookListLimit(query.limit)
                if (!limitParsed.ok) {
                    return yield* Effect.fail(
                        invalid(limitParsed.reason, limitParsed.message)
                    )
                }
                const cursorParsed = parseWebhookDeliveryCursor(query.cursor)
                if (!cursorParsed.ok) {
                    return yield* Effect.fail(
                        invalid(cursorParsed.reason, cursorParsed.message)
                    )
                }
                const statusParsed = parseDeliveryStatus(
                    query.status,
                    RUNTIME_APP_WEBHOOK_INBOUND_DELIVERY_STATUSES
                )
                if (!statusParsed.ok) {
                    return yield* Effect.fail(
                        invalid(statusParsed.reason, statusParsed.message)
                    )
                }
                let endpointId: string | null = null
                if (
                    query.endpointId !== undefined &&
                    query.endpointId !== null &&
                    query.endpointId !== ''
                ) {
                    if (
                        typeof query.endpointId !== 'string' ||
                        !UUID_PATTERN.test(query.endpointId)
                    ) {
                        return yield* Effect.fail(
                            invalid(
                                'invalid_endpoint_id',
                                'endpointId must be a UUID'
                            )
                        )
                    }
                    endpointId = query.endpointId
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const rows = yield* store(() =>
                    repository.listInboundDeliveries(claims, {
                        cursor: cursorParsed.cursor,
                        limit: limitParsed.limit + 1,
                        endpointId,
                        status: statusParsed.status ?? null,
                    })
                )
                const page = rows.slice(0, limitParsed.limit)
                const nextCursor =
                    rows.length > limitParsed.limit && page.length > 0
                        ? encodeWebhookDeliveryCursor({
                              createdAt: page[page.length - 1]!.createdAt,
                              id: page[page.length - 1]!.id,
                          })
                        : null
                return {
                    deliveries: page.map((row) =>
                        this.inboundDeliveryView(row)
                    ),
                    nextCursor,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        listOutbound(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppWebhooksServiceShape['listOutbound']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppWebhooksRepository
                const rows = yield* store(() =>
                    repository.listSubscriptions(claims)
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    subscriptions: rows.map((row) =>
                        this.subscriptionView(row)
                    ),
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        createOutbound(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): ReturnType<RuntimeAppWebhooksServiceShape['createOutbound']> {
            return Effect.gen({ self: this }, function* () {
                const normalized = normalizeOutboundWebhookCreateInput(input)
                if (!normalized.ok) {
                    return yield* Effect.fail(
                        invalid(normalized.reason, normalized.message)
                    )
                }
                const values = normalized.value
                const urlCheck = yield* Effect.promise(() =>
                    validateWebhookUrl(values.url, {
                        ...(this.resolveHost === undefined
                            ? {}
                            : { resolve: this.resolveHost }),
                    })
                )
                if (!urlCheck.ok) {
                    if (urlCheck.reason === 'ssrf_blocked') {
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                'ssrf_blocked',
                                urlCheck.message,
                                {
                                    dependency:
                                        urlCheck.dependency ??
                                        RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
                                    manualPath:
                                        urlCheck.manualPath ??
                                        RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    return yield* Effect.fail(
                        invalid(urlCheck.reason, urlCheck.message)
                    )
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const count = yield* store(() =>
                    repository.countSubscriptions(claims)
                )
                if (count >= this.config.maxSubscriptions) {
                    return yield* Effect.fail(
                        quota(
                            'webhook_subscription_quota_exceeded',
                            'Webhook subscription quota exceeded for this workload',
                            { limit: this.config.maxSubscriptions }
                        )
                    )
                }
                const now = this.now()
                const createdSince = yield* store(() =>
                    repository.countSubscriptionCreatesSince(
                        claims,
                        new Date(now.getTime() - 60_000)
                    )
                )
                if (createdSince >= this.config.createRateLimitPerMinute) {
                    return yield* Effect.fail(
                        quota(
                            'webhook_create_rate_limited',
                            'Webhook create rate limit exceeded',
                            {
                                limitPerMinute:
                                    this.config.createRateLimitPerMinute,
                            }
                        )
                    )
                }
                const secret = values.secret ?? generateWebhookSigningSecret()
                const id = randomUUID()
                const row: RuntimeAppWebhookSubscriptionRecord = {
                    id,
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    name: values.name,
                    url: urlCheck.url,
                    secret,
                    secretRotatedAt: null,
                    eventFilters: values.eventFilters,
                    enabled: values.enabled,
                    timeoutMs: values.timeoutMs,
                    maxAttempts: values.maxAttempts,
                    backoffBaseMs: values.backoffBaseMs,
                    backoffMaxMs: values.backoffMaxMs,
                    lastEventSequence: 0,
                    createdBy: claims.act,
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* store(() =>
                    repository.insertSubscription(row)
                )
                yield* this.audit(
                    repository,
                    claims,
                    'webhooks.outbound.create',
                    'runtime_app_webhook_subscription',
                    inserted.id,
                    'allowed',
                    null,
                    {
                        name: values.name,
                        enabled: values.enabled,
                        eventFilters: values.eventFilters,
                        timeoutMs: values.timeoutMs,
                        maxAttempts: values.maxAttempts,
                        backoffBaseMs: values.backoffBaseMs,
                        backoffMaxMs: values.backoffMaxMs,
                    }
                )
                return {
                    subscription: this.subscriptionView(inserted),
                    signingSecret: secret,
                    signatureHeader: RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER,
                }
            })
        }

        deleteOutbound(
            claims: WorkloadAssertionClaims,
            subscriptionId: string
        ): ReturnType<RuntimeAppWebhooksServiceShape['deleteOutbound']> {
            return Effect.gen({ self: this }, function* () {
                if (
                    typeof subscriptionId !== 'string' ||
                    subscriptionId.trim() === ''
                ) {
                    return yield* Effect.fail(
                        invalid(
                            'invalid_subscription_id',
                            'Webhook subscription id is required'
                        )
                    )
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const deleted = yield* store(() =>
                    repository.deleteSubscription(claims, subscriptionId)
                )
                if (deleted === null) {
                    return yield* Effect.fail(
                        notFound(
                            'webhook_subscription_not_found',
                            'Webhook subscription not found'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'webhooks.outbound.delete',
                    'runtime_app_webhook_subscription',
                    subscriptionId,
                    'allowed',
                    null,
                    { name: deleted.name }
                )
                return { deleted: true } as const
            })
        }

        listOutboundDeliveries(
            claims: WorkloadAssertionClaims,
            query: unknown
        ): ReturnType<
            RuntimeAppWebhooksServiceShape['listOutboundDeliveries']
        > {
            return Effect.gen({ self: this }, function* () {
                if (!isRecord(query)) {
                    return yield* Effect.fail(
                        invalid('invalid_query', 'Query must be an object')
                    )
                }
                const limitParsed = parseWebhookListLimit(query.limit)
                if (!limitParsed.ok) {
                    return yield* Effect.fail(
                        invalid(limitParsed.reason, limitParsed.message)
                    )
                }
                const cursorParsed = parseWebhookDeliveryCursor(query.cursor)
                if (!cursorParsed.ok) {
                    return yield* Effect.fail(
                        invalid(cursorParsed.reason, cursorParsed.message)
                    )
                }
                const statusParsed = parseDeliveryStatus(
                    query.status,
                    RUNTIME_APP_WEBHOOK_OUTBOUND_DELIVERY_STATUSES
                )
                if (!statusParsed.ok) {
                    return yield* Effect.fail(
                        invalid(statusParsed.reason, statusParsed.message)
                    )
                }
                let subscriptionId: string | null = null
                if (
                    query.subscriptionId !== undefined &&
                    query.subscriptionId !== null &&
                    query.subscriptionId !== ''
                ) {
                    if (
                        typeof query.subscriptionId !== 'string' ||
                        !UUID_PATTERN.test(query.subscriptionId)
                    ) {
                        return yield* Effect.fail(
                            invalid(
                                'invalid_subscription_id',
                                'subscriptionId must be a UUID'
                            )
                        )
                    }
                    subscriptionId = query.subscriptionId
                }
                const repository = yield* RuntimeAppWebhooksRepository
                const filter: RuntimeAppWebhookOutboundDeliveryFilter = {
                    cursor: cursorParsed.cursor,
                    limit: limitParsed.limit + 1,
                    subscriptionId,
                    status: statusParsed.status ?? null,
                }
                const rows = yield* store(() =>
                    repository.listOutboundDeliveries(claims, filter)
                )
                const page = rows.slice(0, limitParsed.limit)
                const nextCursor =
                    rows.length > limitParsed.limit && page.length > 0
                        ? encodeWebhookDeliveryCursor({
                              createdAt: page[page.length - 1]!.createdAt,
                              id: page[page.length - 1]!.id,
                          })
                        : null
                return {
                    deliveries: page.map((row) =>
                        this.outboundDeliveryView(row)
                    ),
                    nextCursor,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        handlePublicDelivery(
            input: PublicInboundDeliveryInput
        ): ReturnType<RuntimeAppWebhooksServiceShape['handlePublicDelivery']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppWebhooksRepository
                const forwardPort = yield* RuntimeAppWebhookForwardPort
                const now = input.now instanceof Date ? input.now : this.now()
                const body = normalizeBody(input.rawBody)
                const token =
                    typeof input.token === 'string' ? input.token.trim() : ''
                if (token === '') {
                    return {
                        httpStatus: 404,
                        body: errorBody(
                            'NOT_FOUND',
                            'webhook_not_found',
                            'Webhook endpoint not found'
                        ),
                    }
                }
                const endpoint = yield* store(() =>
                    repository.findEndpointByTokenHash(hashWebhookToken(token))
                )
                if (endpoint === null || !endpoint.enabled) {
                    if (endpoint !== null) {
                        yield* this.audit(
                            repository,
                            claimsFromEndpoint(endpoint),
                            'webhooks.inbound.deliver',
                            'runtime_app_webhook_endpoint',
                            endpoint.id,
                            'denied',
                            'endpoint_disabled',
                            null
                        )
                    }
                    return {
                        httpStatus: 404,
                        body: errorBody(
                            'NOT_FOUND',
                            'webhook_not_found',
                            'Webhook endpoint not found'
                        ),
                    }
                }
                if (body === null) {
                    return {
                        httpStatus: 400,
                        body: errorBody(
                            'INVALID_ARGUMENT',
                            'raw_body_unavailable',
                            'Raw request body is required for signature verification'
                        ),
                    }
                }
                const idempotencyKey = normalizeIdempotencyKey(
                    headerValue(input.headers, 'idempotency-key') ??
                        headerValue(input.headers, 'x-deployer-delivery-id')
                )
                const eventType = normalizeEventTypeHeader(
                    headerValue(input.headers, 'x-deployer-event') ??
                        headerValue(input.headers, 'x-deployer-event-type')
                )
                const safeHeaders = safeWebhookHeaders(input.headers)
                const bodySha256 = webhookBodySha256(body)
                const bodySizeBytes = body.length
                const auditClaims = claimsFromEndpoint(endpoint)
                const metadata: Record<string, unknown> = {
                    headers: safeHeaders,
                    ...(input.sourceIp === undefined ||
                    input.sourceIp === null ||
                    input.sourceIp === ''
                        ? {}
                        : { sourceIp: input.sourceIp }),
                }
                const replay = (
                    row: RuntimeAppWebhookInboundDeliveryRecord
                ): PublicInboundDeliveryResult => {
                    const httpStatus =
                        row.httpStatus ??
                        (row.status === 'forwarded'
                            ? 202
                            : row.status === 'failed'
                              ? 502
                              : row.status === 'refused'
                                ? 503
                                : row.status === 'rate_limited'
                                  ? 429
                                  : row.status === 'rejected'
                                    ? 401
                                    : 202)
                    const bodyOut: Record<string, unknown> = {
                        accepted: row.status === 'forwarded',
                        status: row.status,
                        deliveryId: row.id,
                        replayed: true,
                    }
                    if (row.status === 'refused') {
                        const refusal = mapInboundRefusal(row)
                        if (refusal !== null) bodyOut.error = refusal
                    }
                    return {
                        httpStatus,
                        body: bodyOut,
                        ...(row.status === 'rate_limited'
                            ? { headers: { 'retry-after': '60' } }
                            : {}),
                    }
                }
                if (idempotencyKey !== null) {
                    const existing = yield* store(() =>
                        repository.findInboundByIdempotency(
                            endpoint.id,
                            idempotencyKey
                        )
                    )
                    if (existing !== null) return replay(existing)
                }
                const baseRow = (
                    overrides: Partial<RuntimeAppWebhookInboundDeliveryRecord> &
                        Pick<
                            RuntimeAppWebhookInboundDeliveryRecord,
                            'id' | 'status'
                        >
                ): RuntimeAppWebhookInboundDeliveryRecord =>
                    ({
                        endpointId: endpoint.id,
                        organizationId: endpoint.organizationId,
                        projectId: endpoint.projectId,
                        environmentId: endpoint.environmentId,
                        environment: endpoint.environment,
                        serviceId: endpoint.serviceId,
                        deploymentId: endpoint.deploymentId,
                        workloadId: endpoint.workloadId,
                        eventType,
                        idempotencyKey,
                        bodySha256,
                        bodySizeBytes,
                        signatureVerified: false,
                        httpStatus: null,
                        forwardStatusCode: null,
                        attempts: 1,
                        durationMs: null,
                        lastError: null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        metadata,
                        receivedAt: now,
                        completedAt: null,
                        createdAt: now,
                        updatedAt: now,
                        ...overrides,
                    }) as RuntimeAppWebhookInboundDeliveryRecord
                const persistRow = (
                    row: RuntimeAppWebhookInboundDeliveryRecord
                ): Effect.Effect<
                    RuntimeAppWebhookInboundDeliveryRecord,
                    RuntimeAppG03ServiceError
                > =>
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result =
                                await repository.insertInboundDelivery(row)
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.catch((cause) =>
                            Effect.gen(function* () {
                                if (
                                    idempotencyKey !== null &&
                                    isUniqueViolation(cause)
                                ) {
                                    const existing = yield* store(() =>
                                        repository.findInboundByIdempotency(
                                            endpoint.id,
                                            idempotencyKey
                                        )
                                    )
                                    if (existing !== null) return existing
                                }
                                return yield* Effect.fail(
                                    new RuntimeAppG03UnavailableError(
                                        'webhook_store_unavailable',
                                        'Runtime app webhook store is unavailable',
                                        {
                                            dependency: 'runtime-database',
                                            reason: 'webhook_store_unavailable',
                                        }
                                    )
                                )
                            })
                        )
                    )
                const rejectedResult = (
                    row: RuntimeAppWebhookInboundDeliveryRecord,
                    reason: string,
                    auditOutcome: 'denied' | 'failed'
                ): Effect.Effect<
                    RuntimeAppWebhookInboundDeliveryRecord,
                    RuntimeAppG03ServiceError
                > =>
                    Effect.gen({ self: this }, function* () {
                        const saved = yield* persistRow(row)
                        if (saved.id === row.id) {
                            yield* this.audit(
                                repository,
                                auditClaims,
                                'webhooks.inbound.deliver',
                                'runtime_app_webhook_endpoint',
                                endpoint.id,
                                auditOutcome,
                                reason,
                                {
                                    deliveryId: saved.id,
                                    status: saved.status,
                                    httpStatus: saved.httpStatus,
                                    eventType,
                                    bodySizeBytes,
                                    signatureVerified: saved.signatureVerified,
                                    headers: safeHeaders,
                                }
                            )
                        }
                        return saved
                    })

                if (bodySizeBytes > endpoint.maxBodyBytes) {
                    const row = baseRow({
                        id: randomUUID(),
                        status: 'rejected',
                        httpStatus: 413,
                        lastError: 'payload_too_large',
                        completedAt: now,
                    })
                    const saved = yield* rejectedResult(
                        row,
                        'payload_too_large',
                        'denied'
                    )
                    if (saved.id !== row.id) return replay(saved)
                    return {
                        httpStatus: 413,
                        body: errorBody(
                            'PAYLOAD_TOO_LARGE',
                            'payload_too_large',
                            'Webhook payload exceeds the endpoint size limit'
                        ),
                    }
                }

                const recentCount = yield* store(() =>
                    repository.countReceivedSince(
                        endpoint.id,
                        new Date(now.getTime() - 60_000)
                    )
                )
                if (recentCount >= endpoint.rateLimitPerMinute) {
                    const row = baseRow({
                        id: randomUUID(),
                        status: 'rate_limited',
                        httpStatus: 429,
                        lastError: 'rate_limit_exceeded',
                        completedAt: now,
                    })
                    const saved = yield* rejectedResult(
                        row,
                        'rate_limit_exceeded',
                        'denied'
                    )
                    if (saved.id !== row.id) return replay(saved)
                    return {
                        httpStatus: 429,
                        headers: { 'retry-after': '60' },
                        body: {
                            ...errorBody(
                                'RESOURCE_EXHAUSTED',
                                'rate_limit_exceeded',
                                'Webhook rate limit exceeded'
                            ),
                            status: 'rate_limited',
                        },
                    }
                }

                const signatureHeader = headerValue(
                    input.headers,
                    RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER
                )
                const verification: WebhookSignatureVerification =
                    verifyWebhookSignature({
                        header: signatureHeader,
                        secret: endpoint.secret,
                        rawBody: body,
                        now,
                        toleranceSeconds: this.config.signatureToleranceSeconds,
                    })
                if (!verification.ok) {
                    const row = baseRow({
                        id: randomUUID(),
                        status: 'rejected',
                        httpStatus: 401,
                        signatureVerified: false,
                        lastError: verification.reason,
                        completedAt: now,
                    })
                    const saved = yield* rejectedResult(
                        row,
                        verification.reason,
                        'denied'
                    )
                    if (saved.id !== row.id) return replay(saved)
                    return {
                        httpStatus: 401,
                        body: errorBody(
                            'UNAUTHENTICATED',
                            'invalid_signature',
                            'Webhook signature verification failed'
                        ),
                    }
                }

                if (!eventMatchesFilters(eventType, endpoint.eventFilters)) {
                    const saved = yield* persistRow(
                        baseRow({
                            id: randomUUID(),
                            status: 'ignored',
                            httpStatus: 202,
                            signatureVerified: true,
                            completedAt: now,
                        })
                    )
                    if (saved.status !== 'ignored') return replay(saved)
                    yield* this.audit(
                        repository,
                        auditClaims,
                        'webhooks.inbound.deliver',
                        'runtime_app_webhook_endpoint',
                        endpoint.id,
                        'allowed',
                        'event_filtered',
                        {
                            deliveryId: saved.id,
                            status: saved.status,
                            eventType,
                            bodySizeBytes,
                            signatureVerified: true,
                        }
                    )
                    return {
                        httpStatus: 202,
                        body: {
                            accepted: false,
                            status: 'ignored',
                            deliveryId: saved.id,
                        },
                    }
                }

                const deliveryId = randomUUID()
                const received = yield* persistRow(
                    baseRow({
                        id: deliveryId,
                        status: 'received',
                        signatureVerified: true,
                    })
                )
                if (received.id !== deliveryId) return replay(received)

                const forwardHeaders: Record<string, string> = {}
                const allowedForwardHeaders = [
                    'content-type',
                    'user-agent',
                    RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER,
                    'idempotency-key',
                ] as const
                for (const name of allowedForwardHeaders) {
                    const value = headerForForward(input.headers, name)
                    if (value !== null) forwardHeaders[name] = value
                }
                forwardHeaders['content-type'] =
                    forwardHeaders['content-type'] ?? 'application/octet-stream'
                forwardHeaders['x-deployer-event'] = eventType
                forwardHeaders['x-deployer-event-type'] = eventType
                forwardHeaders['x-deployer-delivery-id'] = deliveryId

                const forwardResult: WebhookForwardResult =
                    yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await forwardPort.forward({
                                endpoint: {
                                    id: endpoint.id,
                                    organizationId: endpoint.organizationId,
                                    projectId: endpoint.projectId,
                                    environmentId: endpoint.environmentId,
                                    environment: endpoint.environment,
                                    serviceId: endpoint.serviceId,
                                    deploymentId: endpoint.deploymentId,
                                    workloadId: endpoint.workloadId,
                                },
                                headers: forwardHeaders,
                                body,
                                eventType,
                                deliveryId,
                                timeoutMs: endpoint.forwardTimeoutMs,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => sanitizeWebhookError(cause, 300),
                    }).pipe(
                        Effect.match({
                            onSuccess: (result): WebhookForwardResult => result,
                            onFailure: (message): WebhookForwardFailure => ({
                                ok: false,
                                refusal: {
                                    code: RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE,
                                    dependency:
                                        RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
                                    manualPath:
                                        RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
                                    message,
                                },
                                durationMs: 0,
                            }),
                        })
                    )

                const completedAt = this.now()
                if (forwardResult.ok) {
                    const success =
                        forwardResult.statusCode >= 200 &&
                        forwardResult.statusCode <= 299
                    const patch: RuntimeAppWebhookInboundDeliveryPatch = success
                        ? {
                              status: 'forwarded',
                              httpStatus: 202,
                              forwardStatusCode: forwardResult.statusCode,
                              durationMs: Math.max(
                                  0,
                                  Math.floor(forwardResult.durationMs)
                              ),
                              lastError: null,
                              completedAt,
                              updatedAt: completedAt,
                          }
                        : {
                              status: 'failed',
                              httpStatus: 502,
                              forwardStatusCode: forwardResult.statusCode,
                              durationMs: Math.max(
                                  0,
                                  Math.floor(forwardResult.durationMs)
                              ),
                              lastError: sanitizeWebhookError(
                                  `workload app responded with status ${String(forwardResult.statusCode)}`,
                                  500
                              ),
                              completedAt,
                              updatedAt: completedAt,
                          }
                    const updated = yield* store(() =>
                        repository.updateInboundDelivery(deliveryId, patch)
                    )
                    yield* this.audit(
                        repository,
                        auditClaims,
                        'webhooks.inbound.deliver',
                        'runtime_app_webhook_endpoint',
                        endpoint.id,
                        success ? 'allowed' : 'failed',
                        success
                            ? null
                            : `forward_status_${String(forwardResult.statusCode)}`,
                        {
                            deliveryId,
                            status: updated?.status ?? patch.status,
                            httpStatus: patch.httpStatus,
                            forwardStatusCode: forwardResult.statusCode,
                            durationMs: patch.durationMs,
                            eventType,
                            bodySizeBytes,
                            signatureVerified: true,
                        }
                    )
                    if (success) {
                        return {
                            httpStatus: 202,
                            body: {
                                accepted: true,
                                status: 'forwarded',
                                deliveryId,
                            },
                        }
                    }
                    return {
                        httpStatus: 502,
                        body: {
                            accepted: false,
                            status: 'failed',
                            deliveryId,
                            error: {
                                code: 'FAILED',
                                reason: 'webhook_forward_failed',
                                message:
                                    'Workload app rejected the forwarded webhook',
                            },
                        },
                    }
                }
                const refusal = forwardResult.refusal
                const durationMs = Math.max(
                    0,
                    Math.floor(forwardResult.durationMs)
                )
                const refusalPatch: ForwardFailurePatch = {
                    status: 'refused',
                    httpStatus: 503,
                    forwardStatusCode:
                        forwardResult.statusCode !== undefined &&
                        forwardResult.statusCode !== null
                            ? forwardResult.statusCode
                            : null,
                    durationMs,
                    lastError: refusalMessage(refusal),
                    refusalCode: refusal.code,
                    dependency: refusal.dependency,
                    manualPath: refusal.manualPath,
                    completedAt,
                    updatedAt: completedAt,
                }
                yield* store(() =>
                    repository.updateInboundDelivery(deliveryId, refusalPatch)
                )
                yield* this.audit(
                    repository,
                    auditClaims,
                    'webhooks.inbound.deliver',
                    'runtime_app_webhook_endpoint',
                    endpoint.id,
                    'failed',
                    refusal.code,
                    {
                        deliveryId,
                        status: 'refused',
                        httpStatus: 503,
                        refusalCode: refusal.code,
                        dependency: refusal.dependency,
                        durationMs,
                        eventType,
                        bodySizeBytes,
                        signatureVerified: true,
                    }
                )
                return {
                    httpStatus: 503,
                    body: {
                        accepted: false,
                        status: 'refused',
                        deliveryId,
                        error: {
                            code: 'UNAVAILABLE',
                            reason: refusal.code,
                            message: refusalMessage(refusal),
                            dependency: refusal.dependency,
                            manualPath: refusal.manualPath,
                        },
                    },
                }
            })
        }
    }
}

export type {
    RuntimeAppWebhookInboundDeliveryStatus,
    RuntimeAppWebhookOutboundDeliveryStatus,
}
