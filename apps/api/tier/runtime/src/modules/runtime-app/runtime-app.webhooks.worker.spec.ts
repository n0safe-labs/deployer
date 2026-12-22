import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    liveRuntimeAppWebhookForwardPort,
    type WebhookForwardInput,
} from './runtime-app.webhooks.forward'
import {
    RuntimeAppWebhooksRepository,
    type RuntimeAppWebhookAuditEvent,
    type RuntimeAppWebhookDeliveryRecord,
    type RuntimeAppWebhookSubscriptionRecord,
    type RuntimeAppWebhooksRepositoryShape,
} from './runtime-app.webhooks.repository'
import {
    RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
    RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
    canonicalWebhookJson,
    parseWebhookSignatureHeader,
    signWebhookPayload,
    verifyWebhookSignature,
} from './runtime-app.webhooks.rules'
import {
    RuntimeAppWebhookOutboundWorker,
    WebhookOutboundTransport,
    liveWebhookOutboundTransport,
    resolveRuntimeAppWebhookWorkerConfig,
    type WebhookOutboundTransportInput,
    type WebhookOutboundTransportResult,
    type WebhookOutboundTransportShape,
} from './runtime-app.webhooks.worker'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const T0 = new Date('2026-01-04T23:59:50.000Z')
const SECRET = 'whsec_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO1234567'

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

type StoredEvent = {
    readonly sequence: number
    readonly eventId: string
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly type: string
    readonly payload: Record<string, unknown>
    readonly publishedAt: Date
}

type WorkerState = {
    subscriptions: RuntimeAppWebhookSubscriptionRecord[]
    events: StoredEvent[]
    deliveries: RuntimeAppWebhookDeliveryRecord[]
    audits: RuntimeAppWebhookAuditEvent[]
}

function subscription(
    overrides: Partial<RuntimeAppWebhookSubscriptionRecord> = {}
): RuntimeAppWebhookSubscriptionRecord {
    return {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        name: 'sink',
        url: 'https://hooks.example.com/incoming',
        secret: SECRET,
        secretRotatedAt: null,
        eventFilters: ['*'],
        enabled: true,
        timeoutMs: 5000,
        maxAttempts: 3,
        backoffBaseMs: 1000,
        backoffMaxMs: 5000,
        lastEventSequence: 0,
        createdBy: 'node-agent',
        createdAt: T0,
        updatedAt: T0,
        ...overrides,
    }
}

function event(
    sequence: number,
    overrides: Partial<StoredEvent> = {}
): StoredEvent {
    return {
        sequence,
        eventId: `evt_${String(sequence)}`,
        organizationId: claims.organizationId,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        type: 'app.job.started',
        payload: { ok: true, password: 'hunter2' },
        publishedAt: new Date(T0.getTime() + sequence * 100),
        ...overrides,
    }
}

function deliveryRecord(
    overrides: Partial<RuntimeAppWebhookDeliveryRecord> = {}
): RuntimeAppWebhookDeliveryRecord {
    return {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        subscriptionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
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
        status: 'pending',
        attempts: 0,
        maxAttempts: 3,
        nextAttemptAt: NOW,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastStatusCode: null,
        lastError: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        deliveredAt: null,
        completedAt: null,
        createdAt: T0,
        updatedAt: T0,
        ...overrides,
    }
}

