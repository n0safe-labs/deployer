import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    WORKLOAD_ASSERTION_HEADER,
    verifyWorkloadAssertion,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainConflictError,
    RuntimeDomainGatewayImpl,
    RuntimeDomainNotFoundError,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
} from './runtime-domain-gateway.service'

const SECRET = 'test-platform-secret-h04-domain-gateway'
const FIXED_NOW_MS = 1_800_000_000_000
const FIXED_NOW_SECONDS = Math.floor(FIXED_NOW_MS / 1000)
const GENERATED_AT = '2026-01-01T00:00:00.000Z'
const HOSTNAME_REQUEST_ID = '00000000-0000-4000-8000-000000000501'
const ENDPOINT_ID = '00000000-0000-4000-8000-000000000502'
const SUBSCRIPTION_ID = '00000000-0000-4000-8000-000000000503'
const PURGE_ID = '00000000-0000-4000-8000-000000000504'
const SIDECAR_ID = '00000000-0000-4000-8000-000000000505'
const PUBLICATION_ID = '00000000-0000-4000-8000-000000000506'
const LEASE_ID = '00000000-0000-4000-8000-000000000507'
const IDEMPOTENCY_KEY = 'h04-idem-key'

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['identity'],
    expiresAt: 4_102_444_800_000,
}

const call = (
    overrides: Partial<RuntimeDomainCall> = {}
): RuntimeDomainCall => ({
    workload,
    requestId: 'req-1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    idempotencyKey: IDEMPOTENCY_KEY,
    ...overrides,
})

const nodeState = {
    state: () => Effect.succeed({ config: { platformSecret: SECRET } }),
} as unknown as NodeState['Service']

const run = <A, E>(effect: Effect.Effect<A, E, NodeState>): Promise<A> =>
    Effect.runPromise(effect.pipe(Effect.provideService(NodeState, nodeState)))

const runFailure = <A, E>(effect: Effect.Effect<A, E, NodeState>): Promise<E> =>
    run(Effect.flip(effect))

type Captured = {
    readonly url: URL
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: unknown
}

function gatewayWith(
    captured: Captured[],
    responder: (request: Captured) => Response | Promise<Response>
) {
    return new RuntimeDomainGatewayImpl({
        origins: { runtime: 'http://runtime.test' },
        now: () => FIXED_NOW_MS,
        fetchImpl: async (input, init) => {
            const headers: Record<string, string> = {}
            for (const [key, value] of Object.entries(init?.headers ?? {})) {
                if (typeof value === 'string')
                    headers[key.toLowerCase()] = value
            }
            const request: Captured = {
                url: new URL(input),
                method: (init?.method ?? 'GET').toUpperCase(),
                headers,
                body:
                    typeof init?.body === 'string'
                        ? JSON.parse(init.body)
                        : undefined,
            }
            captured.push(request)
            return responder(request)
        },
    })
}

const json = (value: unknown, status = 200): Response =>
    new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
    })

const URLS = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    urls: [],
    sources: [],
    generatedAt: GENERATED_AT,
}

const HOSTNAME_REQUEST = {
    id: HOSTNAME_REQUEST_ID,
    host: 'app.example.com',
    pathPrefix: '/',
    scheme: 'https',
    status: 'pending_verification',
    verification: {
        method: 'txt_record',
        recordName: '_deployer-verify.app.example.com',
        recordValue: 'verify-token',
        verifiedAt: null,
        lastCheckedAt: null,
    },
    routing: { status: 'unrouted', provider: null, ref: null, refusal: null },
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}

const HOSTNAME_ADD = {
    request: HOSTNAME_REQUEST,
    recordName: '_deployer-verify.app.example.com',
    recordValue: 'verify-token',
    instructions: 'Create the DNS TXT record and verify.',
    routingDependency: 'project-domain-manager',
    routingManualPath: 'Operator -> Project -> Domains',
}

const HOSTNAME_VERIFY = {
    request: { ...HOSTNAME_REQUEST, status: 'verified' },
    verification: {
        ok: true,
        reason: null,
        checkedAt: GENERATED_AT,
        recordName: '_deployer-verify.app.example.com',
        recordValue: 'verify-token',
    },
}

const PUBLICATION = {
    id: PUBLICATION_ID,
    leaseId: LEASE_ID,
    targetPort: 8080,
    publicPort: 18080,
    publicHost: 'app.example.com',
    protocol: 'tcp',
    publicUrl: 'https://app.example.com:18080',
    status: 'allocated',
    processId: null,
    sidecarId: null,
    ingress: { provider: null, routeId: null, routeName: null },
    refusal: null,
    expiresAt: GENERATED_AT,
    releasedAt: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}

