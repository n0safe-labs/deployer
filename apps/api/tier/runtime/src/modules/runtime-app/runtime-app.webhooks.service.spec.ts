import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { RuntimeAppG03Error } from './runtime-app.g03.errors'
import {
    RuntimeAppWebhookForwardPort,
    type WebhookForwardInput,
    type WebhookForwardResult,
} from './runtime-app.webhooks.forward'
import {
    RuntimeAppWebhooksRepository,
    type RuntimeAppWebhookAuditEvent,
    type RuntimeAppWebhookDeliveryRecord,
    type RuntimeAppWebhookEndpointPatch,
    type RuntimeAppWebhookEndpointRecord,
    type RuntimeAppWebhookEndpointView,
    type RuntimeAppWebhookInboundDeliveryPatch,
    type RuntimeAppWebhookInboundDeliveryRecord,
    type RuntimeAppWebhookSubscriptionRecord,
    type RuntimeAppWebhookSubscriptionView,
    type RuntimeAppWebhooksRepositoryShape,
} from './runtime-app.webhooks.repository'
import {
    encodeWebhookDeliveryCursor,
    signWebhookPayload,
} from './runtime-app.webhooks.rules'
import {
    RuntimeAppWebhooksService,
    type PublicInboundDeliveryResult,
} from './runtime-app.webhooks.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['webhooks.read', 'webhooks.manage'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

const otherClaims: WorkloadAssertionClaims = {
    ...claims,
    organizationId: '99999999-9999-4999-8999-999999999999',
    requestId: 'req_other',
}

type FakeState = {
    endpoints: RuntimeAppWebhookEndpointRecord[]
    inbound: RuntimeAppWebhookInboundDeliveryRecord[]
    subscriptions: RuntimeAppWebhookSubscriptionRecord[]
    deliveries: RuntimeAppWebhookDeliveryRecord[]
    audits: RuntimeAppWebhookAuditEvent[]
}

function omitSecret<T extends { readonly secret: string }>(
    row: T
): Omit<T, 'secret'> {
    const { secret: _secret, ...rest } = row
    return rest
}

function inScope(
    row: {
        readonly organizationId: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly workloadId: string
    },
    c: WorkloadAssertionClaims
): boolean {
    return (
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === c.sub
    )
}