function makeWorkerRepo(initial: Partial<WorkerState> = {}): {
    repo: RuntimeAppWebhooksRepositoryShape
    state: WorkerState
} {
    const state: WorkerState = {
        subscriptions: initial.subscriptions ?? [],
        events: initial.events ?? [],
        deliveries: initial.deliveries ?? [],
        audits: initial.audits ?? [],
    }
    const stripSecret = (row: RuntimeAppWebhookSubscriptionRecord) => {
        const { secret: _secret, ...rest } = row
        return rest
    }
    const repo = {
        async listActiveSubscriptions(limit = 100) {
            await Promise.resolve()
            return state.subscriptions
                .filter((row) => row.enabled)
                .slice(0, limit)
                .map(stripSecret)
        },
        async listEventsAfterCursor(
            scope: {
                readonly organizationId: string
                readonly serviceId: string
                readonly deploymentId: string
                readonly sub: string
            },
            afterSequence: number,
            limit: number
        ) {
            await Promise.resolve()
            return state.events
                .filter(
                    (row) =>
                        row.organizationId === scope.organizationId &&
                        row.serviceId === scope.serviceId &&
                        row.deploymentId === scope.deploymentId &&
                        row.workloadId === scope.sub &&
                        row.sequence > afterSequence
                )
                .sort((a, b) => a.sequence - b.sequence)
                .slice(0, limit)
                .map((row) => ({
                    sequence: row.sequence,
                    eventId: row.eventId,
                    type: row.type,
                    payload: row.payload,
                    publishedAt: row.publishedAt,
                }))
        },
        async updateSubscriptionCursor(id: string, seq: number) {
            await Promise.resolve()
            const row = state.subscriptions.find((s) => s.id === id)
            if (row !== undefined && seq > row.lastEventSequence) {
                const index = state.subscriptions.indexOf(row)
                state.subscriptions[index] = {
                    ...row,
                    lastEventSequence: seq,
                    updatedAt: NOW,
                }
            }
        },
        async enqueueDeliveries(
            rows: readonly RuntimeAppWebhookDeliveryRecord[]
        ) {
            await Promise.resolve()
            const inserted: RuntimeAppWebhookDeliveryRecord[] = []
            for (const row of rows) {
                if (
                    state.deliveries.some(
                        (existing) =>
                            existing.subscriptionId === row.subscriptionId &&
                            existing.eventId === row.eventId
                    )
                ) {
                    continue
                }
                state.deliveries.push(row)
                inserted.push(row)
            }
            return inserted
        },
        async claimDueDeliveries(input: {
            readonly now: Date
            readonly leaseMs: number
            readonly limit: number
            readonly workerId: string
        }) {
            await Promise.resolve()
            const due = state.deliveries
                .filter(
                    (row) =>
                        (row.status === 'pending' ||
                            row.status === 'retrying') &&
                        row.nextAttemptAt.getTime() <= input.now.getTime() &&
                        (row.leaseOwner === null ||
                            row.leaseExpiresAt === null ||
                            row.leaseExpiresAt.getTime() <=
                                input.now.getTime()) &&
                        row.attempts < row.maxAttempts
                )
                .sort(
                    (a, b) =>
                        a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() ||
                        a.createdAt.getTime() - b.createdAt.getTime()
                )
                .slice(0, input.limit)
            return due.map((row) => {
                const next: RuntimeAppWebhookDeliveryRecord = {
                    ...row,
                    status: 'delivering',
                    leaseOwner: input.workerId,
                    leaseExpiresAt: new Date(
                        input.now.getTime() + input.leaseMs
                    ),
                    attempts: row.attempts + 1,
                    updatedAt: input.now,
                }
                state.deliveries[state.deliveries.indexOf(row)] = next
                return next
            })
        },
        async recoverExpiredLeases(now: Date, limit = 100) {
            await Promise.resolve()
            const expired = state.deliveries
                .filter(
                    (row) =>
                        row.status === 'delivering' &&
                        row.leaseExpiresAt !== null &&
                        row.leaseExpiresAt.getTime() <= now.getTime()
                )
                .slice(0, limit)
            return expired.map((row) => {
                const dead = row.attempts >= row.maxAttempts
                const next: RuntimeAppWebhookDeliveryRecord = dead
                    ? {
                          ...row,
                          status: 'dead_letter',
                          leaseOwner: null,
                          leaseExpiresAt: null,
                          lastError: 'lease_expired',
                          completedAt: now,
                          updatedAt: now,
                      }
                    : {
                          ...row,
                          status: 'retrying',
                          leaseOwner: null,
                          leaseExpiresAt: null,
                          nextAttemptAt: now,
                          lastError: 'lease_expired',
                          updatedAt: now,
                      }
                state.deliveries[state.deliveries.indexOf(row)] = next
                return next
            })
        },
        async completeDelivery(
            id: string,
            leaseOwner: string,
            patch: Partial<RuntimeAppWebhookDeliveryRecord>
        ) {
            await Promise.resolve()
            const row = state.deliveries.find(
                (entry) =>
                    entry.id === id &&
                    entry.status === 'delivering' &&
                    entry.leaseOwner === leaseOwner
            )
            if (row === undefined) return null
            const defined = Object.fromEntries(
                Object.entries(patch).filter(([, value]) => {
                    const raw: unknown = value
                    return raw !== undefined
                })
            )
            const next: RuntimeAppWebhookDeliveryRecord = {
                ...row,
                ...(defined as Partial<RuntimeAppWebhookDeliveryRecord>),
                updatedAt: patch.updatedAt ?? new Date(),
            }
            state.deliveries[state.deliveries.indexOf(row)] = next
            return next
        },
        async findSubscriptionForDelivery(id: string) {
            await Promise.resolve()
            return state.subscriptions.find((row) => row.id === id) ?? null
        },
        async recordAudit(event: RuntimeAppWebhookAuditEvent) {
            await Promise.resolve()
            state.audits.push(event)
        },
        async listEndpoints() {
            await Promise.resolve()
            return []
        },
        async findEndpoint() {
            await Promise.resolve()
            return null
        },
        async findEndpointByTokenHash() {
            await Promise.resolve()
            return null
        },
        async insertEndpoint() {
            await Promise.resolve()
            throw new Error('not used')
        },
        async updateEndpoint() {
            await Promise.resolve()
            return null
        },
        async deleteEndpoint() {
            await Promise.resolve()
            return null
        },
        async countActiveEndpoints() {
            await Promise.resolve()
            return 0
        },
        async countCreatesSince() {
            await Promise.resolve()
            return 0
        },
        async insertInboundDelivery() {
            await Promise.resolve()
            throw new Error('not used')
        },
        async findInboundByIdempotency() {
            await Promise.resolve()
            return null
        },
        async updateInboundDelivery() {
            await Promise.resolve()
            return null
        },
        async listInboundDeliveries() {
            await Promise.resolve()
            return []
        },
        async countReceivedSince() {
            await Promise.resolve()
            return 0
        },
        async listSubscriptions() {
            await Promise.resolve()
            return []
        },
        async findSubscription() {
            await Promise.resolve()
            return null
        },
        async insertSubscription() {
            await Promise.resolve()
            throw new Error('not used')
        },
        async deleteSubscription() {
            await Promise.resolve()
            return null
        },
        async countSubscriptions() {
            await Promise.resolve()
            return 0
        },
        async countSubscriptionCreatesSince() {
            await Promise.resolve()
            return 0
        },
        async listOutboundDeliveries() {
            await Promise.resolve()
            return []
        },
        async findOutboundDelivery() {
            await Promise.resolve()
            return null
        },
    } as unknown as RuntimeAppWebhooksRepositoryShape
    return { repo, state }
}

