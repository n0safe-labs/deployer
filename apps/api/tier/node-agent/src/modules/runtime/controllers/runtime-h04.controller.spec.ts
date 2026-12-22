import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeGatewayError } from '../gateway/runtime-gateway.errors'
import { RuntimeGatewayService } from '../gateway/runtime-gateway.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainGateway,
    RuntimeDomainNotFoundError,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainGatewayShape,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeIdempotencyConflictError,
    RuntimeIdempotencyService,
    type RuntimeIdempotencyInput,
    type RuntimeIdempotencyServiceShape,
} from '../services/runtime-idempotency.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH04Controller } from './runtime-h04.controller'

const GENERATED_AT = '2026-01-01T00:00:00.000Z'
const HOSTNAME_REQUEST_ID = '00000000-0000-4000-8000-000000000501'
const ENDPOINT_ID = '00000000-0000-4000-8000-000000000502'
const SUBSCRIPTION_ID = '00000000-0000-4000-8000-000000000503'
const PURGE_ID = '00000000-0000-4000-8000-000000000504'
const SIDECAR_ID = '00000000-0000-4000-8000-000000000505'
const PUBLICATION_ID = '00000000-0000-4000-8000-000000000506'
const LEASE_ID = '00000000-0000-4000-8000-000000000507'

const ALL_SCOPES = [
    'identity',
    'gateway.exchange',
    'gateway.read',
    'gateway.revoke',
    'network.read',
    'network.manage',
    'webhooks.read',
    'webhooks.manage',
    'cdn.read',
    'cdn.write',
    'sidecars.read',
    'sidecars.manage',
] as const

const ALL_FEATURES = ['gateway', 'network', 'webhooks', 'cdn', 'sidecars']

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: [...ALL_SCOPES],
    expiresAt: 4_102_444_800_000,
}

const TOKEN_EXCHANGE = {
    sessionId: 'session-1',
    token: `dgs_${'a'.repeat(43)}`,
    tokenType: 'Bearer',
    principalKind: 'workload',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    appInstanceId: null,
    appInstanceLabel: null,
    organizationId: '00000000-0000-4000-8000-000000000001',
    nodeId: 'node-a',
    audience: 'runtime-gateway',
    scopes: ['gateway.exchange', 'gateway.read'],
    issuedAt: GENERATED_AT,
    expiresAt: '2026-01-01T00:15:00.000Z',
    jti: 'jti-1',
}

const SESSION_VIEW = {
    sessionId: 'session-1',
    principalKind: 'workload',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    appInstanceId: null,
    appInstanceLabel: null,
    organizationId: '00000000-0000-4000-8000-000000000001',
    nodeId: 'node-a',
    audience: 'runtime-gateway',
    scopes: ['gateway.exchange', 'gateway.read'],
    issuedAt: GENERATED_AT,
    expiresAt: '2026-01-01T00:15:00.000Z',
    jti: 'jti-1',
    revokedAt: null,
}

const REVOKE_VIEW = {
    revoked: 1,
    revokedAt: GENERATED_AT,
    sessionIds: ['session-1'],
}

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
    routing: {
        status: 'unrouted',
        provider: null,
        ref: null,
        refusal: null,
    },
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