function makeFakeRepository(): {
    repo: RuntimeAppWebhooksRepositoryShape
    state: FakeState
} {
    const state: FakeState = {
        endpoints: [],
        inbound: [],
        subscriptions: [],
        deliveries: [],
        audits: [],
    }
    const repo = {
        async listEndpoints(c: WorkloadAssertionClaims) {
            return state.endpoints
                .filter((row) => inScope(row, c))
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        b.id.localeCompare(a.id)
                )
                .map(omitSecret)
        },
        async findEndpoint(c: WorkloadAssertionClaims, id: string) {
            const row = state.endpoints.find(
                (entry) => entry.id === id && inScope(entry, c)
            )
            return row === undefined ? null : omitSecret(row)
        },
        async findEndpointByTokenHash(tokenHash: string) {
            return (
                state.endpoints.find((row) => row.tokenHash === tokenHash) ??
                null
            )
        },
        async insertEndpoint(row: RuntimeAppWebhookEndpointRecord) {
            state.endpoints.push(row)
            return omitSecret(row)
        },
        async updateEndpoint(
            c: WorkloadAssertionClaims,
            id: string,
            patch: RuntimeAppWebhookEndpointPatch
        ) {
            const index = state.endpoints.findIndex(
                (row) => row.id === id && inScope(row, c)
            )
            if (index < 0) return null
            const { updatedAt: _u, ...rest } = patch
            const defined = Object.fromEntries(
                Object.entries(rest).filter(([, v]) => v !== undefined)
            )
            const next: RuntimeAppWebhookEndpointRecord = {
                ...state.endpoints[index]!,
                ...(defined as Partial<RuntimeAppWebhookEndpointRecord>),
                updatedAt: patch.updatedAt ?? new Date(),
            }
            state.endpoints[index] = next
            return omitSecret(next)
        },
        async deleteEndpoint(
            c: WorkloadAssertionClaims,
            id: string,
            _now: Date
        ) {
            const index = state.endpoints.findIndex(
                (row) => row.id === id && inScope(row, c)
            )
            if (index < 0) return null
            const [removed] = state.endpoints.splice(index, 1)
            state.inbound = state.inbound.filter((row) => row.endpointId !== id)
            return removed === undefined ? null : omitSecret(removed)
        },
        async countActiveEndpoints(c: WorkloadAssertionClaims) {
            return state.endpoints.filter((row) => inScope(row, c)).length
        },
        async countCreatesSince(c: WorkloadAssertionClaims, since: Date) {
            return state.endpoints.filter(
                (row) =>
                    inScope(row, c) &&
                    row.createdAt.getTime() >= since.getTime()
            ).length
        },
        async insertInboundDelivery(
            row: RuntimeAppWebhookInboundDeliveryRecord
        ) {
            if (
                row.idempotencyKey !== null &&
                state.inbound.some(
                    (entry) =>
                        entry.endpointId === row.endpointId &&
                        entry.idempotencyKey === row.idempotencyKey
                )
            ) {
                throw Object.assign(
                    new Error('duplicate key value violates unique constraint'),
                    { code: '23505' }
                )
            }
            state.inbound.push(row)
            return row
        },
        async findInboundByIdempotency(
            endpointId: string,
            idempotencyKey: string
        ) {
            return (
                state.inbound.find(
                    (row) =>
                        row.endpointId === endpointId &&
                        row.idempotencyKey === idempotencyKey
                ) ?? null
            )
        },
        async updateInboundDelivery(
            id: string,
            patch: RuntimeAppWebhookInboundDeliveryPatch
        ) {
            const index = state.inbound.findIndex((row) => row.id === id)
            if (index < 0) return null
            const defined = Object.fromEntries(
                Object.entries(patch).filter(([, v]) => v !== undefined)
            )
            const next: RuntimeAppWebhookInboundDeliveryRecord = {
                ...state.inbound[index]!,
                ...(defined as Partial<RuntimeAppWebhookInboundDeliveryRecord>),
                updatedAt: patch.updatedAt ?? new Date(),
            }
            state.inbound[index] = next
            return next
        },
        async listInboundDeliveries(
            c: WorkloadAssertionClaims,
            filter: {
                readonly cursor?: {
                    readonly at: string
                    readonly atMs: number
                    readonly id: string
                } | null
                readonly limit: number
                readonly endpointId?: string | null
                readonly status?: string | null
            }
        ) {
            return state.inbound
                .filter(
                    (row) =>
                        inScope(row, c) &&
                        (filter.endpointId === undefined ||
                            filter.endpointId === null ||
                            filter.endpointId === '' ||
                            row.endpointId === filter.endpointId) &&
                        (filter.status === undefined ||
                            filter.status === null ||
                            row.status === filter.status)
                )
                .filter((row) => {
                    const cursor = filter.cursor ?? null
                    if (cursor === null) return true
                    const at = row.createdAt.getTime()
                    return (
                        at < cursor.atMs ||
                        (at === cursor.atMs && row.id < cursor.id)
                    )
                })
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        b.id.localeCompare(a.id)
                )
                .slice(0, filter.limit)
        },
        async countReceivedSince(endpointId: string, since: Date) {
            return state.inbound.filter(
                (row) =>
                    row.endpointId === endpointId &&
                    row.receivedAt.getTime() >= since.getTime()
            ).length
        },
        async listSubscriptions(c: WorkloadAssertionClaims) {
            return state.subscriptions
                .filter((row) => inScope(row, c))
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        b.id.localeCompare(a.id)
                )
                .map(omitSecret)
        },
        async findSubscription(c: WorkloadAssertionClaims, id: string) {
            const row = state.subscriptions.find(
                (entry) => entry.id === id && inScope(entry, c)
            )
            return row === undefined ? null : omitSecret(row)
        },
        async findSubscriptionForDelivery(id: string) {
            return state.subscriptions.find((row) => row.id === id) ?? null
        },
        async insertSubscription(row: RuntimeAppWebhookSubscriptionRecord) {
            state.subscriptions.push(row)
            return omitSecret(row)
        },
        async deleteSubscription(c: WorkloadAssertionClaims, id: string) {
            const index = state.subscriptions.findIndex(
                (row) => row.id === id && inScope(row, c)
            )
            if (index < 0) return null
            const [removed] = state.subscriptions.splice(index, 1)
            state.deliveries = state.deliveries.filter(
                (row) => row.subscriptionId !== id
            )
            return removed === undefined ? null : omitSecret(removed)
        },
        async countSubscriptions(c: WorkloadAssertionClaims) {
            return state.subscriptions.filter((row) => inScope(row, c)).length
        },
        async countSubscriptionCreatesSince(
            c: WorkloadAssertionClaims,
            since: Date
        ) {
            return state.subscriptions.filter(
                (row) =>
                    inScope(row, c) &&
                    row.createdAt.getTime() >= since.getTime()
            ).length
        },
        async listActiveSubscriptions() {
            return state.subscriptions
                .filter((row) => row.enabled)
                .map(omitSecret)
        },
        async listEventsAfterCursor() {
            return []
        },
        async updateSubscriptionCursor() {},
        async enqueueDeliveries() {
            return []
        },
        async claimDueDeliveries() {
            return []
        },
        async recoverExpiredLeases() {
            return []
        },
        async completeDelivery() {
            return null
        },
        async listOutboundDeliveries(
            c: WorkloadAssertionClaims,
            filter: {
                readonly cursor?: {
                    readonly at: string
                    readonly atMs: number
                    readonly id: string
                } | null
                readonly limit: number
                readonly subscriptionId?: string | null
                readonly status?: string | null
            }
        ) {
            return state.deliveries
                .filter(
                    (row) =>
                        inScope(row, c) &&
                        (filter.subscriptionId === undefined ||
                            filter.subscriptionId === null ||
                            filter.subscriptionId === '' ||
                            row.subscriptionId === filter.subscriptionId) &&
                        (filter.status === undefined ||
                            filter.status === null ||
                            row.status === filter.status)
                )
                .filter((row) => {
                    const cursor = filter.cursor ?? null
                    if (cursor === null) return true
                    const at = row.createdAt.getTime()
                    return (
                        at < cursor.atMs ||
                        (at === cursor.atMs && row.id < cursor.id)
                    )
                })
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        b.id.localeCompare(a.id)
                )
                .slice(0, filter.limit)
        },
        async findOutboundDelivery(c: WorkloadAssertionClaims, id: string) {
            return (
                state.deliveries.find(
                    (row) => row.id === id && inScope(row, c)
                ) ?? null
            )
        },
        async recordAudit(event: RuntimeAppWebhookAuditEvent) {
            state.audits.push(event)
        },
    } as unknown as RuntimeAppWebhooksRepositoryShape
    return { repo, state }
}