type FakeTransport = {
    transport: WebhookOutboundTransportShape
    send: ReturnType<typeof vi.fn>
    inputs: WebhookOutboundTransportInput[]
}

function makeTransport(
    handler: (
        input: WebhookOutboundTransportInput
    ) => Promise<WebhookOutboundTransportResult> = async () => {
        await Promise.resolve()
        return {
            ok: true,
            statusCode: 200,
            durationMs: 12,
        }
    }
): FakeTransport {
    const inputs: WebhookOutboundTransportInput[] = []
    const send = vi.fn(async (input: WebhookOutboundTransportInput) => {
        inputs.push(input)
        return handler(input)
    })
    return {
        send,
        inputs,
        transport: { send },
    }
}

function makeWorker(config: Record<string, unknown> = {}) {
    return new RuntimeAppWebhookOutboundWorker.live({
        env: {},
        now: () => NOW,
        workerId: 'worker-1',
        config: {
            batchSize: 10,
            leaseMs: 30_000,
            timeoutMs: 5_000,
            intervalMs: 1000,
            enabled: true,
            ...config,
        },
    })
}

function runTick(
    repo: RuntimeAppWebhooksRepositoryShape,
    transport: WebhookOutboundTransportShape,
    now: Date = NOW
) {
    const worker = makeWorker()
    return Effect.runPromise(
        worker
            .tick({ now })
            .pipe(
                Effect.provideService(
                    RuntimeAppWebhooksRepository,
                    repo as never
                ),
                Effect.provideService(
                    WebhookOutboundTransport,
                    transport as never
                )
            )
    )
}