const PORTS_LIST = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    publications: [PUBLICATION],
    quota: { maxActive: 10, active: 1 },
    generatedAt: GENERATED_AT,
}

const WEBHOOK_ENDPOINT = {
    id: ENDPOINT_ID,
    name: 'stripe',
    enabled: true,
    eventFilters: ['*'],
    maxBodyBytes: 65536,
    rateLimitPerMinute: 60,
    forwardTimeoutMs: 10000,
    publicPath: '/app-webhooks/inbound/tok',
    publicBaseUrlConfigured: false,
    signingSecretRotatedAt: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}

const ENDPOINTS_LIST = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    endpoints: [WEBHOOK_ENDPOINT],
    generatedAt: GENERATED_AT,
}

const INBOUND_CREATE = {
    endpoint: WEBHOOK_ENDPOINT,
    publicToken: 'tok',
    publicPath: '/app-webhooks/inbound/tok',
    signingSecret: 'whsec_secret',
    webhookSecretHeader: 'x-deployer-webhook-secret',
    signatureHeader: 'x-deployer-signature',
}

const INBOUND_ROTATE = {
    endpoint: WEBHOOK_ENDPOINT,
    signingSecret: 'whsec_new',
    publicToken: null,
    publicPath: null,
}

const INBOUND_DELIVERIES = {
    deliveries: [],
    nextCursor: null,
    generatedAt: GENERATED_AT,
}

const SUBSCRIPTION = {
    id: SUBSCRIPTION_ID,
    name: 'events',
    url: 'https://example.com/hook',
    enabled: true,
    eventFilters: ['*'],
    timeoutMs: 10000,
    maxAttempts: 5,
    backoffBaseMs: 1000,
    backoffMaxMs: 60000,
    secretRotatedAt: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}

const SUBSCRIPTIONS_LIST = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    subscriptions: [SUBSCRIPTION],
    generatedAt: GENERATED_AT,
}

const OUTBOUND_CREATE = {
    subscription: SUBSCRIPTION,
    signingSecret: 'whsec_outbound',
    signatureHeader: 'x-deployer-signature',
}

const PURGE = {
    id: PURGE_ID,
    kind: 'all',
    targets: {},
    hosts: ['app.example.com'],
    configIds: [],
    status: 'succeeded',
    hostResults: [],
    refusal: null,
    idempotencyKey: null,
    requestFingerprint: 'fingerprint-1',
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
    completedAt: GENERATED_AT,
}

const CDN_CREATE = {
    request: PURGE,
    dryRun: false,
    plan: {
        hosts: ['app.example.com'],
        configs: [],
        providerConfigured: true,
        refusal: null,
    },
}

const CDN_LIST = {
    purges: [PURGE],
    nextCursor: null,
    generatedAt: GENERATED_AT,
}

const SIDECAR = {
    id: SIDECAR_ID,
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    workloadId: 'api:production',
    nodeId: 'node-a',
    parentProcessId: null,
    name: 'logs',
    image: `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`,
    imageDigest: `sha256:${'a'.repeat(64)}`,
    command: ['true'],
    status: 'running',
    containerId: 'ctr-1',
    exitCode: null,
    restartCount: 0,
    pidsLimit: 128,
    memoryBytes: 268435456,
    nanoCpus: 500000000,
    diskBytes: 268435456,
    spec: { restartPolicy: 'no', ttlSeconds: 3600 },
    ownershipLabels: {},
    expiresAt: null,
    stoppedAt: null,
    removedAt: null,
    lastError: null,
    health: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}

const SIDECARS_LIST = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    sidecars: [SIDECAR],
    quota: { maxSidecars: 4, active: 1 },
    generatedAt: GENERATED_AT,
}

const SIDECAR_LOGS = {
    sidecarId: SIDECAR_ID,
    lines: [],
    generatedAt: GENERATED_AT,
}

type ExpectedRequest = {
    readonly path: string
    readonly method: 'GET' | 'POST' | 'DELETE'
    readonly scopes: readonly string[]
    readonly body?: unknown
    readonly query?: Readonly<Record<string, string>>
    readonly response: unknown
    readonly invoke: (
        gateway: RuntimeDomainGatewayImpl
    ) => Effect.Effect<unknown, unknown, NodeState>
}