type FakeForward = {
    forward: ReturnType<typeof vi.fn>
    port: RuntimeAppWebhookForwardPort['Service']
    calls: WebhookForwardInput[]
}

function makeFakeForward(
    handler: (
        input: WebhookForwardInput
    ) => Promise<WebhookForwardResult> = async () => ({
        ok: true,
        statusCode: 200,
        durationMs: 7,
    })
): FakeForward {
    const calls: WebhookForwardInput[] = []
    const forward = vi.fn(async (input: WebhookForwardInput) => {
        calls.push(input)
        return handler(input)
    })
    return {
        forward,
        port: { forward } as unknown as RuntimeAppWebhookForwardPort['Service'],
        calls,
    }
}

function makeService(
    options: {
        readonly env?: Readonly<Record<string, string | undefined>>
        readonly resolveHost?: (
            host: string
        ) => Promise<
            readonly { readonly address: string; readonly family: number }[]
        >
    } = {}
) {
    return new RuntimeAppWebhooksService.live({
        env: options.env ?? {},
        now: () => NOW,
        ...(options.resolveHost === undefined
            ? {}
            : { resolveHost: options.resolveHost }),
    })
}

async function runService<T>(
    effect: Effect.Effect<
        T,
        unknown,
        RuntimeAppWebhooksRepository | RuntimeAppWebhookForwardPort
    >,
    repo: RuntimeAppWebhooksRepositoryShape,
    forward: FakeForward
): Promise<T> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeAppWebhooksRepository, repo as never),
            Effect.provideService(
                RuntimeAppWebhookForwardPort,
                forward.port as never
            )
        )
    )
}

async function runServiceError<T>(
    effect: Effect.Effect<
        T,
        unknown,
        RuntimeAppWebhooksRepository | RuntimeAppWebhookForwardPort
    >,
    repo: RuntimeAppWebhooksRepositoryShape,
    forward: FakeForward
): Promise<RuntimeAppG03Error> {
    return Effect.runPromise(
        Effect.flip(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppWebhooksRepository,
                    repo as never
                ),
                Effect.provideService(
                    RuntimeAppWebhookForwardPort,
                    forward.port as never
                )
            )
        ) as Effect.Effect<RuntimeAppG03Error>
    )
}

async function createEndpoint(
    service: ReturnType<typeof makeService>,
    repo: RuntimeAppWebhooksRepositoryShape,
    forward: FakeForward,
    input: Record<string, unknown> = { name: 'CI hooks' }
) {
    return runService(service.createInbound(claims, input), repo, forward)
}

function signedHeaders(
    secret: string,
    body: Buffer | string,
    options: {
        readonly timestampSeconds?: number
        readonly event?: string
        readonly idempotencyKey?: string
    } = {}
): Record<string, string> {
    const ts = options.timestampSeconds ?? Math.floor(NOW.getTime() / 1000)
    return {
        'content-type': 'application/json',
        'x-deployer-event': options.event ?? 'app.job.started',
        'x-deployer-signature': signWebhookPayload(secret, ts, body),
        ...(options.idempotencyKey === undefined
            ? {}
            : { 'idempotency-key': options.idempotencyKey }),
    }
}