describe('runtime-app webhook worker: enqueue + delivery', () => {
    it('enqueues filtered events with redacted snapshot, advances cursor and signs canonical delivery', async () => {
        const { repo, state } = makeWorkerRepo({
            subscriptions: [subscription({ eventFilters: ['app.*'] })],
            events: [
                event(1, { type: 'app.job.started' }),
                event(2, { type: 'other.child.started' }),
            ],
        })
        const transport = makeTransport(async () => {
            await Promise.resolve()
            return {
                ok: true,
                statusCode: 204,
                durationMs: 9,
            }
        })
        const result = await runTick(repo, transport.transport)
        expect(result).toMatchObject({
            subscriptionsScanned: 1,
            eventsScanned: 2,
            enqueued: 1,
            subscriptionsUpdated: 1,
            claimed: 1,
            delivered: 1,
            retried: 0,
            deadLettered: 0,
            refused: 0,
        })
        expect(state.subscriptions[0]?.lastEventSequence).toBe(2)
        expect(state.deliveries).toHaveLength(1)
        const stored = state.deliveries[0]!
        expect(stored.status).toBe('delivered')
        expect(stored.attempts).toBe(1)
        expect(stored.maxAttempts).toBe(3)
        expect(stored.lastStatusCode).toBe(204)
        expect(stored.deliveredAt?.getTime()).toBe(NOW.getTime())
        expect(stored.completedAt?.getTime()).toBe(NOW.getTime())
        expect(stored.leaseOwner).toBeNull()
        expect(stored.leaseExpiresAt).toBeNull()
        expect(stored.eventId).toBe('evt_1')
        expect(stored.eventType).toBe('app.job.started')
        expect(stored.payload).toEqual({ ok: true })
        expect(JSON.stringify(stored.payload)).not.toContain('hunter2')

        expect(transport.send).toHaveBeenCalledTimes(1)
        const sent = transport.inputs[0]!
        expect(sent.url).toBe('https://hooks.example.com/incoming')
        expect(sent.body.toString('utf8')).toBe(
            canonicalWebhookJson({
                id: stored.id,
                eventId: stored.eventId,
                eventType: stored.eventType,
                occurredAt: stored.createdAt.toISOString(),
                subscriptionId: stored.subscriptionId,
                data: stored.payload,
            })
        )
        expect(sent.headers['content-type']).toBe('application/json')
        expect(sent.headers['x-deployer-event-id']).toBe('evt_1')
        expect(sent.headers['x-deployer-event-type']).toBe('app.job.started')
        expect(sent.headers['x-deployer-delivery-id']).toBe(stored.id)
        const signature = parseWebhookSignatureHeader(
            sent.headers['x-deployer-signature']
        )
        expect(signature).toMatchObject({
            ok: true,
            timestampSeconds: Math.floor(NOW.getTime() / 1000),
        })
        expect(sent.headers['x-deployer-signature']).toBe(
            signWebhookPayload(
                SECRET,
                Math.floor(NOW.getTime() / 1000),
                sent.body
            )
        )
        expect(
            verifyWebhookSignature({
                header: sent.headers['x-deployer-signature'],
                secret: SECRET,
                rawBody: sent.body,
                now: NOW,
            })
        ).toMatchObject({ ok: true })
        const audit = state.audits.find(
            (entry) =>
                entry.action === 'webhooks.outbound.deliver' &&
                entry.outcome === 'allowed'
        )
        expect(audit?.metadata).toMatchObject({
            deliveryId: stored.id,
            subscriptionId: stored.subscriptionId,
            eventId: 'evt_1',
            eventType: 'app.job.started',
            status: 'delivered',
            lastStatusCode: 204,
            durationMs: 9,
        })
        expect(JSON.stringify(audit)).not.toContain(SECRET)
        expect(JSON.stringify(audit)).not.toContain('hunter2')
    })

    it('dedupes (subscription, event) deliveries and keeps cursor bounded', async () => {
        const existing = deliveryRecord({
            status: 'delivered',
            attempts: 1,
            nextAttemptAt: NOW,
        })
        const { repo, state } = makeWorkerRepo({
            subscriptions: [subscription()],
            events: [event(1)],
            deliveries: [existing],
        })
        const transport = makeTransport()
        const result = await runTick(repo, transport.transport)
        expect(result.eventsScanned).toBe(1)
        expect(result.enqueued).toBe(0)
        expect(result.subscriptionsUpdated).toBe(1)
        expect(result.claimed).toBe(0)
        expect(state.deliveries).toHaveLength(1)
        expect(state.subscriptions[0]?.lastEventSequence).toBe(1)
        expect(transport.send).not.toHaveBeenCalled()
    })

    it('recovers expired leases before claiming and dead-letters exhausted leases', async () => {
        const { repo, state } = makeWorkerRepo({
            subscriptions: [subscription()],
            deliveries: [
                deliveryRecord({
                    id: 'expired-retry',
                    status: 'delivering',
                    attempts: 1,
                    maxAttempts: 3,
                    leaseOwner: 'dead-worker',
                    leaseExpiresAt: new Date(NOW.getTime() - 1000),
                }),
                deliveryRecord({
                    id: 'expired-dead',
                    eventId: 'evt_other',
                    status: 'delivering',
                    attempts: 2,
                    maxAttempts: 2,
                    leaseOwner: 'dead-worker',
                    leaseExpiresAt: new Date(NOW.getTime() - 1000),
                }),
            ],
        })
        const transport = makeTransport(async () => {
            await Promise.resolve()
            return {
                ok: true,
                statusCode: 200,
                durationMs: 3,
            }
        })
        const result = await runTick(repo, transport.transport)
        expect(result.recovered).toBe(2)
        expect(result.claimed).toBe(1)
        expect(result.delivered).toBe(1)
        const retried = state.deliveries.find(
            (row) => row.id === 'expired-retry'
        )!
        expect(retried.status).toBe('delivered')
        expect(retried.attempts).toBe(2)
        const dead = state.deliveries.find((row) => row.id === 'expired-dead')!
        expect(dead.status).toBe('dead_letter')
        expect(dead.completedAt?.getTime()).toBe(NOW.getTime())
        expect(
            state.audits.some(
                (audit) =>
                    audit.reason === 'lease_expired' &&
                    audit.metadata?.deliveryId === 'expired-dead'
            )
        ).toBe(true)
    })
})