const INBOUND_WEBHOOK_CREATE = {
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

const OUTBOUND_WEBHOOK_CREATE = {
    subscription: SUBSCRIPTION,
    signingSecret: 'whsec_outbound',
    signatureHeader: 'x-deployer-signature',
}

const OUTBOUND_DELIVERIES = {
    deliveries: [],
    nextCursor: null,
    generatedAt: GENERATED_AT,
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

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

type IdempotencyFake = {
    readonly service: RuntimeIdempotencyServiceShape
    readonly calls: RuntimeIdempotencyInput[]
    readonly run: ReturnType<typeof vi.fn>
}

function fakeIdempotency(
    override?: (
        input: RuntimeIdempotencyInput,
        execute: () => Effect.Effect<unknown, unknown, unknown>
    ) => Effect.Effect<unknown, unknown, unknown>
): IdempotencyFake {
    const calls: RuntimeIdempotencyInput[] = []
    const run = vi.fn(
        (
            input: RuntimeIdempotencyInput,
            execute: () => Effect.Effect<unknown, unknown, unknown>
        ) => {
            calls.push(input)
            if (override !== undefined) return override(input, execute)
            return execute().pipe(
                Effect.map((value) => ({
                    value,
                    status: 200,
                    replayed: false,
                    originalRequestId: input.requestId,
                }))
            )
        }
    )
    const service = {
        run,
        prune: () => Effect.succeed(0),
    } as unknown as RuntimeIdempotencyServiceShape
    return { service, calls, run }
}

type DomainGatewayFake = {
    readonly [K in keyof RuntimeDomainGatewayShape]: ReturnType<typeof vi.fn>
}

function fakeDomainGateway(
    overrides: Partial<Record<keyof RuntimeDomainGatewayShape, unknown>> = {}
): DomainGatewayFake {
    const defaults: Record<string, unknown> = {
        listNetworkUrls: vi.fn(() => Effect.succeed(URLS)),
        addNetworkHostname: vi.fn(() => Effect.succeed(HOSTNAME_ADD)),
        verifyNetworkHostname: vi.fn(() => Effect.succeed(HOSTNAME_VERIFY)),
        removeNetworkHostname: vi.fn(() => Effect.succeed({ removed: true })),
        listNetworkPorts: vi.fn(() => Effect.succeed(PORTS_LIST)),
        allocateNetworkPort: vi.fn(() => Effect.succeed(PUBLICATION)),
        exposeNetworkPort: vi.fn(() => Effect.succeed(PUBLICATION)),
        releaseNetworkPort: vi.fn(() => Effect.succeed(PUBLICATION)),
        listInboundWebhooks: vi.fn(() => Effect.succeed(ENDPOINTS_LIST)),
        createInboundWebhook: vi.fn(() =>
            Effect.succeed(INBOUND_WEBHOOK_CREATE)
        ),
        rotateInboundWebhookSecret: vi.fn(() => Effect.succeed(INBOUND_ROTATE)),
        deleteInboundWebhook: vi.fn(() => Effect.succeed({ deleted: true })),
        listInboundWebhookDeliveries: vi.fn(() =>
            Effect.succeed(INBOUND_DELIVERIES)
        ),
        listOutboundWebhooks: vi.fn(() => Effect.succeed(SUBSCRIPTIONS_LIST)),
        createOutboundWebhook: vi.fn(() =>
            Effect.succeed(OUTBOUND_WEBHOOK_CREATE)
        ),
        deleteOutboundWebhook: vi.fn(() => Effect.succeed({ deleted: true })),
        listOutboundWebhookDeliveries: vi.fn(() =>
            Effect.succeed(OUTBOUND_DELIVERIES)
        ),
        createCdnPurge: vi.fn(() => Effect.succeed(CDN_CREATE)),
        listCdnPurges: vi.fn(() => Effect.succeed(CDN_LIST)),
        getCdnPurge: vi.fn(() => Effect.succeed(PURGE)),
        listSidecars: vi.fn(() => Effect.succeed(SIDECARS_LIST)),
        createSidecar: vi.fn(() => Effect.succeed(SIDECAR)),
        getSidecar: vi.fn(() => Effect.succeed(SIDECAR)),
        startSidecar: vi.fn(() => Effect.succeed(SIDECAR)),
        stopSidecar: vi.fn(() => Effect.succeed(SIDECAR)),
        logsSidecar: vi.fn(() => Effect.succeed(SIDECAR_LOGS)),
        removeSidecar: vi.fn(() => Effect.succeed({ removed: true })),
        ...overrides,
    }
    return defaults as unknown as DomainGatewayFake
}

function fakeGatewayService(
    overrides: {
        readonly exchange?: ReturnType<typeof vi.fn>
        readonly sessionFromToken?: ReturnType<typeof vi.fn>
        readonly currentSession?: ReturnType<typeof vi.fn>
        readonly revoke?: ReturnType<typeof vi.fn>
    } = {}
) {
    const sessionContext = {
        session: {
            sessionId: 'session-1',
            jti: 'jti-1',
            nodeId: 'node-a',
            principalKind: 'workload',
            workloadId: 'api:production',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            appInstanceId: null,
            appInstanceLabel: null,
            organizationId: '00000000-0000-4000-8000-000000000001',
            scopes: ['gateway.read'],
            audience: 'runtime-gateway',
            revokedAt: null,
            tokenHash: 'hash',
            issuedAt: 0,
            expiresAt: 0,
            createdAt: 0,
        },
        principal: {},
    }
    const service = {
        exchange:
            overrides.exchange ?? vi.fn(() => Effect.succeed(TOKEN_EXCHANGE)),
        sessionFromToken:
            overrides.sessionFromToken ??
            vi.fn(() => Effect.succeed(sessionContext)),
        currentSession:
            overrides.currentSession ??
            vi.fn(() => Effect.succeed(SESSION_VIEW)),
        revoke: overrides.revoke ?? vi.fn(() => Effect.succeed(REVOKE_VIEW)),
    }
    return { service, sessionContext }
}

function contextFor(options: {
    readonly gateway?: DomainGatewayFake
    readonly gatewayService?: ReturnType<typeof fakeGatewayService>['service']
    readonly idempotency?: IdempotencyFake
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string | string[]>
}) {
    const idempotency = options.idempotency ?? fakeIdempotency()
    const domain = options.gateway ?? fakeDomainGateway()
    const gatewayService =
        options.gatewayService ?? fakeGatewayService().service
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ALL_FEATURES)
    )
        .pipe(
            Context.add(RuntimeIdempotencyService, idempotency.service as never)
        )
        .pipe(Context.add(RuntimeDomainGateway, domain as never))
        .pipe(Context.add(RuntimeGatewayService, gatewayService as never))
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? [...ALL_SCOPES],
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

function scopesWithout(scope: string): string[] {
    return ALL_SCOPES.filter((entry) => entry !== scope)
}

describe('RuntimeH04Controller', () => {
    const controller = new RuntimeH04Controller()

    it('gates H04 procedures on scope first and then advertised features', async () => {
        const gateway = fakeDomainGateway()
        const featureDenied = await callProcedure(
            controller.networkUrlsList(),
            {},
            contextFor({
                gateway,
                features: ['identity'],
                scopes: ['network.read'],
            })
        ).catch((error: unknown) => error)
        expect(featureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'network' } },
        })
        expect(gateway.listNetworkUrls).not.toHaveBeenCalled()

        const scopeDenied = await callProcedure(
            controller.sidecarsCreate(),
            {
                image: `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`,
                command: ['true'],
            },
            contextFor({
                gateway,
                features: ['sidecars'],
                scopes: scopesWithout('sidecars.manage'),
            })
        ).catch((error: unknown) => error)
        expect(scopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(gateway.createSidecar).not.toHaveBeenCalled()
    })

    it('exchanges a raw bearer token through the gateway service with no-store idempotency', async () => {
        const exchange = vi.fn(() => Effect.succeed(TOKEN_EXCHANGE))
        const gatewayService = fakeGatewayService({ exchange })
        const idempotency = fakeIdempotency()
        const body = {
            audience: 'runtime-gateway',
            scopes: ['gateway.read'],
            ttlSeconds: 300,
            nonce: 'nonce-1',
        }
        const result = await callProcedure(
            controller.tokenExchange(),
            body,
            contextFor({
                gatewayService: gatewayService.service,
                idempotency,
                headers: {
                    authorization: 'Bearer workload-token-1',
                    traceparent: 'tp-1',
                    'idempotency-key': 'tok-key-1',
                },
            })
        )
        expect(result).toEqual(TOKEN_EXCHANGE)
        expect(exchange).toHaveBeenCalledWith({
            token: 'workload-token-1',
            input: body,
            requestId: 'req-1',
            traceparent: 'tp-1',
        })
        expect(idempotency.calls).toHaveLength(1)
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'gateway.tokenExchange',
            key: 'tok-key-1',
            body,
            requestId: 'req-1',
            persistResponse: false,
            workload: {
                workloadId: 'api:production',
                deploymentId: 'dep-1',
            },
        })
    })

    it('maps gateway exchange errors including dependency/manualPath details and retry metadata', async () => {
        const authFailure = new RuntimeGatewayError({
            status: 401,
            code: 'UNAUTHENTICATED',
            reason: 'gateway_auth_failed',
            message: 'Gateway token verification failed.',
            details: { cause: 'token_invalid' },
        })
        const unauthorized = await callProcedure(
            controller.tokenExchange(),
            {},
            contextFor({
                gatewayService: fakeGatewayService({
                    exchange: vi.fn(() => Effect.fail(authFailure)),
                }).service,
                headers: { authorization: 'Bearer bad-token' },
            })
        ).catch((error: unknown) => error)
        expect(unauthorized).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'gateway_auth_failed',
                details: { cause: 'token_invalid' },
            },
        })

        const rateLimited = new RuntimeGatewayError({
            status: 429,
            code: 'RESOURCE_EXHAUSTED',
            reason: 'rate_limit_exceeded',
            message: 'The gateway token exchange rate limit was exceeded.',
            retryAfterMs: 1500,
            dependency: 'gateway-rate-limit',
            manualPath: 'Operator -> Node -> Gateway',
        })
        const limited = await callProcedure(
            controller.tokenExchange(),
            {},
            contextFor({
                gatewayService: fakeGatewayService({
                    exchange: vi.fn(() => Effect.fail(rateLimited)),
                }).service,
                headers: { authorization: 'Bearer token-1' },
            })
        ).catch((error: unknown) => error)
        expect(limited).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: {
                statusCode: 429,
                reason: 'rate_limit_exceeded',
                retryable: true,
                retryAfterMs: 1500,
                details: {
                    dependency: 'gateway-rate-limit',
                    manualPath: 'Operator -> Node -> Gateway',
                    retryAfterMs: 1500,
                },
            },
        })

        const mismatch = new RuntimeGatewayError({
            status: 412,
            code: 'FAILED_PRECONDITION',
            reason: 'gateway_audience_mismatch',
            message:
                'The requested gateway audience does not match this node gateway.',
            dependency: 'gateway-audience',
            manualPath: 'Operator -> Node -> Gateway audience',
        })
        const precondition = await callProcedure(
            controller.tokenExchange(),
            { audience: 'other' },
            contextFor({
                gatewayService: fakeGatewayService({
                    exchange: vi.fn(() => Effect.fail(mismatch)),
                }).service,
                headers: { authorization: 'Bearer token-1' },
            })
        ).catch((error: unknown) => error)
        expect(precondition).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'gateway_audience_mismatch',
                details: {
                    dependency: 'gateway-audience',
                    manualPath: 'Operator -> Node -> Gateway audience',
                },
            },
        })

        const replay = new RuntimeGatewayError({
            status: 409,
            code: 'CONFLICT',
            reason: 'gateway_nonce_replayed',
            message: 'The gateway token exchange nonce was already used.',
        })
        const conflict = await callProcedure(
            controller.tokenExchange(),
            { nonce: 'nonce-1' },
            contextFor({
                gatewayService: fakeGatewayService({
                    exchange: vi.fn(() => Effect.fail(replay)),
                }).service,
                headers: { authorization: 'Bearer token-1' },
            })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'gateway_nonce_replayed' },
        })
    })

    it('serves gateway session and revoke from the raw bearer session token', async () => {
        const token = `dgs_${'b'.repeat(43)}`
        const gatewayService = fakeGatewayService()
        const session = await callProcedure(
            controller.session(),
            {},
            contextFor({
                gatewayService: gatewayService.service,
                features: ['gateway'],
                scopes: ['gateway.read'],
                headers: { authorization: `Bearer ${token}` },
            })
        )
        expect(session).toEqual(SESSION_VIEW)
        expect(gatewayService.service.sessionFromToken).toHaveBeenCalledWith(
            token
        )
        expect(gatewayService.service.currentSession).toHaveBeenCalledWith(
            'session-1'
        )

        const idempotency = fakeIdempotency()
        const body = { jti: 'jti-1' }
        const revoked = await callProcedure(
            controller.revoke(),
            body,
            contextFor({
                gatewayService: gatewayService.service,
                idempotency,
                features: ['gateway'],
                scopes: ['gateway.revoke'],
                headers: {
                    authorization: `Bearer ${token}`,
                    'idempotency-key': 'revoke-1',
                },
            })
        )
        expect(revoked).toEqual(REVOKE_VIEW)
        expect(gatewayService.service.revoke).toHaveBeenCalledWith(
            body,
            gatewayService.sessionContext,
            'req-1'
        )
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'gateway.revoke',
            key: 'revoke-1',
            body,
            requestId: 'req-1',
        })
        expect(idempotency.calls[0]?.persistResponse).toBeUndefined()
    })

    it('serves network urls and hostname add/verify/remove with params, bodies and idempotency', async () => {
        const gateway = fakeDomainGateway()
        const urls = await callProcedure(
            controller.networkUrlsList(),
            {},
            contextFor({ gateway })
        )
        expect(urls).toEqual(URLS)
        expect(gateway.listNetworkUrls).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' })
        )

        const addIdem = fakeIdempotency()
        const addBody = { host: 'app.example.com' }
        const added = await callProcedure(
            controller.networkHostnameAdd(),
            addBody,
            contextFor({
                gateway,
                idempotency: addIdem,
                headers: { 'idempotency-key': 'host-add-1' },
            })
        )
        expect(added).toEqual(HOSTNAME_ADD)
        expect(gateway.addNetworkHostname).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                idempotencyKey: 'host-add-1',
            }),
            {
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            }
        )
        expect(addIdem.calls[0]).toMatchObject({
            procedure: 'network.hostnames.add',
            key: 'host-add-1',
            body: {
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            },
        })
        expect(addIdem.calls[0]?.persistResponse).toBeUndefined()

        const verifyIdem = fakeIdempotency()
        const verified = await callProcedure(
            controller.networkHostnameVerify(),
            { params: { requestId: HOSTNAME_REQUEST_ID } },
            contextFor({
                gateway,
                idempotency: verifyIdem,
                headers: { 'idempotency-key': 'host-verify-1' },
            })
        )
        expect(verified).toEqual(HOSTNAME_VERIFY)
        expect(gateway.verifyNetworkHostname).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            HOSTNAME_REQUEST_ID
        )
        expect(verifyIdem.calls[0]).toMatchObject({
            procedure: 'network.hostnames.verify',
            key: 'host-verify-1',
            body: { requestId: HOSTNAME_REQUEST_ID },
        })

        const removeIdem = fakeIdempotency()
        const removed = await callProcedure(
            controller.networkHostnameRemove(),
            { params: { requestId: HOSTNAME_REQUEST_ID } },
            contextFor({
                gateway,
                idempotency: removeIdem,
                headers: { 'idempotency-key': 'host-remove-1' },
            })
        )
        expect(removed).toEqual({ removed: true })
        expect(gateway.removeNetworkHostname).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            HOSTNAME_REQUEST_ID
        )
        expect(removeIdem.calls[0]).toMatchObject({
            procedure: 'network.hostnames.remove',
            key: 'host-remove-1',
            body: { requestId: HOSTNAME_REQUEST_ID },
        })
    })

    it('serves network port list/allocate/expose/release with scopes and idempotency', async () => {
        const gateway = fakeDomainGateway()
        await expect(
            callProcedure(
                controller.networkPortsList(),
                {},
                contextFor({ gateway })
            )
        ).resolves.toEqual(PORTS_LIST)
        expect(gateway.listNetworkPorts).toHaveBeenCalledTimes(1)

        const allocateBody = {
            targetPort: 8080,
            protocol: 'tcp',
            publicHost: 'app.example.com',
            ttlSeconds: 3600,
        }
        const allocateIdem = fakeIdempotency()
        const allocated = await callProcedure(
            controller.networkPortAllocate(),
            allocateBody,
            contextFor({
                gateway,
                idempotency: allocateIdem,
                headers: { 'idempotency-key': 'port-alloc-1' },
            })
        )
        expect(allocated).toEqual(PUBLICATION)
        expect(gateway.allocateNetworkPort).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                idempotencyKey: 'port-alloc-1',
            }),
            allocateBody
        )
        expect(allocateIdem.calls[0]?.procedure).toBe('network.ports.allocate')

        const exposeIdem = fakeIdempotency()
        const exposeBody = { publicHost: 'app.example.com' }
        const exposed = await callProcedure(
            controller.networkPortExpose(),
            {
                params: { publicationId: PUBLICATION_ID },
                body: exposeBody,
            },
            contextFor({
                gateway,
                idempotency: exposeIdem,
                headers: { 'idempotency-key': 'port-expose-1' },
            })
        )
        expect(exposed).toEqual(PUBLICATION)
        expect(gateway.exposeNetworkPort).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            PUBLICATION_ID,
            exposeBody
        )
        expect(exposeIdem.calls[0]).toMatchObject({
            procedure: 'network.ports.expose',
            body: { publicationId: PUBLICATION_ID, body: exposeBody },
        })

        const releaseIdem = fakeIdempotency()
        const released = await callProcedure(
            controller.networkPortRelease(),
            { params: { publicationId: PUBLICATION_ID } },
            contextFor({
                gateway,
                idempotency: releaseIdem,
                headers: { 'idempotency-key': 'port-release-1' },
            })
        )
        expect(released).toEqual(PUBLICATION)
        expect(gateway.releaseNetworkPort).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            PUBLICATION_ID
        )
        expect(releaseIdem.calls[0]).toMatchObject({
            procedure: 'network.ports.release',
            body: { publicationId: PUBLICATION_ID },
        })
    })

    it('serves webhook procedures and marks secret-returning mutations as non-replayable', async () => {
        const gateway = fakeDomainGateway()
        await expect(
            callProcedure(
                controller.webhooksInboundList(),
                {},
                contextFor({ gateway })
            )
        ).resolves.toEqual(ENDPOINTS_LIST)

        const createIdem = fakeIdempotency()
        const created = await callProcedure(
            controller.webhooksInboundCreate(),
            { name: 'stripe' },
            contextFor({
                gateway,
                idempotency: createIdem,
                headers: { 'idempotency-key': 'wh-in-1' },
            })
        )
        expect(created).toEqual(INBOUND_WEBHOOK_CREATE)
        expect(gateway.createInboundWebhook).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            expect.objectContaining({ name: 'stripe', enabled: true })
        )
        expect(createIdem.calls[0]).toMatchObject({
            procedure: 'webhooks.inbound.create',
            key: 'wh-in-1',
            persistResponse: false,
        })

        const rotateIdem = fakeIdempotency()
        const rotated = await callProcedure(
            controller.webhooksInboundRotateSecret(),
            {
                params: { endpointId: ENDPOINT_ID },
                body: { rotateToken: true },
            },
            contextFor({
                gateway,
                idempotency: rotateIdem,
                headers: { 'idempotency-key': 'wh-rotate-1' },
            })
        )
        expect(rotated).toEqual(INBOUND_ROTATE)
        expect(gateway.rotateInboundWebhookSecret).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            ENDPOINT_ID,
            { rotateToken: true }
        )
        expect(rotateIdem.calls[0]).toMatchObject({
            procedure: 'webhooks.inbound.rotateSecret',
            key: 'wh-rotate-1',
            body: {
                endpointId: ENDPOINT_ID,
                body: { rotateToken: true },
            },
            persistResponse: false,
        })

        const deleteIdem = fakeIdempotency()
        await expect(
            callProcedure(
                controller.webhooksInboundDelete(),
                { params: { endpointId: ENDPOINT_ID } },
                contextFor({
                    gateway,
                    idempotency: deleteIdem,
                    headers: { 'idempotency-key': 'wh-del-1' },
                })
            )
        ).resolves.toEqual({ deleted: true })
        expect(gateway.deleteInboundWebhook).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            ENDPOINT_ID
        )
        expect(deleteIdem.calls[0]?.persistResponse).toBeUndefined()

        await expect(
            callProcedure(
                controller.webhooksInboundDeliveries(),
                { query: { endpointId: ENDPOINT_ID, status: 'failed' } },
                contextFor({ gateway })
            )
        ).resolves.toEqual(INBOUND_DELIVERIES)
        expect(gateway.listInboundWebhookDeliveries).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            {
                endpointId: ENDPOINT_ID,
                status: 'failed',
                limit: 50,
                cursor: undefined,
            }
        )

        await expect(
            callProcedure(
                controller.webhooksOutboundList(),
                {},
                contextFor({ gateway })
            )
        ).resolves.toEqual(SUBSCRIPTIONS_LIST)

        const outboundCreateIdem = fakeIdempotency()
        const outboundBody = {
            name: 'events',
            url: 'https://example.com/hook',
        }
        const outboundCreated = await callProcedure(
            controller.webhooksOutboundCreate(),
            outboundBody,
            contextFor({
                gateway,
                idempotency: outboundCreateIdem,
                headers: { 'idempotency-key': 'wh-out-1' },
            })
        )
        expect(outboundCreated).toEqual(OUTBOUND_WEBHOOK_CREATE)
        expect(gateway.createOutboundWebhook).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            expect.objectContaining({
                name: 'events',
                url: 'https://example.com/hook',
                eventFilters: ['*'],
                enabled: true,
            })
        )
        expect(outboundCreateIdem.calls[0]).toMatchObject({
            procedure: 'webhooks.outbound.create',
            key: 'wh-out-1',
            persistResponse: false,
        })

        await expect(
            callProcedure(
                controller.webhooksOutboundDelete(),
                { params: { subscriptionId: SUBSCRIPTION_ID } },
                contextFor({ gateway })
            )
        ).resolves.toEqual({ deleted: true })
        expect(gateway.deleteOutboundWebhook).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            SUBSCRIPTION_ID
        )

        await expect(
            callProcedure(
                controller.webhooksOutboundDeliveries(),
                { query: { subscriptionId: SUBSCRIPTION_ID } },
                contextFor({ gateway })
            )
        ).resolves.toEqual(OUTBOUND_DELIVERIES)
        expect(gateway.listOutboundWebhookDeliveries).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            {
                subscriptionId: SUBSCRIPTION_ID,
                status: undefined,
                limit: 50,
                cursor: undefined,
            }
        )
    })

    it('serves CDN purge create/list/get and sidecar create/logs/remove', async () => {
        const gateway = fakeDomainGateway()
        const idempotency = fakeIdempotency()
        const created = await callProcedure(
            controller.cdnPurgesCreate(),
            { kind: 'all' },
            contextFor({
                gateway,
                idempotency,
                headers: { 'idempotency-key': 'cdn-1' },
            })
        )
        expect(created).toEqual(CDN_CREATE)
        expect(gateway.createCdnPurge).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            { kind: 'all', dryRun: false }
        )
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'cdn.purges.create',
            key: 'cdn-1',
            body: { kind: 'all', dryRun: false },
        })
        expect(idempotency.calls[0]?.persistResponse).toBeUndefined()

        await expect(
            callProcedure(
                controller.cdnPurgesList(),
                { query: { status: 'succeeded' } },
                contextFor({ gateway })
            )
        ).resolves.toEqual(CDN_LIST)
        expect(gateway.listCdnPurges).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            { status: 'succeeded', limit: 50, cursor: undefined }
        )

        await expect(
            callProcedure(
                controller.cdnPurgesGet(),
                { params: { purgeId: PURGE_ID } },
                contextFor({ gateway })
            )
        ).resolves.toEqual(PURGE)
        expect(gateway.getCdnPurge).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            PURGE_ID
        )

        const sidecarBody = {
            name: 'logs',
            image: `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`,
            command: ['true'],
        }
        const sidecarIdem = fakeIdempotency()
        const sidecar = await callProcedure(
            controller.sidecarsCreate(),
            sidecarBody,
            contextFor({
                gateway,
                idempotency: sidecarIdem,
                headers: { 'idempotency-key': 'sidecar-1' },
            })
        )
        expect(sidecar).toEqual(SIDECAR)
        expect(gateway.createSidecar).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            expect.objectContaining({
                name: 'logs',
                command: ['true'],
                restartPolicy: 'no',
                ttlSeconds: 3600,
            })
        )
        expect(sidecarIdem.calls[0]).toMatchObject({
            procedure: 'sidecars.create',
            key: 'sidecar-1',
        })
        expect(sidecarIdem.calls[0]?.persistResponse).toBeUndefined()

        await expect(
            callProcedure(
                controller.sidecarsLogs(),
                {
                    params: { sidecarId: SIDECAR_ID },
                    query: { tail: 10, limit: 20 },
                },
                contextFor({ gateway })
            )
        ).resolves.toEqual(SIDECAR_LOGS)
        expect(gateway.logsSidecar).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            SIDECAR_ID,
            { after: undefined, tail: 10, limit: 20 }
        )

        const removeIdem = fakeIdempotency()
        await expect(
            callProcedure(
                controller.sidecarsRemove(),
                { params: { sidecarId: SIDECAR_ID } },
                contextFor({
                    gateway,
                    idempotency: removeIdem,
                    headers: { 'idempotency-key': 'sidecar-rm-1' },
                })
            )
        ).resolves.toEqual({ removed: true })
        expect(gateway.removeSidecar).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            SIDECAR_ID
        )
        expect(removeIdem.calls[0]).toMatchObject({
            procedure: 'sidecars.remove',
            key: 'sidecar-rm-1',
            body: { sidecarId: SIDECAR_ID },
        })
    })

    it('maps domain refusals and idempotency failures to typed contract errors', async () => {
        const refusalGateway = fakeDomainGateway({
            addNetworkHostname: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'hostname_routing_unavailable',
                        {
                            dependency: 'project-domain-manager',
                            manualPath:
                                'Operator -> Project -> Domains -> hostname',
                        }
                    )
                )
            ),
        })
        const refusal = await callProcedure(
            controller.networkHostnameAdd(),
            { host: 'app.example.com' },
            contextFor({ gateway: refusalGateway })
        ).catch((error: unknown) => error)
        expect(refusal).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'hostname_routing_unavailable',
                details: {
                    dependency: 'project-domain-manager',
                    manualPath: 'Operator -> Project -> Domains -> hostname',
                },
            },
        })

        const unavailableGateway = fakeDomainGateway({
            listNetworkUrls: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'runtime_store_unavailable',
                        503,
                        {
                            dependency: 'platform-database',
                            manualPath: 'Operator -> Platform -> Database',
                        }
                    )
                )
            ),
        })
        const unavailable = await callProcedure(
            controller.networkUrlsList(),
            {},
            contextFor({ gateway: unavailableGateway })
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'runtime_store_unavailable',
                details: {
                    dependency: 'platform-database',
                    manualPath: 'Operator -> Platform -> Database',
                },
            },
        })

        const notFoundGateway = fakeDomainGateway({
            getCdnPurge: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainNotFoundError('runtime', 'purge_not_found')
                )
            ),
        })
        const notFound = await callProcedure(
            controller.cdnPurgesGet(),
            { params: { purgeId: PURGE_ID } },
            contextFor({ gateway: notFoundGateway })
        ).catch((error: unknown) => error)
        expect(notFound).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'purge_not_found' },
        })

        const conflictGateway = fakeDomainGateway({
            allocateNetworkPort: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainConflictError(
                        'runtime',
                        'port_lease_conflict',
                        {
                            dependency: 'public-port-pool',
                            manualPath: 'Operator -> Runtime -> Ports',
                        }
                    )
                )
            ),
        })
        const conflict = await callProcedure(
            controller.networkPortAllocate(),
            { targetPort: 8080 },
            contextFor({ gateway: conflictGateway })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: {
                statusCode: 409,
                reason: 'port_lease_conflict',
                details: {
                    dependency: 'public-port-pool',
                    manualPath: 'Operator -> Runtime -> Ports',
                },
            },
        })

        const replayGateway = fakeDomainGateway()
        const replayIdem = fakeIdempotency(() =>
            Effect.fail(
                new RuntimeIdempotencyConflictError(
                    'idempotency_replay_unavailable'
                )
            )
        )
        const replay = await callProcedure(
            controller.webhooksInboundCreate(),
            { name: 'stripe' },
            contextFor({
                gateway: replayGateway,
                idempotency: replayIdem,
                headers: { 'idempotency-key': 'replay-1' },
            })
        ).catch((error: unknown) => error)
        expect(replay).toMatchObject({
            code: 'CONFLICT',
            data: {
                statusCode: 409,
                reason: 'idempotency_replay_unavailable',
            },
        })
    })
})