describe('runtime-app webhooks service: inbound CRUD', () => {
    it('creates an endpoint returning token/secret once and lists redacted views', async () => {
        const service = makeService()
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await createEndpoint(service, repo, forward)
        expect(created.endpoint.name).toBe('CI hooks')
        expect(created.endpoint.enabled).toBe(true)
        expect(created.endpoint.eventFilters).toEqual(['*'])
        expect(created.endpoint.maxBodyBytes).toBe(65536)
        expect(created.endpoint.rateLimitPerMinute).toBe(60)
        expect(created.endpoint.forwardTimeoutMs).toBe(10000)
        expect(created.endpoint.publicBaseUrlConfigured).toBe(false)
        expect(created.endpoint.publicPath).toBe(created.publicPath)
        expect(created.publicPath).toBe(
            `/app-webhooks/inbound/${created.publicToken}`
        )
        expect(created.publicToken).toMatch(/^whk_/)
        expect(created.signingSecret).toMatch(/^whsec_/)
        expect(created.signatureHeader).toBe('x-deployer-signature')
        expect(created.webhookSecretHeader).toBe('x-deployer-webhook-secret')
        expect(JSON.stringify(created.endpoint)).not.toContain(
            created.signingSecret
        )
        expect(
            (created.endpoint as unknown as Record<string, unknown>).secret
        ).toBeUndefined()
        expect(state.endpoints[0]?.secret).toBe(created.signingSecret)
        expect(state.audits[0]?.action).toBe('webhooks.inbound.create')
        expect(JSON.stringify(state.audits[0])).not.toContain(
            created.signingSecret
        )

        const listed = await runService(
            service.listInbound(claims),
            repo,
            forward
        )
        expect(listed.serviceId).toBe(claims.serviceId)
        expect(listed.deploymentId).toBe(claims.deploymentId)
        expect(listed.environment).toBe('production')
        expect(listed.endpoints).toHaveLength(1)
        expect(listed.endpoints[0]?.publicPath).toBeNull()
        expect(listed.endpoints[0]?.publicBaseUrlConfigured).toBe(false)
        expect(JSON.stringify(listed)).not.toContain(created.publicToken)
        expect(JSON.stringify(listed)).not.toContain(created.signingSecret)
        expect(JSON.stringify(listed)).not.toContain('secret')
    })

    it('uses configured public base URL in create response', async () => {
        const service = makeService({
            env: {
                RUNTIME_APP_WEBHOOK_PUBLIC_BASE_URL:
                    'https://hooks.example.com/',
            },
        })
        const { repo } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await createEndpoint(service, repo, forward)
        expect(created.endpoint.publicBaseUrlConfigured).toBe(true)
        expect(created.publicPath).toBe(
            `https://hooks.example.com/app-webhooks/inbound/${created.publicToken}`
        )
    })

    it('rotates the secret once and optionally rotates the token', async () => {
        const service = makeService()
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await createEndpoint(service, repo, forward)
        const oldHash = state.endpoints[0]!.tokenHash

        const rotated = await runService(
            service.rotateInboundSecret(claims, created.endpoint.id, {
                rotateToken: false,
            }),
            repo,
            forward
        )
        expect(rotated.signingSecret).not.toBe(created.signingSecret)
        expect(rotated.publicToken).toBeNull()
        expect(rotated.publicPath).toBeNull()
        expect(rotated.endpoint.signingSecretRotatedAt).toBe(NOW.toISOString())
        expect(state.endpoints[0]?.secret).toBe(rotated.signingSecret)
        expect(state.endpoints[0]?.tokenHash).toBe(oldHash)

        const rotatedToken = await runService(
            service.rotateInboundSecret(claims, created.endpoint.id, {
                rotateToken: true,
            }),
            repo,
            forward
        )
        expect(rotatedToken.publicToken).toMatch(/^whk_/)
        expect(rotatedToken.publicToken).not.toBe(created.publicToken)
        expect(rotatedToken.publicPath).toBe(
            `/app-webhooks/inbound/${rotatedToken.publicToken}`
        )
        expect(rotatedToken.endpoint.publicPath).toBe(rotatedToken.publicPath)
        expect(state.endpoints[0]?.tokenHash).not.toBe(oldHash)
        expect(
            state.audits.filter(
                (audit) => audit.action === 'webhooks.inbound.rotateSecret'
            )
        ).toHaveLength(2)
        expect(JSON.stringify(state.audits)).not.toContain(
            rotated.signingSecret
        )
    })

    it('enforces endpoint quota and create rate limit', async () => {
        const { repo } = makeFakeRepository()
        const forward = makeFakeForward()
        const quotaService = makeService({
            env: { RUNTIME_APP_WEBHOOK_MAX_ENDPOINTS: '1' },
        })
        await createEndpoint(quotaService, repo, forward)
        const err = await runServiceError(
            quotaService.createInbound(claims, { name: 'second' }),
            repo,
            forward
        )
        expect(err.statusCode).toBe(429)
        expect(err.reason).toBe('webhook_endpoint_quota_exceeded')

        const rateRepo = makeFakeRepository()
        const rateService = makeService({
            env: { RUNTIME_APP_WEBHOOK_CREATE_RATE_LIMIT_PER_MINUTE: '1' },
        })
        await createEndpoint(rateService, rateRepo.repo, forward)
        const rateErr = await runServiceError(
            rateService.createInbound(claims, { name: 'second' }),
            rateRepo.repo,
            forward
        )
        expect(rateErr.statusCode).toBe(429)
        expect(rateErr.reason).toBe('webhook_create_rate_limited')
    })

    it('deletes own endpoints, cascades deliveries and hides foreign ids', async () => {
        const service = makeService()
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await createEndpoint(service, repo, forward)
        const foreign = await runServiceError(
            service.deleteInbound(otherClaims, created.endpoint.id),
            repo,
            forward
        )
        expect(foreign.statusCode).toBe(404)
        expect(foreign.reason).toBe('webhook_endpoint_not_found')
        const rotatedForeign = await runServiceError(
            service.rotateInboundSecret(otherClaims, created.endpoint.id, {}),
            repo,
            forward
        )
        expect(rotatedForeign.statusCode).toBe(404)
        const deleted = await runService(
            service.deleteInbound(claims, created.endpoint.id),
            repo,
            forward
        )
        expect(deleted).toEqual({ deleted: true })
        expect(state.endpoints).toHaveLength(0)
        expect(
            state.audits.some(
                (audit) => audit.action === 'webhooks.inbound.delete'
            )
        ).toBe(true)
    })
})

