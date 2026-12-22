import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'
import { unixSocketFetch } from './transport/unix-fetch'

const TOKEN = 'tok_app_full'
const GATEWAY_SESSION_ID = '00000000-0000-4000-8000-000000000902'
const HOSTNAME_PENDING_ID = '00000000-0000-4000-8000-000000000911'
const HOSTNAME_REMOVE_ID = '00000000-0000-4000-8000-000000000912'
const PORT_PUBLICATION_ID = '00000000-0000-4000-8000-000000000922'
const WEBHOOK_ENDPOINT_ID = '00000000-0000-4000-8000-000000000931'
const WEBHOOK_DELETE_ENDPOINT_ID = '00000000-0000-4000-8000-000000000933'
const WEBHOOK_SUBSCRIPTION_ID = '00000000-0000-4000-8000-000000000941'
const WEBHOOK_DELETE_SUBSCRIPTION_ID = '00000000-0000-4000-8000-000000000942'
const CDN_PURGE_ID = '00000000-0000-4000-8000-000000000971'
const SIDECAR_ID = '00000000-0000-4000-8000-0000000009a1'
const SIDECAR_REMOVE_ID = '00000000-0000-4000-8000-0000000009a3'
const IMAGE = `ghcr.io/deployer/conformance@sha256:${'a'.repeat(64)}`
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000999'

type RecordedBody = {
    readonly method: string
    readonly url: string
    readonly body: string | undefined
}

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []
const transports: ReturnType<typeof unixSocketFetch>[] = []
const bodies = new Map<RuntimeClient, RecordedBody[]>()

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    for (const transport of transports) transport.close()
    transports.length = 0
    bodies.clear()
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
})

async function startAgent(
    options: Parameters<typeof FakeRuntimeAgent.start>[0] = {}
): Promise<FakeRuntimeAgent> {
    const agent = await FakeRuntimeAgent.start(options)
    agents.push(agent)
    return agent
}

function makeClient(
    agent: FakeRuntimeAgent,
    options: Partial<ConstructorParameters<typeof RuntimeClient>[0]> = {}
): RuntimeClient {
    const transport = unixSocketFetch({ socketPath: agent.socketPath })
    transports.push(transport)
    const recorded: RecordedBody[] = []
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        ...options,
        fetch: async (url, init) => {
            const rawBody = init.body
            recorded.push({
                method: init.method ?? 'GET',
                url,
                body:
                    typeof rawBody === 'string'
                        ? rawBody
                        : rawBody instanceof Uint8Array
                          ? new TextDecoder().decode(rawBody)
                          : undefined,
            })
            return transport(url, init)
        },
    })
    clients.push(client)
    bodies.set(client, recorded)
    return client
}

function pathnameOf(url: string): string {
    return new URL(url, 'http://deployer').pathname
}

function lastRequest(
    agent: FakeRuntimeAgent,
    method: string,
    pathname: string
): FakeRuntimeAgent['requests'][number] | undefined {
    return agent.requests
        .filter(
            (request) =>
                request.method === method &&
                pathnameOf(request.url) === pathname
        )
        .at(-1)
}

function queryOf(
    request: FakeRuntimeAgent['requests'][number] | undefined
): URLSearchParams {
    return new URL(String(request?.url), 'http://deployer').searchParams
}

function expectTransportHeaders(
    request: FakeRuntimeAgent['requests'][number] | undefined,
    token = TOKEN
): void {
    expect(request).toBeDefined()
    expect(request?.headers.authorization).toBe(`Bearer ${token}`)
    expect(request?.headers['x-deployer-runtime-version']).toBe('1')
}

function bodyJson(
    client: RuntimeClient,
    method: string,
    pathname: string
): unknown {
    const entry = (bodies.get(client) ?? [])
        .filter(
            (record) =>
                record.method === method && pathnameOf(record.url) === pathname
        )
        .at(-1)
    expect(entry).toBeDefined()
    if (entry?.body === undefined) return undefined
    return JSON.parse(entry.body) as unknown
}

function reasonOf(error: unknown): unknown {
    return typeof error === 'object' && error !== null
        ? (error as { readonly body?: { readonly reason?: unknown } }).body
              ?.reason
        : undefined
}

async function expectHttpError(
    promise: Promise<unknown>,
    status: number,
    code: string,
    reason: string
): Promise<RuntimeHttpError> {
    const error = await promise.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(RuntimeHttpError)
    if (!(error instanceof RuntimeHttpError)) throw error
    expect(error.status).toBe(status)
    expect(error.code).toBe(code)
    expect(reasonOf(error)).toBe(reason)
    return error
}