describe('RuntimeDomainGateway H04 methods', () => {
    it('routes all 27 H04 domain methods with paths, scopes, query, bodies and idempotency keys', async () => {
        const addBody = { host: 'app.example.com' }
        const allocateBody = { targetPort: 8080 }
        const exposeBody = { publicHost: 'app.example.com' }
        const inboundCreateBody = { name: 'stripe' }
        const rotateBody = { rotateToken: true }
        const outboundCreateBody = {
            name: 'events',
            url: 'https://example.com/hook',
        }
        const cdnBody = { kind: 'all' as const }
        const sidecarBody = {
            image: `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`,
            command: ['true'],
        }
        const cases: readonly ExpectedRequest[] = [
            {
                path: '/app/v1/runtime/network/urls',
                method: 'GET',
                scopes: ['network.read'],
                response: URLS,
                invoke: (gw) => gw.listNetworkUrls(call()),
            },
            {
                path: '/app/v1/runtime/network/hostnames',
                method: 'POST',
                scopes: ['network.manage'],
                body: addBody,
                response: HOSTNAME_ADD,
                invoke: (gw) => gw.addNetworkHostname(call(), addBody),
            },
            {
                path: `/app/v1/runtime/network/hostnames/${encodeURIComponent('id/with space')}/verify`,
                method: 'POST',
                scopes: ['network.manage'],
                response: HOSTNAME_VERIFY,
                invoke: (gw) =>
                    gw.verifyNetworkHostname(call(), 'id/with space'),
            },
            {
                path: `/app/v1/runtime/network/hostnames/${HOSTNAME_REQUEST_ID}`,
                method: 'DELETE',
                scopes: ['network.manage'],
                response: { removed: true },
                invoke: (gw) =>
                    gw.removeNetworkHostname(call(), HOSTNAME_REQUEST_ID),
            },
            {
                path: '/app/v1/runtime/network/ports',
                method: 'GET',
                scopes: ['network.read'],
                response: PORTS_LIST,
                invoke: (gw) => gw.listNetworkPorts(call()),
            },
            {
                path: '/app/v1/runtime/network/ports',
                method: 'POST',
                scopes: ['network.manage'],
                body: allocateBody,
                response: PUBLICATION,
                invoke: (gw) => gw.allocateNetworkPort(call(), allocateBody),
            },
            {
                path: `/app/v1/runtime/network/ports/${PUBLICATION_ID}/expose`,
                method: 'POST',
                scopes: ['network.manage'],
                body: exposeBody,
                response: PUBLICATION,
                invoke: (gw) =>
                    gw.exposeNetworkPort(call(), PUBLICATION_ID, exposeBody),
            },
            {
                path: `/app/v1/runtime/network/ports/${PUBLICATION_ID}/release`,
                method: 'POST',
                scopes: ['network.manage'],
                response: PUBLICATION,
                invoke: (gw) => gw.releaseNetworkPort(call(), PUBLICATION_ID),
            },
            {
                path: '/app/v1/runtime/webhooks/inbound',
                method: 'GET',
                scopes: ['webhooks.read'],
                response: ENDPOINTS_LIST,
                invoke: (gw) => gw.listInboundWebhooks(call()),
            },
            {
                path: '/app/v1/runtime/webhooks/inbound',
                method: 'POST',
                scopes: ['webhooks.manage'],
                body: inboundCreateBody,
                response: INBOUND_CREATE,
                invoke: (gw) =>
                    gw.createInboundWebhook(call(), inboundCreateBody),
            },
            {
                path: `/app/v1/runtime/webhooks/inbound/${ENDPOINT_ID}/rotate-secret`,
                method: 'POST',
                scopes: ['webhooks.manage'],
                body: rotateBody,
                response: INBOUND_ROTATE,
                invoke: (gw) =>
                    gw.rotateInboundWebhookSecret(
                        call(),
                        ENDPOINT_ID,
                        rotateBody
                    ),
            },
            {
                path: `/app/v1/runtime/webhooks/inbound/${ENDPOINT_ID}`,
                method: 'DELETE',
                scopes: ['webhooks.manage'],
                response: { deleted: true },
                invoke: (gw) => gw.deleteInboundWebhook(call(), ENDPOINT_ID),
            },
            {
                path: '/app/v1/runtime/webhooks/inbound/deliveries',
                method: 'GET',
                scopes: ['webhooks.read'],
                query: {
                    endpointId: ENDPOINT_ID,
                    status: 'failed',
                    limit: '25',
                    cursor: 'next',
                },
                response: INBOUND_DELIVERIES,
                invoke: (gw) =>
                    gw.listInboundWebhookDeliveries(call(), {
                        endpointId: ENDPOINT_ID,
                        status: 'failed',
                        limit: 25,
                        cursor: 'next',
                    }),
            },
            {
                path: '/app/v1/runtime/webhooks/outbound',
                method: 'GET',
                scopes: ['webhooks.read'],
                response: SUBSCRIPTIONS_LIST,
                invoke: (gw) => gw.listOutboundWebhooks(call()),
            },
            {
                path: '/app/v1/runtime/webhooks/outbound',
                method: 'POST',
                scopes: ['webhooks.manage'],
                body: outboundCreateBody,
                response: OUTBOUND_CREATE,
                invoke: (gw) =>
                    gw.createOutboundWebhook(call(), outboundCreateBody),
            },
            {
                path: `/app/v1/runtime/webhooks/outbound/${SUBSCRIPTION_ID}`,
                method: 'DELETE',
                scopes: ['webhooks.manage'],
                response: { deleted: true },
                invoke: (gw) =>
                    gw.deleteOutboundWebhook(call(), SUBSCRIPTION_ID),
            },
            {
                path: '/app/v1/runtime/webhooks/outbound/deliveries',
                method: 'GET',
                scopes: ['webhooks.read'],
                query: {
                    subscriptionId: SUBSCRIPTION_ID,
                    status: 'delivered',
                    limit: '10',
                    cursor: 'cursor-1',
                },
                response: {
                    deliveries: [],
                    nextCursor: null,
                    generatedAt: GENERATED_AT,
                },
                invoke: (gw) =>
                    gw.listOutboundWebhookDeliveries(call(), {
                        subscriptionId: SUBSCRIPTION_ID,
                        status: 'delivered',
                        limit: 10,
                        cursor: 'cursor-1',
                    }),
            },
            {
                path: '/app/v1/runtime/cdn/purges',
                method: 'POST',
                scopes: ['cdn.write'],
                body: cdnBody,
                response: CDN_CREATE,
                invoke: (gw) => gw.createCdnPurge(call(), cdnBody),
            },
            {
                path: '/app/v1/runtime/cdn/purges',
                method: 'GET',
                scopes: ['cdn.read'],
                query: { status: 'succeeded', limit: '20', cursor: 'c1' },
                response: CDN_LIST,
                invoke: (gw) =>
                    gw.listCdnPurges(call(), {
                        status: 'succeeded',
                        limit: 20,
                        cursor: 'c1',
                    }),
            },
            {
                path: `/app/v1/runtime/cdn/purges/${PURGE_ID}`,
                method: 'GET',
                scopes: ['cdn.read'],
                response: PURGE,
                invoke: (gw) => gw.getCdnPurge(call(), PURGE_ID),
            },
            {
                path: '/app/v1/runtime/sidecars',
                method: 'GET',
                scopes: ['sidecars.read'],
                response: SIDECARS_LIST,
                invoke: (gw) => gw.listSidecars(call()),
            },
            {
                path: '/app/v1/runtime/sidecars',
                method: 'POST',
                scopes: ['sidecars.manage'],
                body: sidecarBody,
                response: SIDECAR,
                invoke: (gw) => gw.createSidecar(call(), sidecarBody),
            },
            {
                path: `/app/v1/runtime/sidecars/${SIDECAR_ID}`,
                method: 'GET',
                scopes: ['sidecars.read'],
                response: SIDECAR,
                invoke: (gw) => gw.getSidecar(call(), SIDECAR_ID),
            },
            {
                path: `/app/v1/runtime/sidecars/${SIDECAR_ID}/start`,
                method: 'POST',
                scopes: ['sidecars.manage'],
                response: SIDECAR,
                invoke: (gw) => gw.startSidecar(call(), SIDECAR_ID),
            },
            {
                path: `/app/v1/runtime/sidecars/${SIDECAR_ID}/stop`,
                method: 'POST',
                scopes: ['sidecars.manage'],
                response: SIDECAR,
                invoke: (gw) => gw.stopSidecar(call(), SIDECAR_ID),
            },
            {
                path: `/app/v1/runtime/sidecars/${SIDECAR_ID}/logs`,
                method: 'GET',
                scopes: ['sidecars.read'],
                query: { after: 'line-2', tail: '5', limit: '10' },
                response: SIDECAR_LOGS,
                invoke: (gw) =>
                    gw.logsSidecar(call(), SIDECAR_ID, {
                        after: 'line-2',
                        tail: 5,
                        limit: 10,
                    }),
            },
            {
                path: `/app/v1/runtime/sidecars/${SIDECAR_ID}`,
                method: 'DELETE',
                scopes: ['sidecars.manage'],
                response: { removed: true },
                invoke: (gw) => gw.removeSidecar(call(), SIDECAR_ID),
            },
        ]

        expect(cases).toHaveLength(27)
        for (const expected of cases) {
            const captured: Captured[] = []
            const gateway = gatewayWith(captured, () => json(expected.response))
            const result = await run(expected.invoke(gateway))
            expect(result).toEqual(expected.response)
            expect(captured).toHaveLength(1)
            const request = captured[0]
            if (request === undefined) continue
            expect(request.url.pathname).toBe(expected.path)
            expect(request.method).toBe(expected.method)
            expect(request.headers['x-request-id']).toBe('req-1')
            expect(request.headers['idempotency-key']).toBe(IDEMPOTENCY_KEY)
            if (expected.body !== undefined) {
                expect(request.body).toEqual(expected.body)
            }
            const query = Object.fromEntries(request.url.searchParams)
            expect(query).toEqual(expected.query ?? {})
            const verified = verifyWorkloadAssertion(
                request.headers[WORKLOAD_ASSERTION_HEADER] ?? '',
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(expected.scopes)
                expect(verified.claims.deploymentId).toBe('dep-1')
            }
        }
    })

    it('omits the idempotency header when the call has no key', async () => {
        const captured: Captured[] = []
        const gateway = gatewayWith(captured, () => json(URLS))
        await run(gateway.listNetworkUrls(call({ idempotencyKey: null })))
        expect(captured[0]?.headers['idempotency-key']).toBeUndefined()
        expect(captured[0]?.headers.traceparent).toContain('00-4bf92f35')
    })

    it('maps H04 domain HTTP failures to typed gateway errors with reason and details', async () => {
        const refusal = await runFailure(
            gatewayWith([], () =>
                json(
                    {
                        code: 'FAILED_PRECONDITION',
                        message: 'routing unavailable',
                        data: {
                            details: {
                                reason: 'hostname_routing_unavailable',
                                dependency: 'project-domain-manager',
                                manualPath:
                                    'Operator -> Project -> Domains -> hostname',
                            },
                        },
                    },
                    412
                )
            ).addNetworkHostname(call(), { host: 'app.example.com' })
        )
        expect(refusal).toBeInstanceOf(RuntimeDomainPreconditionError)
        expect((refusal as RuntimeDomainPreconditionError).reason).toBe(
            'hostname_routing_unavailable'
        )
        expect(
            (refusal as RuntimeDomainPreconditionError).details
        ).toMatchObject({
            dependency: 'project-domain-manager',
            manualPath: 'Operator -> Project -> Domains -> hostname',
        })

        const unavailable = await runFailure(
            gatewayWith([], () =>
                json(
                    {
                        code: 'UNAVAILABLE',
                        message: 'store unavailable',
                        reason: 'runtime_store_unavailable',
                        details: {
                            dependency: 'platform-database',
                            manualPath: 'Operator -> Platform -> Database',
                        },
                    },
                    503
                )
            ).listNetworkUrls(call())
        )
        expect(unavailable).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((unavailable as RuntimeDomainUnavailableError).reason).toBe(
            'runtime_store_unavailable'
        )
        expect(
            (unavailable as RuntimeDomainUnavailableError).details
        ).toMatchObject({
            dependency: 'platform-database',
            manualPath: 'Operator -> Platform -> Database',
        })

        const notFound = await runFailure(
            gatewayWith([], () =>
                json(
                    {
                        code: 'NOT_FOUND',
                        message: 'not found',
                        data: { reason: 'purge_not_found' },
                    },
                    404
                )
            ).getCdnPurge(call(), PURGE_ID)
        )
        expect(notFound).toBeInstanceOf(RuntimeDomainNotFoundError)
        expect((notFound as RuntimeDomainNotFoundError).reason).toBe(
            'purge_not_found'
        )

        const conflict = await runFailure(
            gatewayWith([], () =>
                json(
                    {
                        code: 'CONFLICT',
                        message: 'conflict',
                        data: {
                            reason: 'port_lease_conflict',
                            details: {
                                dependency: 'public-port-pool',
                                manualPath: 'Operator -> Runtime -> Ports',
                            },
                        },
                    },
                    409
                )
            ).allocateNetworkPort(call(), { targetPort: 8080 })
        )
        expect(conflict).toBeInstanceOf(RuntimeDomainConflictError)
        expect((conflict as RuntimeDomainConflictError).reason).toBe(
            'port_lease_conflict'
        )
        expect((conflict as RuntimeDomainConflictError).details).toMatchObject({
            dependency: 'public-port-pool',
            manualPath: 'Operator -> Runtime -> Ports',
        })
    })
})