describe('runtime-app webhooks service: public inbound receiver', () => {
    async function setup(
        input: Record<string, unknown> = { name: 'CI hooks' },
        options: {
            readonly env?: Readonly<Record<string, string | undefined>>
            readonly forward?: (
                input: WebhookForwardInput
            ) => Promise<WebhookForwardResult>
        } = {}
    ) {
        const service = makeService({ env: options.env ?? {} })
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward(options.forward)
        const created = await createEndpoint(service, repo, forward, input)
        return { service, repo, state, forward, created }
    }

    function handle(
        service: ReturnType<typeof makeService>,
        repo: RuntimeAppWebhooksRepositoryShape,
        forward: FakeForward,
        input: {
            readonly token: string
            readonly body: Buffer | string | undefined
            readonly headers: unknown
            readonly now?: Date
        }
    ): Promise<PublicInboundDeliveryResult> {
        return runService(
            service.handlePublicDelivery({
                token: input.token,
                rawBody: input.body,
                headers: input.headers,
                sourceIp: '203.0.113.9',
                now: input.now ?? NOW,
            }),
            repo,
            forward
        )
    }

    it('verifies HMAC, forwards raw body and persists forwarded ledger + audit', async () => {
        const { service, repo, state, forward, created } = await setup()
        const body = JSON.stringify({ event: 'deploy' })
        const headers = signedHeaders(created.signingSecret, body)
        const result = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers,
        })
        expect(result.httpStatus).toBe(202)
        expect(result.body).toMatchObject({
            accepted: true,
            status: 'forwarded',
        })
        expect(forward.forward).toHaveBeenCalledTimes(1)
        const call = forward.calls[0]!
        expect(call.endpoint.id).toBe(created.endpoint.id)
        expect(call.eventType).toBe('app.job.started')
        expect(call.body.equals(Buffer.from(body))).toBe(true)
        expect(call.headers['x-deployer-signature']).toBe(
            headers['x-deployer-signature']
        )
        expect(call.headers['x-deployer-event-type']).toBe('app.job.started')
        const delivery = state.inbound[0]!
        expect(delivery.status).toBe('forwarded')
        expect(delivery.httpStatus).toBe(202)
        expect(delivery.forwardStatusCode).toBe(200)
        expect(delivery.signatureVerified).toBe(true)
        expect(delivery.attempts).toBe(1)
        expect(delivery.durationMs).toBe(7)
        expect(delivery.bodySha256).toMatch(/^[0-9a-f]{64}$/)
        expect(delivery.completedAt?.getTime()).toBe(NOW.getTime())
        expect(delivery.metadata).toMatchObject({
            sourceIp: '203.0.113.9',
        })
        expect(JSON.stringify(delivery.metadata)).not.toContain(
            'x-deployer-signature'
        )
        expect(
            state.audits.some(
                (audit) =>
                    audit.action === 'webhooks.inbound.deliver' &&
                    audit.outcome === 'allowed'
            )
        ).toBe(true)
    })

    it('returns generic 404 for unknown and disabled endpoints', async () => {
        const service = makeService()
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const unknown = await handle(service, repo, forward, {
            token: 'whk_unknown',
            body: '{}',
            headers: {},
        })
        expect(unknown.httpStatus).toBe(404)
        expect(unknown.body).toMatchObject({
            accepted: false,
            status: 'rejected',
            error: {
                code: 'NOT_FOUND',
                reason: 'webhook_not_found',
                message: 'Webhook endpoint not found',
            },
        })
        expect(state.inbound).toHaveLength(0)

        const created = await createEndpoint(service, repo, forward, {
            name: 'disabled',
            enabled: false,
        })
        const disabled = await handle(service, repo, forward, {
            token: created.publicToken,
            body: '{}',
            headers: {},
        })
        expect(disabled.httpStatus).toBe(404)
        expect(disabled.body).toEqual(unknown.body)
        expect(state.inbound).toHaveLength(0)
        expect(forward.forward).not.toHaveBeenCalled()
    })

    it('rejects missing raw body with 400 and oversize body with 413 persisted rejected', async () => {
        const { service, repo, state, forward, created } = await setup({
            name: 'small',
            maxBodyBytes: 256,
        })
        const missing = await handle(service, repo, forward, {
            token: created.publicToken,
            body: undefined,
            headers: {},
        })
        expect(missing.httpStatus).toBe(400)
        expect(missing.body).toMatchObject({
            status: 'rejected',
            error: { reason: 'raw_body_unavailable' },
        })

        const body = 'x'.repeat(300)
        const headers = signedHeaders(created.signingSecret, body)
        const oversize = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers,
        })
        expect(oversize.httpStatus).toBe(413)
        expect(oversize.body).toMatchObject({
            status: 'rejected',
            error: { reason: 'payload_too_large' },
        })
        const row = state.inbound[0]!
        expect(row.status).toBe('rejected')
        expect(row.httpStatus).toBe(413)
        expect(row.lastError).toBe('payload_too_large')
        expect(row.bodySizeBytes).toBe(300)
        expect(forward.forward).not.toHaveBeenCalled()
    })

    it('rejects invalid/stale signatures with 401 persisted without leaking the reason', async () => {
        const { service, repo, state, forward, created } = await setup()
        const body = '{"a":1}'
        const staleHeaders = signedHeaders(created.signingSecret, body, {
            timestampSeconds: Math.floor(NOW.getTime() / 1000) - 301,
        })
        const stale = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: staleHeaders,
        })
        expect(stale.httpStatus).toBe(401)
        expect(stale.body).toMatchObject({
            accepted: false,
            status: 'rejected',
            error: {
                code: 'UNAUTHENTICATED',
                reason: 'invalid_signature',
                message: 'Webhook signature verification failed',
            },
        })
        expect(JSON.stringify(stale.body)).not.toContain('stale')
        expect(state.inbound[0]?.status).toBe('rejected')
        expect(state.inbound[0]?.signatureVerified).toBe(false)
        expect(state.inbound[0]?.lastError).toBe('signature_stale')

        const bad = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders('whsec_wrong', body),
        })
        expect(bad.httpStatus).toBe(401)
        expect(forward.forward).not.toHaveBeenCalled()
    })

    it('persists rate-limited deliveries and returns 429 Retry-After', async () => {
        const { service, repo, state, forward, created } = await setup({
            name: 'limited',
            rateLimitPerMinute: 1,
        })
        const body = '{"event":"one"}'
        const first = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders(created.signingSecret, body),
        })
        expect(first.httpStatus).toBe(202)
        const second = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders(created.signingSecret, body),
            now: new Date(NOW.getTime() + 1000),
        })
        expect(second.httpStatus).toBe(429)
        expect(second.headers).toEqual({ 'retry-after': '60' })
        expect(second.body).toMatchObject({
            accepted: false,
            status: 'rate_limited',
            error: { reason: 'rate_limit_exceeded' },
        })
        const limited = state.inbound.find(
            (row) => row.status === 'rate_limited'
        )
        expect(limited?.httpStatus).toBe(429)
        expect(limited?.lastError).toBe('rate_limit_exceeded')
        expect(forward.forward).toHaveBeenCalledTimes(1)
    })

    it('dedupes Idempotency-Key replays without forwarding again', async () => {
        const { service, repo, state, forward, created } = await setup()
        const body = '{"event":"once"}'
        const headers = signedHeaders(created.signingSecret, body, {
            idempotencyKey: 'idem-1',
        })
        const first = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers,
        })
        expect(first.httpStatus).toBe(202)
        const replay = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers,
            now: new Date(NOW.getTime() + 5000),
        })
        expect(replay.httpStatus).toBe(202)
        expect(replay.body).toMatchObject({
            accepted: true,
            status: 'forwarded',
            deliveryId: state.inbound[0]?.id,
            replayed: true,
        })
        expect(forward.forward).toHaveBeenCalledTimes(1)
        expect(state.inbound).toHaveLength(1)
        expect(state.inbound[0]?.idempotencyKey).toBe('idem-1')
    })

    it('ignores events outside the endpoint filters with accepted false', async () => {
        const { service, repo, state, forward, created } = await setup({
            name: 'filtered',
            eventFilters: ['app.job.*'],
        })
        const body = '{"event":"child"}'
        const result = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders(created.signingSecret, body, {
                event: 'app.child.started',
            }),
        })
        expect(result.httpStatus).toBe(202)
        expect(result.body).toMatchObject({
            accepted: false,
            status: 'ignored',
        })
        expect(state.inbound[0]?.status).toBe('ignored')
        expect(state.inbound[0]?.signatureVerified).toBe(true)
        expect(forward.forward).not.toHaveBeenCalled()
        expect(
            state.audits.some((audit) => audit.reason === 'event_filtered')
        ).toBe(true)
    })

    it('persists non-2xx forward failures as failed and returns 502', async () => {
        const { service, repo, state, forward, created } = await setup(
            { name: 'failing' },
            {
                forward: async () => ({
                    ok: true,
                    statusCode: 500,
                    durationMs: 11,
                }),
            }
        )
        const body = '{"x":1}'
        const result = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders(created.signingSecret, body),
        })
        expect(result.httpStatus).toBe(502)
        expect(result.body).toMatchObject({
            accepted: false,
            status: 'failed',
            error: { reason: 'webhook_forward_failed' },
        })
        const row = state.inbound[0]!
        expect(row.status).toBe('failed')
        expect(row.httpStatus).toBe(502)
        expect(row.forwardStatusCode).toBe(500)
        expect(row.lastError).toBe('workload app responded with status 500')
        expect(JSON.stringify(row)).not.toContain('{"x":1}')
    })

    it('persists typed forward refusals and thrown port failures as refused 503', async () => {
        const { service, repo, state, forward, created } = await setup(
            { name: 'refused' },
            {
                forward: async () => ({
                    ok: false,
                    refusal: {
                        code: 'webhook_forward_unavailable',
                        dependency: 'app-workload-forward',
                        manualPath:
                            'Ensure the workload container is running on this node and configure forwarding.',
                        message:
                            'Workload container missing for https://user:pass@example.com',
                    },
                    durationMs: 4,
                }),
            }
        )
        const body = '{"x":2}'
        const result = await handle(service, repo, forward, {
            token: created.publicToken,
            body,
            headers: signedHeaders(created.signingSecret, body),
        })
        expect(result.httpStatus).toBe(503)
        expect(result.body).toMatchObject({
            accepted: false,
            status: 'refused',
            error: {
                code: 'UNAVAILABLE',
                reason: 'webhook_forward_unavailable',
                dependency: 'app-workload-forward',
            },
        })
        const row = state.inbound[0]!
        expect(row.status).toBe('refused')
        expect(row.refusalCode).toBe('webhook_forward_unavailable')
        expect(row.dependency).toBe('app-workload-forward')
        expect(row.manualPath).toContain('Ensure the workload container')
        expect(row.lastError).toContain('[REDACTED]')
        expect(JSON.stringify(row)).not.toContain('user:pass')
        const audit = state.audits.find(
            (entry) => entry.action === 'webhooks.inbound.deliver'
        )
        expect(audit?.outcome).toBe('failed')
        expect(audit?.metadata).toMatchObject({
            refusalCode: 'webhook_forward_unavailable',
            dependency: 'app-workload-forward',
        })
        expect(JSON.stringify(audit)).not.toContain('user:pass')

        const throwing = await setup(
            { name: 'throws' },
            {
                forward: async () => {
                    throw new Error('connect ECONNREFUSED whsec_secret')
                },
            }
        )
        const body2 = '{"x":3}'
        const thrown = await handle(
            throwing.service,
            throwing.repo,
            throwing.forward,
            {
                token: throwing.created.publicToken,
                body: body2,
                headers: signedHeaders(throwing.created.signingSecret, body2),
            }
        )
        expect(thrown.httpStatus).toBe(503)
        expect(throwing.state.inbound[0]?.status).toBe('refused')
        expect(throwing.state.inbound[0]?.refusalCode).toBe(
            'webhook_forward_unavailable'
        )
        expect(throwing.state.inbound[0]?.lastError).not.toContain(
            'whsec_secret'
        )
    })

    it('lists inbound deliveries with status filter and cursor pagination', async () => {
        const { service, repo, forward, created } = await setup()
        for (let i = 0; i < 3; i += 1) {
            const body = JSON.stringify({ i })
            await handle(service, repo, forward, {
                token: created.publicToken,
                body,
                headers: signedHeaders(created.signingSecret, body),
                now: new Date(NOW.getTime() + i * 1000),
            })
        }
        const page1 = await runService(
            service.listInboundDeliveries(claims, { limit: 2 }),
            repo,
            forward
        )
        expect(page1.deliveries).toHaveLength(2)
        expect(page1.nextCursor).not.toBeNull()
        expect(page1.deliveries[0]?.status).toBe('forwarded')
        expect(page1.deliveries[0]?.refusal).toBeNull()
        const page2 = await runService(
            service.listInboundDeliveries(claims, {
                limit: 2,
                cursor: page1.nextCursor,
            }),
            repo,
            forward
        )
        expect(page2.deliveries).toHaveLength(1)
        expect(page2.nextCursor).toBeNull()

        const filtered = await runService(
            service.listInboundDeliveries(claims, {
                status: 'failed',
            }),
            repo,
            forward
        )
        expect(filtered.deliveries).toHaveLength(0)

        const invalid = await runServiceError(
            service.listInboundDeliveries(claims, { cursor: 'whc_bad' }),
            repo,
            forward
        )
        expect(invalid.statusCode).toBe(400)
        expect(invalid.reason).toBe('invalid_cursor')
    })
})