describe('runtime-app webhook worker: retry/dead-letter/refusals', () => {
    it('backs off non-2xx responses then dead-letters after maxAttempts', async () => {
        const { repo, state } = makeWorkerRepo({
            subscriptions: [
                subscription({
                    maxAttempts: 2,
                    backoffBaseMs: 1000,
                    backoffMaxMs: 5000,
                }),
            ],
            events: [event(1)],
        })
        const transport = makeTransport(async () => {
            await Promise.resolve()
            return {
                ok: true,
                statusCode: 500,
                durationMs: 4,
            }
        })
        const first = await runTick(repo, transport.transport, NOW)
        expect(first).toMatchObject({
            claimed: 1,
            retried: 1,
            deadLettered: 0,
        })
        const retrying = state.deliveries[0]!
        expect(retrying.status).toBe('retrying')
        expect(retrying.attempts).toBe(1)
        expect(retrying.lastStatusCode).toBe(500)
        expect(retrying.lastError).toBe(
            'webhook endpoint responded with status 500'
        )
        expect(retrying.nextAttemptAt.getTime()).toBe(NOW.getTime() + 1000)
        expect(retrying.leaseOwner).toBeNull()
        const retryAudit = state.audits.find(
            (audit) => audit.reason === 'retry_scheduled'
        )
        expect(retryAudit?.outcome).toBe('failed')
        expect(JSON.stringify(retryAudit)).not.toContain(SECRET)
        expect(JSON.stringify(retryAudit)).not.toContain('hunter2')

        const tooEarly = await runTick(
            repo,
            transport.transport,
            new Date(NOW.getTime() + 999)
        )
        expect(tooEarly.claimed).toBe(0)
        expect(state.deliveries[0]?.status).toBe('retrying')

        const secondTime = new Date(NOW.getTime() + 1000)
        const second = await runTick(repo, transport.transport, secondTime)
        expect(second).toMatchObject({
            claimed: 1,
            deadLettered: 1,
            retried: 0,
        })
        const dead = state.deliveries[0]!
        expect(dead.status).toBe('dead_letter')
        expect(dead.attempts).toBe(2)
        expect(dead.lastStatusCode).toBe(500)
        expect(dead.completedAt?.getTime()).toBe(secondTime.getTime())
        expect(dead.leaseOwner).toBeNull()
        expect(
            state.audits.some(
                (audit) =>
                    audit.reason === 'dead_letter' && audit.outcome === 'failed'
            )
        ).toBe(true)
        expect(state.audits).toHaveLength(2)
        expect(JSON.stringify(state.audits)).not.toContain(SECRET)
    })

    it('persists SSRF-blocked transport refusals with dependency + manual path', async () => {
        const { repo, state } = makeWorkerRepo({
            subscriptions: [subscription()],
            events: [event(1)],
        })
        const transport = makeTransport(async () => {
            await Promise.resolve()
            return {
                ok: false,
                refusal: {
                    code: 'ssrf_blocked',
                    dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
                    manualPath:
                        'Use a public http(s) webhook URL that resolves only to public addresses.',
                    message: 'blocked private target',
                },
                durationMs: 1,
            }
        })
        const result = await runTick(repo, transport.transport)
        expect(result).toMatchObject({ refused: 1, delivered: 0 })
        const row = state.deliveries[0]!
        expect(row.status).toBe('refused')
        expect(row.refusalCode).toBe('ssrf_blocked')
        expect(row.dependency).toBe(RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY)
        expect(row.manualPath).toContain('public addresses')
        expect(row.lastError).toBe('blocked private target')
        expect(row.completedAt?.getTime()).toBe(NOW.getTime())
        const audit = state.audits.find(
            (entry) => entry.action === 'webhooks.outbound.deliver'
        )
        expect(audit?.reason).toBe('ssrf_blocked')
        expect(audit?.metadata).toMatchObject({
            refusalCode: 'ssrf_blocked',
            dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
        })
        // Refused is terminal: the next tick claims nothing.
        const next = await runTick(repo, transport.transport)
        expect(next.claimed).toBe(0)
        expect(next.refused).toBe(0)
    })

    it('sanitizes transport refusals and thrown transport errors without secrets or credentials', async () => {
        const { repo, state } = makeWorkerRepo({
            subscriptions: [subscription()],
            events: [event(1)],
        })
        const refusing = makeTransport(async () => {
            await Promise.resolve()
            return {
                ok: false,
                refusal: {
                    code: RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                    dependency: RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
                    manualPath: 'Ensure outbound egress is available.',
                    message:
                        'failed https://user:pass@example.com/hook?token=abc123 using ' +
                        SECRET,
                },
                durationMs: 2,
            }
        })
        await runTick(repo, refusing.transport)
        const refused = state.deliveries[0]!
        expect(refused.status).toBe('refused')
        expect(refused.refusalCode).toBe(
            RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE
        )
        expect(refused.dependency).toBe(RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY)
        expect(refused.lastError).toContain('[REDACTED]')
        expect(refused.lastError).not.toContain('user:pass')
        expect(refused.lastError).not.toContain('token=abc123')
        expect(refused.lastError).not.toContain(SECRET)
        expect(JSON.stringify(state.audits)).not.toContain(SECRET)
        expect(JSON.stringify(state.audits)).not.toContain('user:pass')

        const throwingRepo = makeWorkerRepo({
            subscriptions: [subscription()],
            events: [event(1)],
        })
        const throwing = makeTransport(async () => {
            await Promise.resolve()
            throw new Error(`connect ECONNREFUSED ${SECRET}`)
        })
        const thrownResult = await runTick(
            throwingRepo.repo,
            throwing.transport
        )
        expect(thrownResult.refused).toBe(1)
        const thrownRow = throwingRepo.state.deliveries[0]!
        expect(thrownRow.status).toBe('refused')
        expect(thrownRow.refusalCode).toBe(
            RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE
        )
        expect(thrownRow.lastError).not.toContain(SECRET)
        expect(thrownRow.lastError).toContain('[REDACTED]')
    })
})