describe('H04 runtime SDK surface', () => {
    it('exchanges, reads and revokes gateway sessions', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const exchanged = await client.gateway.tokenExchange(
            { audience: 'runtime-gateway', ttlSeconds: 900 },
            { idempotencyKey: 'idem-gateway-token' }
        )
        expect(exchanged).toMatchObject({
            sessionId: GATEWAY_SESSION_ID,
            token: 'dgs_conformance_session_token',
            tokenType: 'Bearer',
            principalKind: 'workload',
            workloadId: 'wl_conformance',
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            nodeId: 'node_conformance',
            audience: 'runtime-gateway',
            issuedAt: '2026-01-02T00:00:00.000Z',
            expiresAt: '2026-01-02T00:15:00.000Z',
            jti: 'jti_conformance_session',
        })
        expect(exchanged.scopes).toEqual(
            expect.arrayContaining([
                'gateway.exchange',
                'network.manage',
                'webhooks.manage',
                'cdn.write',
                'sidecars.manage',
            ])
        )
        expect(exchanged.scopes).toHaveLength(42)
        const exchangeRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/gateway/token'
        )
        expectTransportHeaders(exchangeRequest)
        expect(exchangeRequest?.headers['idempotency-key']).toBe(
            'idem-gateway-token'
        )
        expect(bodyJson(client, 'POST', '/api/v1/gateway/token')).toEqual({
            audience: 'runtime-gateway',
            ttlSeconds: 900,
        })
        await expect(
            client.gateway.tokenExchange(
                { audience: 'runtime-gateway', ttlSeconds: 900 },
                { idempotencyKey: 'idem-gateway-token' }
            )
        ).resolves.toEqual(exchanged)
        await expectHttpError(
            client.gateway.tokenExchange(
                { audience: 'other-audience' },
                { idempotencyKey: 'idem-gateway-token' }
            ),
            409,
            'CONFLICT',
            'idempotency_conflict'
        )

        const session = await client.gateway.session()
        expect(session).toMatchObject({
            sessionId: GATEWAY_SESSION_ID,
            principalKind: 'workload',
            workloadId: 'wl_conformance',
            audience: 'runtime-gateway',
            revokedAt: null,
            issuedAt: '2026-01-02T00:00:00.000Z',
            expiresAt: '2026-01-02T00:15:00.000Z',
            jti: 'jti_conformance_session',
        })
        expect(session.scopes).toHaveLength(42)
        const sessionRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/gateway/session'
        )
        expectTransportHeaders(sessionRequest)
        expect(sessionRequest?.url).toBe('/api/v1/gateway/session')

        const revoked = await client.gateway.revoke(
            { sessionId: GATEWAY_SESSION_ID },
            { idempotencyKey: 'idem-gateway-revoke' }
        )
        expect(revoked).toEqual({
            revoked: 1,
            revokedAt: '2026-01-02T00:00:00.000Z',
            sessionIds: [GATEWAY_SESSION_ID],
        })
        const revokeRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/gateway/revoke'
        )
        expectTransportHeaders(revokeRequest)
        expect(revokeRequest?.headers['idempotency-key']).toBe(
            'idem-gateway-revoke'
        )
        expect(bodyJson(client, 'POST', '/api/v1/gateway/revoke')).toEqual({
            sessionId: GATEWAY_SESSION_ID,
        })

        await expectHttpError(
            client.gateway.tokenExchange({ ttlSeconds: 30 }),
            400,
            'INVALID_ARGUMENT',
            'invalid_gateway_exchange_input'
        )
        await expectHttpError(
            client.gateway.revoke({ sessionId: UNKNOWN_ID }),
            404,
            'NOT_FOUND',
            'session_not_found'
        )
    })

    it('lists URLs and manages hostnames and public ports', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const urls = await client.network.urls.list()
        expect(urls).toMatchObject({
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            environment: 'test',
            organizationId: '00000000-0000-4000-8000-000000000001',
        })
        expect(urls.urls.map((url) => url.id)).toEqual([
            'url_conformance_route',
            'url_conformance_domain',
        ])
        expect(urls.urls[1]?.tls).toMatchObject({
            status: 'expiring',
            reason: 'certificate_expires_soon',
        })
        expect(urls.sources.map((source) => source.source)).toEqual([
            'ingress',
            'domains',
            'tls',
            'bindings',
        ])
        const urlsRequest = lastRequest(agent, 'GET', '/api/v1/network/urls')
        expectTransportHeaders(urlsRequest)
        expect(urlsRequest?.url).toBe('/api/v1/network/urls')

        const added = await client.network.hostnames.add(
            { host: 'app.conformance.example' },
            { idempotencyKey: 'idem-hostname-add' }
        )
        expect(added).toMatchObject({
            request: {
                id: HOSTNAME_PENDING_ID,
                host: 'app.conformance.example',
                pathPrefix: '/',
                scheme: 'https',
                status: 'pending_verification',
                verification: {
                    method: 'txt_record',
                    recordName: '_deployer-verify.app.conformance.example',
                    recordValue: 'deployer-verify-conformance-token',
                },
            },
            recordName: '_deployer-verify.app.conformance.example',
            recordValue: 'deployer-verify-conformance-token',
            routingDependency: 'project-domain-manager',
        })
        const addRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/network/hostnames'
        )
        expectTransportHeaders(addRequest)
        expect(addRequest?.headers['idempotency-key']).toBe('idem-hostname-add')
        expect(bodyJson(client, 'POST', '/api/v1/network/hostnames')).toEqual({
            host: 'app.conformance.example',
        })

        const created = await client.network.hostnames.add(
            { host: 'new.conformance.example', pathPrefix: '/api' },
            { idempotencyKey: 'idem-hostname-create' }
        )
        expect(created.request).toMatchObject({
            id: '00000000-0000-4000-8000-000000000913',
            host: 'new.conformance.example',
            pathPrefix: '/api',
        })

        const verified = await client.network.hostnames.verify(
            HOSTNAME_PENDING_ID,
            { idempotencyKey: 'idem-hostname-verify' }
        )
        expect(verified).toMatchObject({
            request: {
                id: HOSTNAME_PENDING_ID,
                status: 'verified_unrouted',
                verification: {
                    verifiedAt: '2026-01-02T00:00:00.000Z',
                    lastCheckedAt: '2026-01-02T00:00:00.000Z',
                },
                routing: {
                    status: 'routing_refused',
                    refusal: {
                        code: 'hostname_routing_unavailable',
                        dependency: 'project-domain-manager',
                    },
                },
            },
            verification: {
                ok: true,
                reason: null,
                recordName: '_deployer-verify.app.conformance.example',
                recordValue: 'deployer-verify-conformance-token',
            },
        })
        const verifyRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/network/hostnames/${HOSTNAME_PENDING_ID}/verify`
        )
        expectTransportHeaders(verifyRequest)
        expect(verifyRequest?.headers['idempotency-key']).toBe(
            'idem-hostname-verify'
        )

        const removed = await client.network.hostnames.remove(
            HOSTNAME_REMOVE_ID,
            { idempotencyKey: 'idem-hostname-remove' }
        )
        expect(removed).toEqual({ removed: true })
        const removeRequest = lastRequest(
            agent,
            'DELETE',
            `/api/v1/network/hostnames/${HOSTNAME_REMOVE_ID}`
        )
        expectTransportHeaders(removeRequest)
        expect(removeRequest?.headers['idempotency-key']).toBe(
            'idem-hostname-remove'
        )

        const allocated = await client.network.ports.allocate(
            { targetPort: 9090 },
            { idempotencyKey: 'idem-port-allocate' }
        )
        expect(allocated).toMatchObject({
            id: '00000000-0000-4000-8000-000000000923',
            leaseId: '00000000-0000-4000-8000-000000001323',
            targetPort: 9090,
            publicPort: 30081,
            publicHost: 'ports.conformance.example',
            protocol: 'tcp',
            status: 'allocated',
            publicUrl: null,
            expiresAt: '2026-01-02T01:00:00.000Z',
        })
        const allocateRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/network/ports'
        )
        expectTransportHeaders(allocateRequest)
        expect(allocateRequest?.headers['idempotency-key']).toBe(
            'idem-port-allocate'
        )
        expect(bodyJson(client, 'POST', '/api/v1/network/ports')).toEqual({
            targetPort: 9090,
        })

        const exposed = await client.network.ports.expose(
            PORT_PUBLICATION_ID,
            {},
            { idempotencyKey: 'idem-port-expose' }
        )
        expect(exposed).toMatchObject({
            id: PORT_PUBLICATION_ID,
            status: 'exposed',
            publicUrl: 'https://ports.conformance.example:30080',
            ingress: {
                provider: 'traefik',
                routeId: 'route_port_conformance',
                routeName: 'public-port-30080',
            },
        })
        const exposeRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/network/ports/${PORT_PUBLICATION_ID}/expose`
        )
        expectTransportHeaders(exposeRequest)
        expect(exposeRequest?.headers['idempotency-key']).toBe(
            'idem-port-expose'
        )
        expect(
            bodyJson(
                client,
                'POST',
                `/api/v1/network/ports/${PORT_PUBLICATION_ID}/expose`
            )
        ).toEqual({})

        const ports = await client.network.ports.list()
        expect(ports).toMatchObject({
            serviceId: 'svc_conformance',
            quota: { maxActive: 8, active: 1 },
        })
        expect(ports.publications[0]).toMatchObject({
            id: PORT_PUBLICATION_ID,
            status: 'exposed',
        })
        expectTransportHeaders(
            lastRequest(agent, 'GET', '/api/v1/network/ports')
        )

        const released = await client.network.ports.release(
            PORT_PUBLICATION_ID,
            { idempotencyKey: 'idem-port-release' }
        )
        expect(released).toMatchObject({
            id: PORT_PUBLICATION_ID,
            status: 'released',
            publicUrl: null,
            releasedAt: '2026-01-02T00:00:00.000Z',
            ingress: { provider: null, routeId: null, routeName: null },
        })
        const releaseRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/network/ports/${PORT_PUBLICATION_ID}/release`
        )
        expectTransportHeaders(releaseRequest)
        expect(releaseRequest?.headers['idempotency-key']).toBe(
            'idem-port-release'
        )

        await expectHttpError(
            client.network.hostnames.add({ host: 'INVALID_HOST' }),
            400,
            'INVALID_ARGUMENT',
            'invalid_hostname_input'
        )
        await expectHttpError(
            client.network.hostnames.verify('not-a-uuid'),
            400,
            'INVALID_ARGUMENT',
            'invalid_request_id'
        )
        await expectHttpError(
            client.network.hostnames.remove(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'hostname_not_found'
        )
        await expectHttpError(
            client.network.ports.allocate({ targetPort: 0 }),
            400,
            'INVALID_ARGUMENT',
            'invalid_port_allocate_input'
        )
        await expectHttpError(
            client.network.ports.expose(UNKNOWN_ID, {}),
            404,
            'NOT_FOUND',
            'publication_not_found'
        )
        await expectHttpError(
            client.network.ports.release(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'publication_not_found'
        )
    })

    it('manages inbound and outbound webhooks and deliveries', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const inbound = await client.webhooks.inbound.list()
        expect(inbound.endpoints.map((endpoint) => endpoint.id)).toEqual([
            WEBHOOK_ENDPOINT_ID,
        ])
        expect(inbound.endpoints[0]).toMatchObject({
            name: 'conformance-inbound',
            publicPath: '/app-webhooks/inbound/whpub_conformance_inbound',
        })
        const inboundListRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/webhooks/inbound'
        )
        expectTransportHeaders(inboundListRequest)
        expect(inboundListRequest?.url).toBe('/api/v1/webhooks/inbound')

        const created = await client.webhooks.inbound.create(
            { name: 'conformance-inbound-created' },
            { idempotencyKey: 'idem-inbound-create' }
        )
        expect(created).toMatchObject({
            endpoint: {
                id: '00000000-0000-4000-8000-000000000934',
                name: 'conformance-inbound-created',
                enabled: true,
                eventFilters: ['*'],
                maxBodyBytes: 65536,
                rateLimitPerMinute: 60,
                forwardTimeoutMs: 10000,
                publicPath:
                    '/app-webhooks/inbound/whpub_conformance_inbound_created',
            },
            publicToken: 'whpub_conformance_inbound_created',
            publicPath:
                '/app-webhooks/inbound/whpub_conformance_inbound_created',
            signingSecret: 'whsec_conformance_inbound_secret',
            webhookSecretHeader: 'x-deployer-webhook-secret',
            signatureHeader: 'x-deployer-signature',
        })
        const inboundCreateRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/webhooks/inbound'
        )
        expectTransportHeaders(inboundCreateRequest)
        expect(inboundCreateRequest?.headers['idempotency-key']).toBe(
            'idem-inbound-create'
        )
        expect(bodyJson(client, 'POST', '/api/v1/webhooks/inbound')).toEqual({
            name: 'conformance-inbound-created',
        })

        const rotated = await client.webhooks.inbound.rotateSecret(
            WEBHOOK_ENDPOINT_ID,
            { rotateToken: true },
            { idempotencyKey: 'idem-inbound-rotate' }
        )
        expect(rotated).toMatchObject({
            endpoint: {
                id: WEBHOOK_ENDPOINT_ID,
                signingSecretRotatedAt: '2026-01-02T00:00:00.000Z',
                publicPath:
                    '/app-webhooks/inbound/whpub_conformance_inbound_rotated',
            },
            signingSecret: 'whsec_conformance_inbound_secret_rotated',
            publicToken: 'whpub_conformance_inbound_rotated',
            publicPath:
                '/app-webhooks/inbound/whpub_conformance_inbound_rotated',
        })
        const rotateRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/webhooks/inbound/${WEBHOOK_ENDPOINT_ID}/rotate-secret`
        )
        expectTransportHeaders(rotateRequest)
        expect(rotateRequest?.headers['idempotency-key']).toBe(
            'idem-inbound-rotate'
        )
        expect(
            bodyJson(
                client,
                'POST',
                `/api/v1/webhooks/inbound/${WEBHOOK_ENDPOINT_ID}/rotate-secret`
            )
        ).toEqual({ rotateToken: true })

        const inboundDeliveries = await client.webhooks.inbound.deliveries({
            endpointId: WEBHOOK_ENDPOINT_ID,
            status: 'forwarded',
            limit: 5,
            cursor: 'cursor-1',
        })
        expect(inboundDeliveries.deliveries[0]).toMatchObject({
            id: '00000000-0000-4000-8000-000000000951',
            endpointId: WEBHOOK_ENDPOINT_ID,
            status: 'forwarded',
        })
        const inboundDeliveriesRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/webhooks/inbound/deliveries'
        )
        expectTransportHeaders(inboundDeliveriesRequest)
        expect(queryOf(inboundDeliveriesRequest).get('endpointId')).toBe(
            WEBHOOK_ENDPOINT_ID
        )
        expect(queryOf(inboundDeliveriesRequest).get('status')).toBe(
            'forwarded'
        )
        expect(queryOf(inboundDeliveriesRequest).get('limit')).toBe('5')
        expect(queryOf(inboundDeliveriesRequest).get('cursor')).toBe('cursor-1')

        const deletedInbound = await client.webhooks.inbound.delete(
            WEBHOOK_DELETE_ENDPOINT_ID,
            { idempotencyKey: 'idem-inbound-delete' }
        )
        expect(deletedInbound).toEqual({ deleted: true })
        const inboundDeleteRequest = lastRequest(
            agent,
            'DELETE',
            `/api/v1/webhooks/inbound/${WEBHOOK_DELETE_ENDPOINT_ID}`
        )
        expectTransportHeaders(inboundDeleteRequest)
        expect(inboundDeleteRequest?.headers['idempotency-key']).toBe(
            'idem-inbound-delete'
        )

        const outbound = await client.webhooks.outbound.list()
        expect(outbound.subscriptions.map((sub) => sub.id)).toEqual([
            WEBHOOK_SUBSCRIPTION_ID,
        ])
        expectTransportHeaders(
            lastRequest(agent, 'GET', '/api/v1/webhooks/outbound')
        )

        const createdOutbound = await client.webhooks.outbound.create(
            {
                name: 'conformance-outbound-created',
                url: 'https://hooks.example.com/deployer',
            },
            { idempotencyKey: 'idem-outbound-create' }
        )
        expect(createdOutbound).toMatchObject({
            subscription: {
                id: '00000000-0000-4000-8000-000000000943',
                name: 'conformance-outbound-created',
                url: 'https://hooks.example.com/deployer',
                enabled: true,
                eventFilters: ['*'],
                timeoutMs: 10000,
                maxAttempts: 5,
            },
            signingSecret: 'whsec_conformance_outbound_secret',
            signatureHeader: 'x-deployer-signature',
        })
        const outboundCreateRequest = lastRequest(
            agent,
            'POST',
            '/api/v1/webhooks/outbound'
        )
        expectTransportHeaders(outboundCreateRequest)
        expect(outboundCreateRequest?.headers['idempotency-key']).toBe(
            'idem-outbound-create'
        )
        expect(bodyJson(client, 'POST', '/api/v1/webhooks/outbound')).toEqual({
            name: 'conformance-outbound-created',
            url: 'https://hooks.example.com/deployer',
        })

        const outboundDeliveries = await client.webhooks.outbound.deliveries({
            subscriptionId: WEBHOOK_SUBSCRIPTION_ID,
            status: 'delivered',
            limit: 10,
        })
        expect(outboundDeliveries.deliveries[0]).toMatchObject({
            id: '00000000-0000-4000-8000-000000000961',
            subscriptionId: WEBHOOK_SUBSCRIPTION_ID,
            status: 'delivered',
        })
        const outboundDeliveriesRequest = lastRequest(
            agent,
            'GET',
            '/api/v1/webhooks/outbound/deliveries'
        )
        expectTransportHeaders(outboundDeliveriesRequest)
        expect(queryOf(outboundDeliveriesRequest).get('subscriptionId')).toBe(
            WEBHOOK_SUBSCRIPTION_ID
        )
        expect(queryOf(outboundDeliveriesRequest).get('status')).toBe(
            'delivered'
        )
        expect(queryOf(outboundDeliveriesRequest).get('limit')).toBe('10')

        const deletedOutbound = await client.webhooks.outbound.delete(
            WEBHOOK_DELETE_SUBSCRIPTION_ID,
            { idempotencyKey: 'idem-outbound-delete' }
        )
        expect(deletedOutbound).toEqual({ deleted: true })
        const outboundDeleteRequest = lastRequest(
            agent,
            'DELETE',
            `/api/v1/webhooks/outbound/${WEBHOOK_DELETE_SUBSCRIPTION_ID}`
        )
        expectTransportHeaders(outboundDeleteRequest)
        expect(outboundDeleteRequest?.headers['idempotency-key']).toBe(
            'idem-outbound-delete'
        )

        await expectHttpError(
            client.webhooks.inbound.create({ name: '' }),
            400,
            'INVALID_ARGUMENT',
            'invalid_webhook_endpoint_input'
        )
        await expectHttpError(
            client.webhooks.inbound.rotateSecret(UNKNOWN_ID, {
                rotateToken: false,
            }),
            404,
            'NOT_FOUND',
            'webhook_endpoint_not_found'
        )
        await expectHttpError(
            client.webhooks.inbound.delete(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'webhook_endpoint_not_found'
        )
        await expectHttpError(
            client.webhooks.inbound.deliveries({
                status: 'bogus' as never,
            }),
            400,
            'INVALID_ARGUMENT',
            'invalid_query'
        )
        await expectHttpError(
            client.webhooks.outbound.create({
                name: 'bad',
                url: 'ftp://hooks.example.com/x',
            }),
            400,
            'INVALID_ARGUMENT',
            'invalid_webhook_subscription_input'
        )
        await expectHttpError(
            client.webhooks.outbound.create({
                name: 'blocked',
                url: 'http://127.0.0.1/hook',
            }),
            400,
            'INVALID_ARGUMENT',
            'webhook_url_blocked'
        )
        await expectHttpError(
            client.webhooks.outbound.delete(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'webhook_subscription_not_found'
        )
        await expectHttpError(
            client.webhooks.outbound.deliveries({
                status: 'bogus' as never,
            }),
            400,
            'INVALID_ARGUMENT',
            'invalid_query'
        )
    })

    it('creates, lists and gets CDN purge requests', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const created = await client.cdn.purges.create(
            { kind: 'urls', urls: ['https://api.example.com/'] },
            { idempotencyKey: 'idem-cdn-create' }
        )
        expect(created).toMatchObject({
            request: {
                id: '00000000-0000-4000-8000-000000000981',
                kind: 'urls',
                targets: { urls: ['https://api.example.com/'] },
                hosts: ['api.example.com'],
                configIds: ['00000000-0000-4000-8000-000000000972'],
                status: 'succeeded',
                hostResults: [
                    {
                        host: 'api.example.com',
                        provider: 'cloudflare',
                        status: 'purged',
                    },
                ],
                idempotencyKey: 'idem-cdn-create',
                requestFingerprint:
                    'eca97e24dfe0bbfb2d4e585fed3fcdbf50783a06e65dd45add2ec7d6c6bc87dc',
                completedAt: '2026-01-02T00:00:00.000Z',
            },
            dryRun: false,
            plan: {
                hosts: ['api.example.com'],
                providerConfigured: true,
                refusal: null,
            },
        })
        const createRequest = lastRequest(agent, 'POST', '/api/v1/cdn/purges')
        expectTransportHeaders(createRequest)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-cdn-create'
        )
        expect(bodyJson(client, 'POST', '/api/v1/cdn/purges')).toEqual({
            kind: 'urls',
            urls: ['https://api.example.com/'],
        })

        const dryRun = await client.cdn.purges.create({
            kind: 'all',
            dryRun: true,
        })
        expect(dryRun).toMatchObject({
            request: null,
            dryRun: true,
            plan: { hosts: ['api.example.com'] },
        })
        expect(dryRun.plan).toMatchObject({
            hosts: ['api.example.com'],
            providerConfigured: true,
        })

        const listed = await client.cdn.purges.list({
            status: 'succeeded',
            limit: 10,
        })
        expect(listed.purges.map((purge) => purge.id)).toEqual([CDN_PURGE_ID])
        expect(listed.nextCursor).toBeNull()
        const listRequest = lastRequest(agent, 'GET', '/api/v1/cdn/purges')
        expectTransportHeaders(listRequest)
        expect(queryOf(listRequest).get('status')).toBe('succeeded')
        expect(queryOf(listRequest).get('limit')).toBe('10')

        const fetched = await client.cdn.purges.get(CDN_PURGE_ID)
        expect(fetched).toMatchObject({
            id: CDN_PURGE_ID,
            kind: 'urls',
            status: 'succeeded',
        })
        expectTransportHeaders(
            lastRequest(agent, 'GET', `/api/v1/cdn/purges/${CDN_PURGE_ID}`)
        )

        await expectHttpError(
            client.cdn.purges.create({ kind: 'urls' } as never),
            400,
            'INVALID_ARGUMENT',
            'invalid_cdn_purge_input'
        )
        await expectHttpError(
            client.cdn.purges.list({ status: 'bogus' as never }),
            400,
            'INVALID_ARGUMENT',
            'invalid_query'
        )
        await expectHttpError(
            client.cdn.purges.get(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'purge_not_found'
        )
    })

    it('creates, reads, starts, stops, logs and removes sidecars', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const listed = await client.sidecars.list()
        expect(listed).toMatchObject({
            serviceId: 'svc_conformance',
            quota: { maxSidecars: 4, active: 1 },
        })
        expect(listed.sidecars.map((sidecar) => sidecar.id)).toEqual([
            SIDECAR_ID,
        ])
        expectTransportHeaders(lastRequest(agent, 'GET', '/api/v1/sidecars'))

        const created = await client.sidecars.create(
            {
                name: 'conformance-sidecar-created',
                image: IMAGE,
                command: ['node', 'sidecar.js'],
                ttlSeconds: 1800,
            },
            { idempotencyKey: 'idem-sidecar-create' }
        )
        expect(created).toMatchObject({
            id: '00000000-0000-4000-8000-0000000009a4',
            name: 'conformance-sidecar-created',
            image: IMAGE,
            imageDigest: `sha256:${'a'.repeat(64)}`,
            command: ['node', 'sidecar.js'],
            status: 'running',
            parentProcessId: null,
            spec: { restartPolicy: 'no', ttlSeconds: 1800 },
            ownershipLabels: {
                'deployer.managed-by': 'runtime',
                'deployer.service-id': 'svc_conformance',
                'deployer.deployment-id': 'dep_conformance',
                'deployer.environment': 'test',
                'deployer.workload-id': 'wl_conformance',
            },
            expiresAt: '2026-01-02T00:30:00.000Z',
            health: { status: 'healthy', source: 'engine', reason: null },
        })
        const createRequest = lastRequest(agent, 'POST', '/api/v1/sidecars')
        expectTransportHeaders(createRequest)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-sidecar-create'
        )
        expect(bodyJson(client, 'POST', '/api/v1/sidecars')).toEqual({
            name: 'conformance-sidecar-created',
            image: IMAGE,
            command: ['node', 'sidecar.js'],
            ttlSeconds: 1800,
        })

        const fetched = await client.sidecars.get(SIDECAR_ID)
        expect(fetched).toMatchObject({
            id: SIDECAR_ID,
            name: 'conformance-sidecar',
            status: 'running',
            parentProcessId: '00000000-0000-4000-8000-0000000000f1',
        })
        expectTransportHeaders(
            lastRequest(agent, 'GET', `/api/v1/sidecars/${SIDECAR_ID}`)
        )

        const started = await client.sidecars.start(SIDECAR_ID, {
            idempotencyKey: 'idem-sidecar-start',
        })
        expect(started).toMatchObject({
            id: SIDECAR_ID,
            status: 'running',
            stoppedAt: null,
            health: { status: 'healthy', source: 'engine', reason: null },
        })
        const startRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/sidecars/${SIDECAR_ID}/start`
        )
        expectTransportHeaders(startRequest)
        expect(startRequest?.headers['idempotency-key']).toBe(
            'idem-sidecar-start'
        )

        const stopped = await client.sidecars.stop(SIDECAR_ID, {
            idempotencyKey: 'idem-sidecar-stop',
        })
        expect(stopped).toMatchObject({
            id: SIDECAR_ID,
            status: 'stopped',
            exitCode: 0,
            stoppedAt: '2026-01-02T00:00:00.000Z',
            health: {
                status: 'unknown',
                source: 'none',
                reason: 'sidecar_stopped',
            },
        })
        const stopRequest = lastRequest(
            agent,
            'POST',
            `/api/v1/sidecars/${SIDECAR_ID}/stop`
        )
        expectTransportHeaders(stopRequest)
        expect(stopRequest?.headers['idempotency-key']).toBe(
            'idem-sidecar-stop'
        )

        const logs = await client.sidecars.logs(SIDECAR_ID, {
            after: 'cursor-1',
            tail: 5,
            limit: 2,
        })
        expect(logs).toMatchObject({
            sidecarId: SIDECAR_ID,
            lines: [
                {
                    id: 'slog_conformance_1',
                    sidecarId: SIDECAR_ID,
                    stream: 'stdout',
                    level: 'info',
                    message: 'sidecar started [secret redacted]',
                },
            ],
        })
        const logsRequest = lastRequest(
            agent,
            'GET',
            `/api/v1/sidecars/${SIDECAR_ID}/logs`
        )
        expectTransportHeaders(logsRequest)
        expect(queryOf(logsRequest).get('after')).toBe('cursor-1')
        expect(queryOf(logsRequest).get('tail')).toBe('5')
        expect(queryOf(logsRequest).get('limit')).toBe('2')

        const removed = await client.sidecars.remove(SIDECAR_REMOVE_ID, {
            idempotencyKey: 'idem-sidecar-remove',
        })
        expect(removed).toEqual({ removed: true })
        const removeRequest = lastRequest(
            agent,
            'DELETE',
            `/api/v1/sidecars/${SIDECAR_REMOVE_ID}`
        )
        expectTransportHeaders(removeRequest)
        expect(removeRequest?.headers['idempotency-key']).toBe(
            'idem-sidecar-remove'
        )

        await expectHttpError(
            client.sidecars.create({
                image: 'ghcr.io/deployer/conformance:latest',
                command: ['true'],
            }),
            400,
            'INVALID_ARGUMENT',
            'invalid_sidecar_input'
        )
        await expectHttpError(
            client.sidecars.create({
                image: IMAGE,
                command: ['true'],
                hardening: { privileged: true },
            }),
            400,
            'INVALID_ARGUMENT',
            'hardening_weakened'
        )
        await expectHttpError(
            client.sidecars.get(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'sidecar_not_found'
        )
        await expectHttpError(
            client.sidecars.stop(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'sidecar_not_found'
        )
        await expectHttpError(
            client.sidecars.logs(SIDECAR_ID, { tail: 'abc' as never }),
            400,
            'INVALID_ARGUMENT',
            'invalid_query'
        )
        await expectHttpError(
            client.sidecars.remove(UNKNOWN_ID),
            404,
            'NOT_FOUND',
            'sidecar_not_found'
        )
    })

    it('gates every H04 feature client-side after meta.info', async () => {
        const agent = await startAgent({
            rejectFeatures: [
                'gateway',
                'network',
                'webhooks',
                'cdn',
                'sidecars',
            ],
        })
        const client = makeClient(agent)
        const cases: readonly (readonly [string, () => Promise<unknown>])[] = [
            ['gateway', () => client.gateway.session()],
            ['network', () => client.network.urls.list()],
            ['webhooks', () => client.webhooks.inbound.list()],
            ['cdn', () => client.cdn.purges.list()],
            ['sidecars', () => client.sidecars.list()],
        ]
        for (const [feature, call] of cases) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (!(error instanceof RuntimeProtocolError)) continue
            expect(error.reason).toBe('feature-unsupported')
            expect(error.feature).toBe(feature)
            expect(error.status).toBe(412)
            expect(error.code).toBe('FAILED_PRECONDITION')
            expect(error.supportedFeatures).toEqual(
                expect.arrayContaining([
                    'gateway',
                    'network',
                    'webhooks',
                    'cdn',
                    'sidecars',
                ])
            )
        }
    })

    it('maps missing H04 scopes to 403 PERMISSION_DENIED', async () => {
        const agent = await startAgent()
        const limited = makeClient(agent, { token: 'test-token' })
        const calls: readonly (() => Promise<unknown>)[] = [
            () => limited.gateway.session(),
            () => limited.network.urls.list(),
            () => limited.webhooks.inbound.list(),
            () => limited.cdn.purges.list(),
            () => limited.sidecars.list(),
        ]
        for (const call of calls) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(403)
                expect(error.code).toBe('PERMISSION_DENIED')
            }
        }
        expectTransportHeaders(
            agent.requests.find(
                (request) => request.url === '/api/v1/gateway/session'
            ),
            'test-token'
        )
    })
})