describe('runtime-app webhooks service: outbound subscriptions', () => {
    const publicResolve = async () => [{ address: '93.184.216.34', family: 4 }]

    it('creates subscription with SSRF validation, secret once, audit and redacted list', async () => {
        const service = makeService({ resolveHost: publicResolve })
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await runService(
            service.createOutbound(claims, {
                name: 'Sink',
                url: 'https://hooks.example.com/incoming',
            }),
            repo,
            forward
        )
        expect(created.subscription.name).toBe('Sink')
        expect(created.subscription.url).toBe(
            'https://hooks.example.com/incoming'
        )
        expect(created.subscription.eventFilters).toEqual(['*'])
        expect(created.subscription.timeoutMs).toBe(10000)
        expect(created.subscription.maxAttempts).toBe(5)
        expect(created.subscription.backoffBaseMs).toBe(1000)
        expect(created.subscription.backoffMaxMs).toBe(60000)
        expect(created.subscription.secretRotatedAt).toBeNull()
        expect(created.signingSecret).toMatch(/^whsec_/)
        expect(created.signatureHeader).toBe('x-deployer-signature')
        expect(
            (created.subscription as unknown as Record<string, unknown>).secret
        ).toBeUndefined()
        expect(state.subscriptions[0]?.secret).toBe(created.signingSecret)

        const listed = await runService(
            service.listOutbound(claims),
            repo,
            forward
        )
        expect(listed.subscriptions).toHaveLength(1)
        expect(listed.serviceId).toBe(claims.serviceId)
        expect(JSON.stringify(listed)).not.toContain(created.signingSecret)
        expect(JSON.stringify(listed)).not.toContain('"secret"')

        const custom = await runService(
            service.createOutbound(claims, {
                name: 'Sink 2',
                url: 'https://hooks.example.com/other',
                secret: 'custom-secret-value-that-is-long-enough-123',
            }),
            repo,
            forward
        )
        expect(custom.signingSecret).toBe(
            'custom-secret-value-that-is-long-enough-123'
        )
        expect(
            state.audits.filter(
                (audit) => audit.action === 'webhooks.outbound.create'
            )
        ).toHaveLength(2)
        expect(JSON.stringify(state.audits)).not.toContain(
            created.signingSecret
        )
    })

    it('rejects SSRF-blocked and invalid URLs and enforces quota/rate', async () => {
        const blocked = makeService({
            resolveHost: async () => [{ address: '10.0.0.2', family: 4 }],
        })
        const { repo } = makeFakeRepository()
        const forward = makeFakeForward()
        const ssrfErr = await runServiceError(
            blocked.createOutbound(claims, {
                name: 'internal',
                url: 'https://internal.example.com/hook',
            }),
            repo,
            forward
        )
        expect(ssrfErr.statusCode).toBe(412)
        expect(ssrfErr.reason).toBe('ssrf_blocked')
        expect(ssrfErr.details).toMatchObject({
            dependency: 'ssrf-guard',
        })

        const service = makeService({ resolveHost: publicResolve })
        const badUrl = await runServiceError(
            service.createOutbound(claims, {
                name: 'bad',
                url: 'https://user:pass@example.com/hook',
            }),
            repo,
            forward
        )
        expect(badUrl.statusCode).toBe(400)
        expect(badUrl.reason).toBe('url_credentials')

        const quotaService = makeService({
            resolveHost: publicResolve,
            env: { RUNTIME_APP_WEBHOOK_MAX_SUBSCRIPTIONS: '1' },
        })
        const quotaRepo = makeFakeRepository()
        await runService(
            quotaService.createOutbound(claims, {
                name: 'one',
                url: 'https://hooks.example.com/one',
            }),
            quotaRepo.repo,
            forward
        )
        const quotaErr = await runServiceError(
            quotaService.createOutbound(claims, {
                name: 'two',
                url: 'https://hooks.example.com/two',
            }),
            quotaRepo.repo,
            forward
        )
        expect(quotaErr.statusCode).toBe(429)
        expect(quotaErr.reason).toBe('webhook_subscription_quota_exceeded')

        const rateService = makeService({
            resolveHost: publicResolve,
            env: { RUNTIME_APP_WEBHOOK_CREATE_RATE_LIMIT_PER_MINUTE: '1' },
        })
        const rateRepo = makeFakeRepository()
        await runService(
            rateService.createOutbound(claims, {
                name: 'one',
                url: 'https://hooks.example.com/one',
            }),
            rateRepo.repo,
            forward
        )
        const rateErr = await runServiceError(
            rateService.createOutbound(claims, {
                name: 'two',
                url: 'https://hooks.example.com/two',
            }),
            rateRepo.repo,
            forward
        )
        expect(rateErr.statusCode).toBe(429)
        expect(rateErr.reason).toBe('webhook_create_rate_limited')
    })

    it('deletes own subscriptions, hides foreign ids and lists outbound deliveries', async () => {
        const service = makeService({ resolveHost: publicResolve })
        const { repo, state } = makeFakeRepository()
        const forward = makeFakeForward()
        const created = await runService(
            service.createOutbound(claims, {
                name: 'Sink',
                url: 'https://hooks.example.com/hook',
            }),
            repo,
            forward
        )
        const foreignDelete = await runServiceError(
            service.deleteOutbound(otherClaims, created.subscription.id),
            repo,
            forward
        )
        expect(foreignDelete.statusCode).toBe(404)
        expect(foreignDelete.reason).toBe('webhook_subscription_not_found')

        state.deliveries.push({
            id: '77777777-7777-4777-8777-777777777777',
            subscriptionId: created.subscription.id,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: claims.environment,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            workloadId: claims.sub,
            eventId: 'evt_1',
            eventType: 'app.job.started',
            payload: { ok: true },
            status: 'retrying',
            attempts: 1,
            maxAttempts: 5,
            nextAttemptAt: new Date(NOW.getTime() + 1000),
            leaseOwner: null,
            leaseExpiresAt: null,
            lastStatusCode: 500,
            lastError: 'webhook endpoint responded with status 500',
            refusalCode: null,
            dependency: null,
            manualPath: null,
            deliveredAt: null,
            completedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
        })
        const listedDeliveries = await runService(
            service.listOutboundDeliveries(claims, {
                limit: 10,
                subscriptionId: created.subscription.id,
                status: 'retrying',
            }),
            repo,
            forward
        )
        expect(listedDeliveries.deliveries).toHaveLength(1)
        expect(listedDeliveries.deliveries[0]).toMatchObject({
            id: '77777777-7777-4777-8777-777777777777',
            subscriptionId: created.subscription.id,
            status: 'retrying',
            attempts: 1,
            maxAttempts: 5,
            lastStatusCode: 500,
            refusal: null,
            nextAttemptAt: new Date(NOW.getTime() + 1000).toISOString(),
        })
        expect(listedDeliveries.nextCursor).toBeNull()

        const deleted = await runService(
            service.deleteOutbound(claims, created.subscription.id),
            repo,
            forward
        )
        expect(deleted).toEqual({ deleted: true })
        expect(state.subscriptions).toHaveLength(0)
        expect(state.deliveries).toHaveLength(0)
        expect(
            state.audits.some(
                (audit) => audit.action === 'webhooks.outbound.delete'
            )
        ).toBe(true)
    })
})

// Shared helper sanity: cursor produced by rules decodes for repo filtering.
void encodeWebhookDeliveryCursor
void encodeWebhookDeliveryCursor({ createdAt: NOW, id: 'x' })