describe('runtime-app webhook worker: config + live transport/forward', () => {
    it('resolves delivery env config and disabled loop exits', async () => {
        const config = resolveRuntimeAppWebhookWorkerConfig({
            RUNTIME_APP_WEBHOOK_DELIVERY_ENABLED: 'false',
            RUNTIME_APP_WEBHOOK_DELIVERY_INTERVAL_MS: '1500',
            RUNTIME_APP_WEBHOOK_DELIVERY_BATCH_SIZE: '7',
            RUNTIME_APP_WEBHOOK_DELIVERY_LEASE_MS: '20000',
            RUNTIME_APP_WEBHOOK_DELIVERY_TIMEOUT_MS: '4000',
        })
        expect(config).toEqual({
            enabled: false,
            intervalMs: 1500,
            batchSize: 7,
            leaseMs: 20000,
            timeoutMs: 4000,
        })
        const disabled = new RuntimeAppWebhookOutboundWorker.live({
            env: {},
            config: { enabled: false },
        })
        await expect(
            Effect.runPromise(disabled.run() as Effect.Effect<void>)
        ).resolves.toBeUndefined()
    })

    it('live outbound transport applies SSRF guard, signs nothing extra and refuses network failures', async () => {
        const fetchImpl = vi.fn(async () => {
            await Promise.resolve()
            return new Response(null, { status: 202 })
        })
        const transport = liveWebhookOutboundTransport({
            fetchImpl: fetchImpl as unknown as typeof fetch,
            resolve: async () => {
                await Promise.resolve()
                return [{ address: '93.184.216.34', family: 4 }]
            },
            now: () => 1000,
        })
        const result = await transport.send({
            url: 'https://hooks.example.com/incoming',
            headers: { 'x-deployer-signature': 't=1,v1=abc' },
            body: Buffer.from('{}'),
            timeoutMs: 1000,
        })
        expect(result).toEqual({
            ok: true,
            statusCode: 202,
            durationMs: 0,
        })
        expect(fetchImpl).toHaveBeenCalledWith(
            'https://hooks.example.com/incoming',
            expect.objectContaining({
                method: 'POST',
                redirect: 'manual',
            })
        )

        const fetchNotCalled = vi.fn()
        const blocked = liveWebhookOutboundTransport({
            fetchImpl: fetchNotCalled as unknown as typeof fetch,
            resolve: async () => {
                await Promise.resolve()
                return [{ address: '10.0.0.2', family: 4 }]
            },
        })
        const blockedResult = await blocked.send({
            url: 'https://internal.example.com/hook',
            headers: {},
            body: Buffer.from('{}'),
            timeoutMs: 1000,
        })
        expect(blockedResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ssrf_blocked',
                dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
            },
        })
        expect(fetchNotCalled).not.toHaveBeenCalled()

        const failing = liveWebhookOutboundTransport({
            fetchImpl: (async () => {
                await Promise.resolve()
                throw new Error(`ECONNREFUSED ${SECRET}`)
            }) as unknown as typeof fetch,
            resolve: async () => {
                await Promise.resolve()
                return [{ address: '93.184.216.34', family: 4 }]
            },
        })
        const failed = await failing.send({
            url: 'https://hooks.example.com/incoming',
            headers: {},
            body: Buffer.from('{}'),
            timeoutMs: 1000,
        })
        expect(failed).toMatchObject({
            ok: false,
            refusal: {
                code: 'webhook_delivery_unavailable',
                dependency: 'outbound-network',
            },
        })
        expect(JSON.stringify(failed)).not.toContain(SECRET)
    })

    it('live forward port posts raw bytes with forwarded headers and typed refusals', async () => {
        const fetchImpl = vi.fn(async () => {
            await Promise.resolve()
            return new Response(null, { status: 200 })
        })
        let tick = 0
        const port = liveRuntimeAppWebhookForwardPort({
            resolveTarget: async () => {
                await Promise.resolve()
                return {
                    ok: true,
                    url: 'http://10.0.0.5:8080/',
                }
            },
            fetchImpl: fetchImpl as unknown as typeof fetch,
            now: () => {
                tick += 5
                return tick
            },
            env: {},
        })
        const input: WebhookForwardInput = {
            endpoint: {
                id: 'endpoint-1',
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
            },
            headers: {
                'content-type': 'application/json',
                'x-deployer-signature': 't=1800000000,v1=abc',
                'x-deployer-event': 'app.job.started',
                'x-deployer-event-type': 'app.job.started',
            },
            body: Buffer.from('{"raw":true}'),
            eventType: 'app.job.started',
            deliveryId: 'dlv_1',
            timeoutMs: 1000,
        }
        const result = await port.forward(input)
        expect(result).toEqual({ ok: true, statusCode: 200, durationMs: 5 })
        expect(fetchImpl).toHaveBeenCalledTimes(1)
        const [url, options] = fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit,
        ]
        expect(url).toBe('http://10.0.0.5:8080/')
        expect(options.method).toBe('POST')
        expect(options.redirect).toBe('manual')
        const headers = options.headers as Record<string, string>
        expect(headers['x-deployer-forwarded-by']).toBe('deployer-runtime-app')
        expect(headers['x-deployer-webhook-id']).toBe('dlv_1')
        expect(headers['x-deployer-delivery-id']).toBe('dlv_1')
        expect(headers['x-deployer-event-type']).toBe('app.job.started')
        expect(headers['x-deployer-signature']).toBe('t=1800000000,v1=abc')
        expect((options.body as Buffer).toString('utf8')).toBe('{"raw":true}')

        const unavailablePort = liveRuntimeAppWebhookForwardPort({
            resolveTarget: async () => {
                await Promise.resolve()
                return {
                    ok: false,
                    message:
                        'No running workload container matches this deployment',
                }
            },
            fetchImpl: fetchImpl as unknown as typeof fetch,
            env: {},
        })
        const unavailable = await unavailablePort.forward(input)
        expect(unavailable).toMatchObject({
            ok: false,
            refusal: {
                code: 'webhook_forward_unavailable',
                dependency: 'app-workload-forward',
            },
        })

        const noDockerPort = liveRuntimeAppWebhookForwardPort({
            fetchImpl: fetchImpl as unknown as typeof fetch,
            env: {},
        })
        const noDocker = await noDockerPort.forward(input)
        expect(noDocker).toMatchObject({
            ok: false,
            refusal: {
                code: 'webhook_forward_unavailable',
                dependency: 'app-workload-forward',
            },
        })
    })
})
