/* eslint-disable turbo/no-undeclared-env-vars -- test configures target origin env */
import {
    createServer,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_SUBJECT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    domainAppConfigSchema,
    verifyWorkloadAssertion,
    type RuntimeConfigSnapshot,
    type RuntimeConfigWatchEvent,
    type RuntimeFlagEvaluation,
    type RuntimeFlagSnapshot,
    type RuntimeFlagWatchEvent,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainConflictError,
    RuntimeDomainCursorExpiredError,
    RuntimeDomainDeadlineExceededError,
    RuntimeDomainGateway,
    RuntimeDomainGatewayImpl,
    RuntimeDomainInvalidArgumentError,
    RuntimeDomainInvalidCursorError,
    RuntimeDomainNotFoundError,
    RuntimeDomainPayloadTooLargeError,
    RuntimeDomainPermissionDeniedError,
    RuntimeDomainPreconditionError,
    RuntimeDomainResourceExhaustedError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeDomainTarget,
    type RuntimeDomainWatchChunk,
    type RuntimeLifecycleEvent,
    type RuntimeProcessLogLine,
} from './runtime-domain-gateway.service'

import type { AddressInfo } from 'node:net'

const SECRET = 'test-platform-secret-for-domain-gateway'
const ORG_ID = '11111111-1111-4111-8111-111111111111'
const ENV_ID = '22222222-2222-4222-8222-222222222222'
const FIXED_NOW_MS = 1_800_000_000_000
const FIXED_NOW_SECONDS = Math.floor(FIXED_NOW_MS / 1000)
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const workload: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'production',
    organizationId: ORG_ID,
    environmentId: ENV_ID,
    node: 'node_a',
    scopes: ['identity', 'config.read', 'flags.read'],
    expiresAt: 4_102_444_800_000,
}

const call = (
    overrides: Partial<RuntimeDomainCall> = {}
): RuntimeDomainCall => ({
    workload,
    requestId: 'req_1',
    traceparent: TRACEPARENT,
    ...overrides,
})

type FakeNodeStateConfig = {
    readonly platformSecret: string | null
} | null

const nodeStateWith = (
    config: FakeNodeStateConfig = { platformSecret: SECRET }
) =>
    ({
        state: () => Effect.succeed({ config }),
    }) as never

const run = <A, E>(
    effect: Effect.Effect<A, E, NodeState>,
    nodeState: NodeState['Service'] = nodeStateWith()
): Promise<A> =>
    Effect.runPromise(effect.pipe(Effect.provideService(NodeState, nodeState)))

const runFailure = <A, E>(
    effect: Effect.Effect<A, E, NodeState>,
    nodeState: NodeState['Service'] = nodeStateWith()
): Promise<E> =>
    Effect.runPromise(
        Effect.flip(effect).pipe(Effect.provideService(NodeState, nodeState))
    )

type RecordedRequest = {
    readonly method: string
    readonly url: string
    readonly path: string
    readonly headers: IncomingHttpHeaders
    readonly body: string
}

type ServerHandle = {
    readonly origin: string
    readonly seen: RecordedRequest[]
    readonly close: () => Promise<void>
}

const openServers: ServerHandle[] = []

afterEach(async () => {
    while (openServers.length > 0) {
        const server = openServers.pop()
        if (server !== undefined) await server.close()
    }
})

async function startServer(
    handler: (
        request: IncomingMessage,
        response: ServerResponse,
        body: string,
        seen: RecordedRequest[]
    ) => void
): Promise<ServerHandle> {
    const seen: RecordedRequest[] = []
    const server = createServer((request, response) => {
        response.on('error', () => {
            // The client may abort a stream while the test server is writing.
        })
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer | string) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            const url = request.url ?? '/'
            const record: RecordedRequest = {
                method: request.method ?? 'GET',
                url,
                path: new URL(url, 'http://localhost').pathname,
                headers: request.headers,
                body,
            }
            seen.push(record)
            try {
                handler(request, response, body, seen)
            } catch {
                response.statusCode = 500
                response.end('{}')
            }
        })
    })
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            resolve()
        })
    })
    const address = server.address() as AddressInfo
    let closed = false
    const handle: ServerHandle = {
        origin: `http://127.0.0.1:${String(address.port)}`,
        seen,
        close: () =>
            new Promise<void>((resolve) => {
                if (closed) {
                    resolve()
                    return
                }
                closed = true
                server.close(() => {
                    resolve()
                })
                server.closeAllConnections()
            }),
    }
    openServers.push(handle)
    return handle
}

function sendJson(
    response: ServerResponse,
    status: number,
    body: unknown
): void {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

function assertionClaims(
    headers: IncomingHttpHeaders
): Record<string, unknown> {
    const raw = headers[WORKLOAD_ASSERTION_HEADER]
    const token = (Array.isArray(raw) ? raw[0] : raw) ?? ''
    const payload = token.split('.')[0] ?? ''
    return JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8')
    ) as Record<string, unknown>
}

const deploymentFixture = {
    organizationId: ORG_ID,
    projectId: workload.projectId,
    environmentId: ENV_ID,
    environment: workload.environment,
    deploymentId: workload.deploymentId,
    serviceId: workload.serviceId,
    node: workload.node,
    release: 'rel_1',
    image: 'registry/image:1',
    replicas: 2,
    startedAt: '2026-01-01T00:00:00.000Z',
}

const configSnapshot: RuntimeConfigSnapshot = {
    revision: 'rev_1',
    etag: 'etag_1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    env: { NODE_ENV: 'production' },
    settings: { logLevel: 'info' },
    redactedKeys: [],
}

const flagEntry = {
    id: 'flag_1',
    key: 'checkout.new',
    name: 'Checkout new',
    description: 'New checkout flow',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 1,
    rolloutPercentage: 100,
    rowVersion: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
}

function domainFixtureHandler(
    request: IncomingMessage,
    response: ServerResponse,
    body: string
): void {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    if (path === '/app/v1/context') {
        const claims = assertionClaims(request.headers)
        const audience = claims.aud as RuntimeDomainTarget
        sendJson(response, 200, {
            service: audience,
            audience,
            organizationId: ORG_ID,
            projectId: workload.projectId,
            environmentId: ENV_ID,
            environment: workload.environment,
            deploymentId: workload.deploymentId,
            serviceId: workload.serviceId,
            workloadId: workload.workloadId,
            scopes: Array.isArray(claims.scopes) ? claims.scopes : [],
            requestId: claims.requestId,
            traceparent: claims.traceparent ?? null,
        })
        return
    }
    if (path === '/app/v1/runtime/deployment') {
        sendJson(response, 200, deploymentFixture)
        return
    }
    if (path === '/app/v1/runtime/config') {
        sendJson(response, 200, configSnapshot)
        return
    }
    if (path === '/app/v1/runtime/flags') {
        const subject = request.headers[RUNTIME_SUBJECT_HEADER]
        const snapshot: RuntimeFlagSnapshot = {
            version: 'flags_1',
            etag: 'flags_etag_1',
            generatedAt: '2026-01-01T00:00:00.000Z',
            subjectId: typeof subject === 'string' ? subject : null,
            flags: [flagEntry],
        }
        sendJson(response, 200, snapshot)
        return
    }
    if (path === '/app/v1/runtime/flags/evaluate') {
        const parsed = JSON.parse(body) as {
            readonly key: string
            readonly fallback: unknown
        }
        const evaluation: RuntimeFlagEvaluation = {
            key: parsed.key,
            value: parsed.fallback as never,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        }
        sendJson(response, 200, evaluation)
        return
    }
    if (path === '/app/v1/runtime/policy') {
        sendJson(response, 200, {
            organizationId: ORG_ID,
            scopeKind: 'deployment',
            scopeRef: workload.deploymentId,
            allowedFeatures: ['identity', 'config', 'flags'],
            deniedProcedures: [],
            allowedScopes: ['identity', 'config.read', 'flags.read'],
            revision: 1,
        })
        return
    }
    if (path === '/app/v1/project/environment') {
        sendJson(response, 200, {
            organizationId: ORG_ID,
            projectId: workload.projectId,
            environmentId: ENV_ID,
            name: 'Production',
            slug: workload.environment,
        })
        return
    }
    if (path === '/app/v1/fleet/node') {
        sendJson(response, 200, {
            nodeId: 'node_record_1',
            organizationId: ORG_ID,
            projectId: workload.projectId,
            deploymentId: workload.deploymentId,
            node: workload.node,
        })
        return
    }
    if (path === '/app/v1/health/service') {
        sendJson(response, 200, {
            serviceId: workload.serviceId,
            status: 'healthy',
            checkedAt: '2026-01-01T00:00:00.000Z',
        })
        return
    }
    if (path === '/app/v1/identity/organization') {
        sendJson(response, 200, {
            organizationId: ORG_ID,
            name: 'Acme',
        })
        return
    }
    sendJson(response, 404, { code: 'NOT_FOUND' })
}

function gatewayFor(
    server: ServerHandle,
    options: {
        readonly fetchImpl?: typeof fetch
        readonly timeoutMs?: number
    } = {}
): RuntimeDomainGatewayImpl {
    return new RuntimeDomainGatewayImpl({
        origins: {
            runtime: server.origin,
            project: server.origin,
            fleet: server.origin,
            health: server.origin,
            identity: server.origin,
        },
        now: () => FIXED_NOW_MS,
        timeoutMs: options.timeoutMs ?? 2_000,
        ...(options.fetchImpl === undefined
            ? {}
            : { fetchImpl: options.fetchImpl }),
    })
}

function expectUnavailable(
    error: unknown,
    reason: string,
    status?: number
): RuntimeDomainUnavailableError {
    expect(error).toBeInstanceOf(RuntimeDomainUnavailableError)
    const unavailable = error as RuntimeDomainUnavailableError
    expect(unavailable.code).toBe('DOMAIN_UNAVAILABLE')
    expect(unavailable.target).toBe('runtime')
    expect(unavailable.reason).toBe(reason)
    if (status !== undefined) expect(unavailable.status).toBe(status)
    return unavailable
}

describe('RuntimeDomainGateway', () => {
    it('mints and signs a workload assertion with identity, scopes, request and trace fields', async () => {
        const gateway = new RuntimeDomainGatewayImpl({
            origins: { runtime: 'http://127.0.0.1:1' },
            now: () => FIXED_NOW_MS,
        })
        const assertion = await run(
            gateway.mintAssertion(call(), 'runtime', [
                'identity',
                'config.read',
            ])
        )
        const verified = verifyWorkloadAssertion(
            assertion,
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(verified.ok).toBe(true)
        if (!verified.ok) return
        expect(verified.claims).toMatchObject({
            aud: 'runtime',
            sub: workload.workloadId,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            projectId: workload.projectId,
            organizationId: ORG_ID,
            environment: workload.environment,
            environmentId: ENV_ID,
            node: workload.node,
            scopes: ['identity', 'config.read'],
            requestId: 'req_1',
            traceparent: TRACEPARENT,
            iat: FIXED_NOW_SECONDS,
            exp: FIXED_NOW_SECONDS + 60,
        })
    })

    it('routes every target method with path, audience, scopes, headers and body', async () => {
        const server = await startServer(domainFixtureHandler)
        const gateway = gatewayFor(server)
        const evaluateInput = {
            key: 'checkout.new',
            fallback: false,
            subjectId: 'body-subject',
        }

        type ExpectedCall = {
            readonly target: RuntimeDomainTarget
            readonly path: string
            readonly method: 'GET' | 'POST'
            readonly scopes: readonly string[]
            readonly subject: boolean
            readonly invoke: (
                gw: RuntimeDomainGatewayImpl,
                domainCall: RuntimeDomainCall
            ) => Effect.Effect<unknown, RuntimeDomainError, NodeState>
        }

        const expected: ExpectedCall[] = [
            ...['runtime', 'project', 'fleet', 'health', 'identity'].map(
                (target): ExpectedCall => ({
                    target: target as RuntimeDomainTarget,
                    path: '/app/v1/context',
                    method: 'GET',
                    scopes: [],
                    subject: false,
                    invoke: (gw, domainCall) =>
                        gw.getContext(
                            target as RuntimeDomainTarget,
                            domainCall
                        ),
                })
            ),
            {
                target: 'runtime',
                path: '/app/v1/runtime/deployment',
                method: 'GET',
                scopes: ['identity'],
                subject: false,
                invoke: (gw, domainCall) => gw.getDeployment(domainCall),
            },
            {
                target: 'runtime',
                path: '/app/v1/runtime/config',
                method: 'GET',
                scopes: ['config.read'],
                subject: false,
                invoke: (gw, domainCall) => gw.getConfig(domainCall),
            },
            {
                target: 'runtime',
                path: '/app/v1/runtime/flags',
                method: 'GET',
                scopes: ['flags.read'],
                subject: true,
                invoke: (gw, domainCall) => gw.getFlags(domainCall),
            },
            {
                target: 'runtime',
                path: '/app/v1/runtime/flags/evaluate',
                method: 'POST',
                scopes: ['flags.read'],
                subject: true,
                invoke: (gw, domainCall) =>
                    gw.evaluateFlag(domainCall, evaluateInput),
            },
            {
                target: 'runtime',
                path: '/app/v1/runtime/policy',
                method: 'GET',
                scopes: [],
                subject: false,
                invoke: (gw, domainCall) => gw.getPolicy(domainCall),
            },
            {
                target: 'project',
                path: '/app/v1/project/environment',
                method: 'GET',
                scopes: ['identity'],
                subject: false,
                invoke: (gw, domainCall) =>
                    gw.getProjectEnvironment(domainCall),
            },
            {
                target: 'fleet',
                path: '/app/v1/fleet/node',
                method: 'GET',
                scopes: ['identity'],
                subject: false,
                invoke: (gw, domainCall) => gw.getFleetNode(domainCall),
            },
            {
                target: 'health',
                path: '/app/v1/health/service',
                method: 'GET',
                scopes: ['identity'],
                subject: false,
                invoke: (gw, domainCall) => gw.getHealthService(domainCall),
            },
            {
                target: 'identity',
                path: '/app/v1/identity/organization',
                method: 'GET',
                scopes: ['identity'],
                subject: false,
                invoke: (gw, domainCall) =>
                    gw.getIdentityOrganization(domainCall),
            },
        ]

        for (const [index, expectedCall] of expected.entries()) {
            const domainCall = call({
                requestId: `req_${String(index)}`,
                traceparent: TRACEPARENT,
                ...(expectedCall.subject ? { subjectId: 'subject-1' } : {}),
            })
            const result = await run(expectedCall.invoke(gateway, domainCall))
            expect(result).toBeDefined()
            if (expectedCall.path === '/app/v1/context') {
                expect(result).toMatchObject({
                    service: expectedCall.target,
                    audience: expectedCall.target,
                    requestId: domainCall.requestId,
                })
            }
        }

        expect(server.seen).toHaveLength(expected.length)
        for (const [index, expectedCall] of expected.entries()) {
            const seen = server.seen[index]
            expect(seen).toBeDefined()
            if (seen === undefined) continue
            expect(seen.method).toBe(expectedCall.method)
            expect(seen.path).toBe(expectedCall.path)

            const assertion = seen.headers[WORKLOAD_ASSERTION_HEADER]
            expect(typeof assertion).toBe('string')
            const verified = verifyWorkloadAssertion(
                String(assertion),
                SECRET,
                expectedCall.target,
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims).toMatchObject({
                    aud: expectedCall.target,
                    sub: workload.workloadId,
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    projectId: workload.projectId,
                    organizationId: ORG_ID,
                    environment: workload.environment,
                    environmentId: ENV_ID,
                    node: workload.node,
                    scopes: expectedCall.scopes,
                    requestId: `req_${String(index)}`,
                    traceparent: TRACEPARENT,
                })
            }
            expect(seen.headers['x-request-id']).toBe(`req_${String(index)}`)
            expect(seen.headers.traceparent).toBe(TRACEPARENT)
            if (expectedCall.subject) {
                expect(seen.headers[RUNTIME_SUBJECT_HEADER]).toBe('subject-1')
            } else {
                expect(seen.headers[RUNTIME_SUBJECT_HEADER]).toBeUndefined()
            }
            if (expectedCall.method === 'POST') {
                expect(JSON.parse(seen.body)).toEqual(evaluateInput)
                expect(seen.headers['content-type']).toBe('application/json')
            }
        }
    })

    it('fails closed without calling fetch when the platform secret or workload identity is missing', async () => {
        let fetches = 0
        const fetchImpl = () => {
            fetches += 1
            return Promise.resolve(new Response('{}', { status: 200 }))
        }
        const gateway = new RuntimeDomainGatewayImpl({
            origins: { runtime: 'http://127.0.0.1:1' },
            fetchImpl,
            now: () => FIXED_NOW_MS,
        })

        for (const state of [
            nodeStateWith(null),
            nodeStateWith({ platformSecret: null }),
            nodeStateWith({ platformSecret: '   ' }),
        ]) {
            const error = await runFailure(gateway.getConfig(call()), state)
            expectUnavailable(error, 'missing_platform_secret')
        }

        const missingOrg = {
            ...workload,
            organizationId: undefined,
        } as WorkloadPrincipal
        const missingEnv = {
            ...workload,
            environmentId: '',
        } as WorkloadPrincipal
        const missingEnvId = {
            ...workload,
            environmentId: undefined,
        } as WorkloadPrincipal
        for (const badWorkload of [missingOrg, missingEnv, missingEnvId]) {
            const error = await runFailure(
                gateway.getConfig(call({ workload: badWorkload }))
            )
            expectUnavailable(error, 'missing_workload_identity')
        }
        expect(fetches).toBe(0)
    })

    it('reads the default origin from the target environment variable and strips slashes', async () => {
        const server = await startServer(domainFixtureHandler)
        const previous = process.env.DEPLOYER_APP_ORIGIN_RUNTIME
        process.env.DEPLOYER_APP_ORIGIN_RUNTIME = `${server.origin}///`
        try {
            const gateway = new RuntimeDomainGatewayImpl({
                now: () => FIXED_NOW_MS,
            })
            await expect(run(gateway.getConfig(call()))).resolves.toEqual(
                configSnapshot
            )
            expect(server.seen[0]?.path).toBe('/app/v1/runtime/config')
        } finally {
            if (previous === undefined) {
                delete process.env.DEPLOYER_APP_ORIGIN_RUNTIME
            } else {
                process.env.DEPLOYER_APP_ORIGIN_RUNTIME = previous
            }
            await server.close()
        }
    })

    it('maps HTTP failures without leaking response bodies or secrets', async () => {
        const scenario = async (
            status: number,
            body: unknown
        ): Promise<unknown> => {
            const server = await startServer((_request, response) => {
                sendJson(response, status, body)
            })
            const gateway = gatewayFor(server)
            try {
                return await runFailure(gateway.getConfig(call()))
            } finally {
                await server.close()
            }
        }

        expectUnavailable(
            await scenario(503, { code: 'UNAVAILABLE', message: 'down' }),
            'domain_unavailable',
            503
        )
        const internalError = await scenario(500, {
            code: 'INTERNAL',
            message: 'SUPER_SECRET_MARKER_500',
            token: 'secret-token-in-body',
        })
        expectUnavailable(internalError, 'http_status', 500)
        expect(String(internalError)).not.toContain('SUPER_SECRET_MARKER_500')
        expect(String(internalError)).not.toContain('secret-token-in-body')

        for (const status of [401, 403]) {
            const rejected = await scenario(status, {
                code: status === 401 ? 'UNAUTHENTICATED' : 'PERMISSION_DENIED',
                message: 'LEAKED_SERVER_MESSAGE',
                token: 'LEAKED_TOKEN',
            })
            expectUnavailable(rejected, 'assertion_rejected', status)
            expect(String(rejected)).not.toContain('LEAKED_SERVER_MESSAGE')
            expect(String(rejected)).not.toContain('LEAKED_TOKEN')
        }

        const notFound = await scenario(404, {
            code: 'NOT_FOUND',
            message: 'LEAKED_NOT_FOUND_DETAIL',
        })
        expect(notFound).toBeInstanceOf(RuntimeDomainNotFoundError)
        expect((notFound as RuntimeDomainNotFoundError).code).toBe(
            'DOMAIN_NOT_FOUND'
        )
        expect((notFound as RuntimeDomainNotFoundError).target).toBe('runtime')
        expect(String(notFound)).not.toContain('LEAKED_NOT_FOUND_DETAIL')

        const cursorExpired = await scenario(412, {
            code: 'FAILED_PRECONDITION',
            reason: 'cursor_expired',
            message: 'LEAKED_CURSOR_DETAIL',
        })
        expect(cursorExpired).toBeInstanceOf(RuntimeDomainCursorExpiredError)
        expect((cursorExpired as RuntimeDomainCursorExpiredError).target).toBe(
            'runtime'
        )
        expect(String(cursorExpired)).not.toContain('LEAKED_CURSOR_DETAIL')

        const precondition = await scenario(412, {
            code: 'FAILED_PRECONDITION',
            reason: 'etag_mismatch',
        })
        expect(precondition).toBeInstanceOf(RuntimeDomainPreconditionError)
        expect((precondition as RuntimeDomainPreconditionError).target).toBe(
            'runtime'
        )
        expect((precondition as RuntimeDomainPreconditionError).reason).toBe(
            'etag_mismatch'
        )

        const invalidCursor = await scenario(400, {
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_cursor',
        })
        expect(invalidCursor).toBeInstanceOf(RuntimeDomainInvalidCursorError)
        expect((invalidCursor as RuntimeDomainInvalidCursorError).target).toBe(
            'runtime'
        )

        const notFoundByCode = await scenario(409, {
            code: 'NOT_FOUND',
        })
        expect(notFoundByCode).toBeInstanceOf(RuntimeDomainNotFoundError)

        const invalidArgument = await scenario(400, {
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_labels',
        })
        expect(invalidArgument).toBeInstanceOf(
            RuntimeDomainInvalidArgumentError
        )
        expect(
            (invalidArgument as RuntimeDomainInvalidArgumentError).reason
        ).toBe('invalid_labels')

        const tooLarge = await scenario(413, {
            code: 'RESOURCE_EXHAUSTED',
            reason: 'payload_too_large',
        })
        expect(tooLarge).toBeInstanceOf(RuntimeDomainPayloadTooLargeError)
        expect((tooLarge as RuntimeDomainPayloadTooLargeError).reason).toBe(
            'payload_too_large'
        )
        const tooLargeByCode = await scenario(400, {
            code: 'PAYLOAD_TOO_LARGE',
        })
        expect(tooLargeByCode).toBeInstanceOf(RuntimeDomainPayloadTooLargeError)

        const permissionDenied = await scenario(403, {
            code: 'PERMISSION_DENIED',
            reason: 'include_values_forbidden',
            message: 'LEAKED_SERVER_MESSAGE',
        })
        expect(permissionDenied).toBeInstanceOf(
            RuntimeDomainPermissionDeniedError
        )
        expect(
            (permissionDenied as RuntimeDomainPermissionDeniedError).target
        ).toBe('runtime')
        expect(
            (permissionDenied as RuntimeDomainPermissionDeniedError).reason
        ).toBe('include_values_forbidden')
        expect(String(permissionDenied)).not.toContain('LEAKED_SERVER_MESSAGE')

        const conflict = await scenario(409, {
            code: 'CONFLICT',
            reason: 'idempotency_conflict',
            message: 'LEAKED_SERVER_MESSAGE',
        })
        expect(conflict).toBeInstanceOf(RuntimeDomainConflictError)
        expect((conflict as RuntimeDomainConflictError).reason).toBe(
            'idempotency_conflict'
        )
        expect(String(conflict)).not.toContain('LEAKED_SERVER_MESSAGE')

        const exhausted = await scenario(429, {
            code: 'RESOURCE_EXHAUSTED',
            reason: 'branch_quota_exceeded',
            retryAfterMs: 1500,
            message: 'LEAKED_SERVER_MESSAGE',
        })
        expect(exhausted).toBeInstanceOf(RuntimeDomainResourceExhaustedError)
        expect((exhausted as RuntimeDomainResourceExhaustedError).reason).toBe(
            'branch_quota_exceeded'
        )
        expect(
            (exhausted as RuntimeDomainResourceExhaustedError).retryAfterMs
        ).toBe(1500)
        expect(String(exhausted)).not.toContain('LEAKED_SERVER_MESSAGE')

        const headerRetryServer = await startServer((_request, response) => {
            response.statusCode = 429
            response.setHeader('content-type', 'application/json')
            response.setHeader('retry-after', '2')
            response.end(
                JSON.stringify({
                    code: 'RESOURCE_EXHAUSTED',
                    reason: 'branch_quota_exceeded',
                })
            )
        })
        const headerRetry = await runFailure(
            gatewayFor(headerRetryServer).getDatabases(call())
        )
        expect(headerRetry).toBeInstanceOf(RuntimeDomainResourceExhaustedError)
        expect(
            (headerRetry as RuntimeDomainResourceExhaustedError).retryAfterMs
        ).toBe(2000)
        await headerRetryServer.close()
    })

    it('maps network failures, invalid responses and aborted or timed-out calls', async () => {
        const server = await startServer((_request, response) => {
            response.statusCode = 200
            response.end('{}')
        })
        const closedOrigin = server.origin
        await server.close()
        const closedGateway = new RuntimeDomainGatewayImpl({
            origins: { runtime: closedOrigin },
            now: () => FIXED_NOW_MS,
            timeoutMs: 1_000,
        })
        expectUnavailable(
            await runFailure(closedGateway.getConfig(call())),
            'network'
        )

        const invalidJsonServer = await startServer((_request, response) => {
            response.statusCode = 200
            response.setHeader('content-type', 'application/json')
            response.end('{not-json')
        })
        expectUnavailable(
            await runFailure(gatewayFor(invalidJsonServer).getConfig(call())),
            'invalid_response'
        )
        await invalidJsonServer.close()

        const invalidSchemaServer = await startServer((_request, response) => {
            sendJson(response, 200, { revision: 1 })
        })
        expectUnavailable(
            await runFailure(gatewayFor(invalidSchemaServer).getConfig(call())),
            'invalid_response'
        )
        await invalidSchemaServer.close()

        const hangingFetch = (
            _input: string | URL | Request,
            init?: RequestInit
        ) =>
            new Promise<Response>((_resolve, reject) => {
                const signal = init?.signal
                const fail = () => {
                    const reason = signal?.reason
                    reject(
                        reason instanceof Error
                            ? reason
                            : new DOMException('Aborted', 'AbortError')
                    )
                }
                if (signal?.aborted === true) fail()
                else signal?.addEventListener('abort', fail, { once: true })
            })

        const timedOutGateway = new RuntimeDomainGatewayImpl({
            origins: { runtime: 'http://127.0.0.1:1' },
            fetchImpl: hangingFetch,
            now: () => FIXED_NOW_MS,
            timeoutMs: 20,
        })
        expectUnavailable(
            await runFailure(timedOutGateway.getConfig(call())),
            'timeout'
        )

        const controller = new AbortController()
        controller.abort()
        const abortedGateway = new RuntimeDomainGatewayImpl({
            origins: { runtime: 'http://127.0.0.1:1' },
            fetchImpl: hangingFetch,
            now: () => FIXED_NOW_MS,
            timeoutMs: 1_000,
        })
        expectUnavailable(
            await runFailure(
                abortedGateway.getConfig(call({ signal: controller.signal }))
            ),
            'aborted'
        )
    })

    it('streams config watch SSE frames with cursors, stops on close and forwards query/headers', async () => {
        const event1: RuntimeConfigWatchEvent = {
            revision: 'rev_1',
            etag: 'etag_1',
            updatedAt: '2026-01-01T00:00:00.000Z',
            changedKeys: ['LOG_LEVEL'],
            env: { LOG_LEVEL: 'info' },
            settings: { logLevel: 'info' },
            redactedKeys: [],
        }
        const event2: RuntimeConfigWatchEvent = {
            revision: 'rev_2',
            etag: 'etag_2',
            updatedAt: '2026-01-01T00:00:01.000Z',
            changedKeys: ['FEATURE_MODE'],
            env: { FEATURE_MODE: 'fast' },
            settings: { featureMode: 'fast' },
            redactedKeys: [],
        }
        const pretty1 = JSON.stringify(event1, null, 2)
        const wire1 =
            `event: message\r\nid: cursor_1\r\n` +
            pretty1
                .split('\n')
                .map((line) => `data: ${line}`)
                .join('\r\n') +
            '\r\n\r\n'
        const wire2 = `event: message\rid: cursor_2\rdata: ${JSON.stringify(event2)}\r\r`
        const closeAndExtra =
            `event: close\r\n\r\n` +
            `event: message\nid: cursor_3\ndata: ${JSON.stringify(event1)}\n\n`

        const server = await startServer((_request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
                'cache-control': 'no-cache',
            })
            response.write(': heartbeat\r\n\r\n')
            response.write(wire1.slice(0, 12))
            setTimeout(() => {
                try {
                    response.write(wire1.slice(12))
                    response.write(wire2)
                    response.write(closeAndExtra)
                    response.end()
                } catch {
                    // Client may already have closed after the close frame.
                }
            }, 5)
        })
        const gateway = gatewayFor(server)
        const iterable = await run(gateway.watchConfig(call(), 'cursor_0'))
        const chunks: RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>[] = []
        for await (const chunk of iterable) chunks.push(chunk)

        expect(chunks).toEqual([
            { cursor: 'cursor_1', event: event1 },
            { cursor: 'cursor_2', event: event2 },
        ])
        const seen = server.seen[0]
        expect(seen).toBeDefined()
        if (seen === undefined) return
        expect(seen.path).toBe('/app/v1/runtime/config/watch')
        expect(
            new URL(seen.url, 'http://localhost').searchParams.get('after')
        ).toBe('cursor_0')
        expect(seen.headers.accept).toBe('text/event-stream')
        expect(seen.headers['x-request-id']).toBe(call().requestId)
        expect(seen.headers.traceparent).toBe(TRACEPARENT)
        expect(seen.headers[RUNTIME_SUBJECT_HEADER]).toBeUndefined()
        const verified = verifyWorkloadAssertion(
            String(seen.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.claims.scopes).toEqual(['config.read'])
        }
    })

    it('streams flag watch events with the subject header and encoded cursor', async () => {
        const flagEvent: RuntimeFlagWatchEvent = {
            version: 'flags_1',
            etag: 'flags_etag_1',
            generatedAt: '2026-01-01T00:00:00.000Z',
            subjectId: 'subject-1',
            changedKeys: ['checkout.new'],
            flags: [flagEntry],
        }
        const server = await startServer((_request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
            })
            response.end(
                `event: message\nid: flags_cursor_1\ndata: ${JSON.stringify(flagEvent)}\n\n` +
                    'event: close\n\n'
            )
        })
        const gateway = gatewayFor(server)
        const iterable = await run(
            gateway.watchFlags(call({ subjectId: 'subject-1' }), 'cur_0+next')
        )
        const chunks: RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>[] = []
        for await (const chunk of iterable) chunks.push(chunk)
        expect(chunks).toEqual([{ cursor: 'flags_cursor_1', event: flagEvent }])

        const seen = server.seen[0]
        expect(seen).toBeDefined()
        if (seen === undefined) return
        expect(seen.path).toBe('/app/v1/runtime/flags/watch')
        expect(
            new URL(seen.url, 'http://localhost').searchParams.get('after')
        ).toBe('cur_0+next')
        expect(seen.headers[RUNTIME_SUBJECT_HEADER]).toBe('subject-1')
        expect(seen.headers.accept).toBe('text/event-stream')
        const verified = verifyWorkloadAssertion(
            String(seen.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.claims.scopes).toEqual(['flags.read'])
        }
    })

    it('maps an initial expired watch cursor to CursorExpired and rejects missing-id frames', async () => {
        const expiredServer = await startServer((_request, response) => {
            sendJson(response, 412, {
                code: 'FAILED_PRECONDITION',
                reason: 'cursor_expired',
            })
        })
        const expired = await runFailure(
            gatewayFor(expiredServer).watchConfig(call(), 'old_cursor')
        )
        expect(expired).toBeInstanceOf(RuntimeDomainCursorExpiredError)
        expect((expired as RuntimeDomainCursorExpiredError).code).toBe(
            'CURSOR_EXPIRED'
        )
        await expiredServer.close()

        const event: RuntimeConfigWatchEvent = {
            revision: 'rev_1',
            etag: 'etag_1',
            updatedAt: '2026-01-01T00:00:00.000Z',
            changedKeys: [],
            env: {},
            settings: {},
            redactedKeys: [],
        }
        const missingIdServer = await startServer((_request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
            })
            response.end(`event: message\ndata: ${JSON.stringify(event)}\n\n`)
        })
        const iterable = await run(
            gatewayFor(missingIdServer).watchConfig(call())
        )
        await expect(
            (async () => {
                for await (const _chunk of iterable) {
                    // The frame must be rejected before yielding.
                }
            })()
        ).rejects.toMatchObject({
            code: 'DOMAIN_UNAVAILABLE',
            reason: 'invalid_stream_frame',
        })
    })

    it('aborts the request when the watch iterator is returned early', async () => {
        let resolveClosed: (() => void) | undefined
        const closed = new Promise<void>((resolve) => {
            resolveClosed = resolve
        })
        const event: RuntimeConfigWatchEvent = {
            revision: 'rev_1',
            etag: 'etag_1',
            updatedAt: '2026-01-01T00:00:00.000Z',
            changedKeys: [],
            env: {},
            settings: {},
            redactedKeys: [],
        }
        const server = await startServer((request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
            })
            response.write(
                `event: message\nid: cursor_1\ndata: ${JSON.stringify(event)}\n\n`
            )
            request.on('close', () => resolveClosed?.())
            response.on('close', () => resolveClosed?.())
        })
        const gateway = gatewayFor(server)
        const iterable = await run(gateway.watchConfig(call()))
        const iterator = iterable[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value).toEqual({
            cursor: 'cursor_1',
            event,
        })
        await iterator.return?.()
        const closedInTime = await Promise.race([
            closed.then(() => true),
            new Promise<boolean>((resolve) => {
                setTimeout(() => {
                    resolve(false)
                }, 1_000)
            }),
        ])
        expect(closedInTime).toBe(true)
    })

    it('routes storage, database and secret methods with paths, methods, scopes, query and bodies', async () => {
        const DB_ID = '00000000-0000-4000-8000-000000000201'
        const BRANCH_ID = '00000000-0000-4000-8000-000000000202'
        const generatedAt = '2026-01-01T00:00:00.000Z'
        const branch = {
            id: BRANCH_ID,
            sourceDatabaseId: DB_ID,
            name: 'preview',
            databaseName: 'app_preview',
            engine: 'postgres' as const,
            mode: 'live' as const,
            status: 'ready' as const,
            usable: true,
            expiresAt: null,
            createdBy: null,
            lastError: null,
            metadata: null,
            connection: null,
            createdAt: generatedAt,
            updatedAt: generatedAt,
        }
        const secretRef = {
            ref: 'DATABASE_URL',
            kind: 'environment_variable' as const,
            key: 'DATABASE_URL',
            name: 'Database URL',
            scope: 'service' as const,
            isSecret: true,
            secretVersion: 1,
            rotatedAt: null,
            updatedAt: generatedAt,
            readable: true,
            rotatable: true,
            refusal: null,
        }
        const lease = {
            id: '00000000-0000-4000-8000-000000000203',
            action: 'read' as const,
            status: 'active' as const,
            issuedAt: generatedAt,
            expiresAt: '2026-01-01T00:05:00.000Z',
            revokedAt: null,
            usedAt: null,
        }
        const server = await startServer((request, response, body) => {
            const path = new URL(request.url ?? '/', 'http://localhost')
                .pathname
            if (path === '/app/v1/runtime/storage/volumes') {
                sendJson(response, 200, {
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    environment: workload.environment,
                    storageType: 's3',
                    volumes: [],
                    objectStore: {
                        bucketId: 'bkt_1',
                        bucketName: 'bucket',
                        endpoint: 'https://s3.example.test',
                        region: 'us-east-1',
                        prefix: null,
                        forcePathStyle: true,
                    },
                    generatedAt,
                })
                return
            }
            if (
                path === '/app/v1/runtime/storage/presign/get' ||
                path === '/app/v1/runtime/storage/presign/put'
            ) {
                const parsed = JSON.parse(body) as {
                    readonly key: string
                    readonly expiresSeconds: number
                }
                sendJson(response, 200, {
                    url: `https://s3.example.test/bucket/${parsed.key}?sig=test`,
                    method: path.endsWith('/put') ? 'PUT' : 'GET',
                    key: parsed.key,
                    ttlSeconds: parsed.expiresSeconds,
                    expiresAt: '2026-01-01T00:05:00.000Z',
                })
                return
            }
            if (path === '/app/v1/runtime/storage/credentials/redeem') {
                const parsed = JSON.parse(body) as {
                    readonly ref: string
                    readonly ttlSeconds: number
                }
                sendJson(response, 200, {
                    leaseId: '00000000-0000-4000-8000-000000000204',
                    ref: parsed.ref,
                    status: 'active',
                    bucketId: 'bkt_1',
                    bucketName: 'bucket',
                    endpoint: 'https://s3.example.test',
                    region: 'us-east-1',
                    prefix: null,
                    forcePathStyle: true,
                    issuedAt: generatedAt,
                    expiresAt: '2026-01-01T00:15:00.000Z',
                    revokedPriorLeaseIds: [],
                    credentials: {
                        accessKeyId: 'AKIATEST',
                        secretAccessKey: 'secret-access-key',
                        sessionToken: 'secret-session-token',
                    },
                })
                return
            }
            if (path === '/app/v1/runtime/databases') {
                sendJson(response, 200, {
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    environment: workload.environment,
                    databases: [],
                    generatedAt,
                })
                return
            }
            if (path === '/app/v1/runtime/databases/connection-helper') {
                sendJson(response, 200, {
                    databaseId: DB_ID,
                    name: 'main',
                    engine: 'postgres',
                    credentialRef: 'ref_db',
                    source: 'managed_database_binding',
                    helper: {
                        engine: 'postgres',
                        host: 'db.internal',
                        port: 5432,
                        database: 'app',
                        username: 'app',
                        publicPort: null,
                        urlTemplate: 'postgres://app@db.internal:5432/app',
                        envSnippet:
                            'DATABASE_URL=postgres://app@db.internal:5432/app',
                        commands: [
                            {
                                id: 'psql',
                                label: 'psql',
                                command: 'psql "$DATABASE_URL"',
                            },
                        ],
                        note: 'No password is embedded.',
                    },
                    generatedAt,
                })
                return
            }
            if (path === '/app/v1/runtime/databases/rotate-credentials') {
                sendJson(response, 200, {
                    databaseId: DB_ID,
                    engine: 'postgres',
                    rotated: true,
                    operationId: null,
                    operationStatus: 'completed',
                    rotatedAt: generatedAt,
                })
                return
            }
            if (
                path === '/app/v1/runtime/databases/branches' &&
                request.method === 'GET'
            ) {
                sendJson(response, 200, {
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    sourceDatabaseId: DB_ID,
                    branches: [branch],
                    generatedAt,
                })
                return
            }
            if (
                path === '/app/v1/runtime/databases/branches' &&
                request.method === 'POST'
            ) {
                sendJson(response, 200, branch)
                return
            }
            if (
                path.startsWith('/app/v1/runtime/databases/branches/') &&
                request.method === 'DELETE'
            ) {
                sendJson(response, 200, {
                    deleted: true,
                    branchId: BRANCH_ID,
                    message: 'Branch deleted',
                })
                return
            }
            if (path === '/app/v1/runtime/secrets') {
                sendJson(response, 200, {
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    environment: workload.environment,
                    secrets: [secretRef],
                    generatedAt,
                })
                return
            }
            if (path === '/app/v1/runtime/secrets/read') {
                sendJson(response, 200, {
                    ref: 'DATABASE_URL',
                    kind: 'environment_variable',
                    value: 'super-secret-value',
                    lease,
                    revealedAt: generatedAt,
                })
                return
            }
            if (path === '/app/v1/runtime/secrets/rotate') {
                sendJson(response, 200, {
                    ref: 'DATABASE_URL',
                    kind: 'environment_variable',
                    rotated: true,
                    secretVersion: 2,
                    rotatedAt: generatedAt,
                    lease: { ...lease, action: 'rotate' },
                    revokedLeaseIds: [],
                })
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })
        const gateway = gatewayFor(server)
        const presignInput = { key: 'reports/a.txt', expiresSeconds: 120 }
        const redeemInput = { ref: 'bucket-a', ttlSeconds: 900 }
        const rotateInput = { databaseId: DB_ID }

        type ExpectedCall = {
            readonly path: string
            readonly method: 'GET' | 'POST' | 'DELETE'
            readonly scopes: readonly string[]
            readonly query?: Readonly<Record<string, string>>
            readonly body?: unknown
            readonly invoke: (
                gw: RuntimeDomainGatewayImpl,
                domainCall: RuntimeDomainCall
            ) => Effect.Effect<unknown, RuntimeDomainError, NodeState>
        }

        const expected: ExpectedCall[] = [
            {
                path: '/app/v1/runtime/storage/volumes',
                method: 'GET',
                scopes: ['storage.read'],
                invoke: (gw, call) => gw.getStorageVolumes(call),
            },
            {
                path: '/app/v1/runtime/storage/presign/get',
                method: 'POST',
                scopes: ['storage.read'],
                body: presignInput,
                invoke: (gw, call) => gw.presignStorageGet(call, presignInput),
            },
            {
                path: '/app/v1/runtime/storage/presign/put',
                method: 'POST',
                scopes: ['storage.write'],
                body: presignInput,
                invoke: (gw, call) => gw.presignStoragePut(call, presignInput),
            },
            {
                path: '/app/v1/runtime/storage/credentials/redeem',
                method: 'POST',
                scopes: ['storage.write'],
                body: redeemInput,
                invoke: (gw, call) =>
                    gw.redeemStorageCredential(call, redeemInput),
            },
            {
                path: '/app/v1/runtime/databases',
                method: 'GET',
                scopes: ['database.read'],
                invoke: (gw, call) => gw.getDatabases(call),
            },
            {
                path: '/app/v1/runtime/databases/connection-helper',
                method: 'GET',
                scopes: ['database.read'],
                query: { databaseId: DB_ID },
                invoke: (gw, call) =>
                    gw.getDatabaseConnectionHelper(call, {
                        databaseId: DB_ID,
                    }),
            },
            {
                path: '/app/v1/runtime/databases/rotate-credentials',
                method: 'POST',
                scopes: ['database.write'],
                body: rotateInput,
                invoke: (gw, call) =>
                    gw.rotateDatabaseCredentials(call, rotateInput),
            },
            {
                path: '/app/v1/runtime/databases/branches',
                method: 'GET',
                scopes: ['database.read'],
                query: {
                    sourceDatabaseId: DB_ID,
                    status: 'ready',
                    limit: '25',
                },
                invoke: (gw, call) =>
                    gw.listDatabaseBranches(call, {
                        sourceDatabaseId: DB_ID,
                        status: 'ready',
                        limit: 25,
                    }),
            },
            {
                path: '/app/v1/runtime/databases/branches',
                method: 'POST',
                scopes: ['database.write'],
                body: { name: 'preview', mode: 'live' },
                invoke: (gw, call) =>
                    gw.createDatabaseBranch(call, {
                        name: 'preview',
                        mode: 'live',
                    }),
            },
            {
                path: `/app/v1/runtime/databases/branches/${BRANCH_ID}`,
                method: 'DELETE',
                scopes: ['database.write'],
                invoke: (gw, call) => gw.deleteDatabaseBranch(call, BRANCH_ID),
            },
            {
                path: '/app/v1/runtime/secrets',
                method: 'GET',
                scopes: ['secrets.metadata'],
                query: { includeValues: 'true' },
                invoke: (gw, call) =>
                    gw.getSecrets(call, { includeValues: true }),
            },
            {
                path: '/app/v1/runtime/secrets/read',
                method: 'POST',
                scopes: ['secrets.read'],
                body: { ref: 'DATABASE_URL' },
                invoke: (gw, call) =>
                    gw.readSecret(call, { ref: 'DATABASE_URL' }),
            },
            {
                path: '/app/v1/runtime/secrets/rotate',
                method: 'POST',
                scopes: ['secrets.rotate'],
                body: { ref: 'DATABASE_URL' },
                invoke: (gw, call) =>
                    gw.rotateSecret(call, { ref: 'DATABASE_URL' }),
            },
        ]

        // Cover encoding of a branch id with reserved characters separately.
        const encodedBranchId = 'branch/with space'
        const encodedResult = await run(
            gateway.deleteDatabaseBranch(call(), encodedBranchId)
        )
        expect(encodedResult.deleted).toBe(true)
        const encodedSeen = server.seen.at(-1)
        expect(encodedSeen?.path).toBe(
            `/app/v1/runtime/databases/branches/${encodeURIComponent(encodedBranchId)}`
        )
        server.seen.pop()

        for (const [index, expectedCall] of expected.entries()) {
            const domainCall = call({ requestId: `new_req_${String(index)}` })
            const result = await run(expectedCall.invoke(gateway, domainCall))
            expect(result).toBeDefined()
        }

        expect(server.seen).toHaveLength(expected.length)
        for (const [index, expectedCall] of expected.entries()) {
            const seen = server.seen[index]
            expect(seen).toBeDefined()
            if (seen === undefined) continue
            expect(seen.method).toBe(expectedCall.method)
            expect(seen.path).toBe(expectedCall.path)
            const search = new URL(seen.url, 'http://localhost').searchParams
            for (const [key, value] of Object.entries(
                expectedCall.query ?? {}
            )) {
                expect(search.get(key)).toBe(value)
            }
            if (expectedCall.method === 'DELETE') {
                expect(seen.body).toBe('')
                expect(seen.headers['content-type']).toBeUndefined()
            }
            if (expectedCall.method === 'POST') {
                expect(JSON.parse(seen.body)).toEqual(expectedCall.body)
                expect(seen.headers['content-type']).toBe('application/json')
            }
            const assertion = seen.headers[WORKLOAD_ASSERTION_HEADER]
            expect(typeof assertion).toBe('string')
            const verified = verifyWorkloadAssertion(
                String(assertion),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(expectedCall.scopes)
            }
        }
    })

    it('routes generic requestDomainJson calls with signed scopes, query, body and schema parsing', async () => {
        const server = await startServer((request, response, body) => {
            const path = new URL(request.url ?? '/', 'http://localhost')
                .pathname
            if (path === '/app/v1/runtime/custom') {
                sendJson(response, 200, configSnapshot)
                return
            }
            if (path === '/app/v1/runtime/custom/post') {
                sendJson(response, 200, {
                    ...configSnapshot,
                    settings: JSON.parse(body) as Record<string, unknown>,
                })
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })
        const gateway = gatewayFor(server)

        const getResult = await run(
            gateway.requestDomainJson(call(), 'runtime', {
                path: '/app/v1/runtime/custom',
                scopes: ['config.read'],
                schema: domainAppConfigSchema,
                query: {
                    include: 'env',
                    limit: 2,
                    enabled: true,
                    skip: undefined,
                },
            })
        )
        expect(getResult).toEqual(configSnapshot)

        const postResult = await run(
            gateway.requestDomainJson(
                call({ requestId: 'req_post' }),
                'runtime',
                {
                    path: '/app/v1/runtime/custom/post',
                    method: 'POST',
                    scopes: ['config.read', 'identity'],
                    schema: domainAppConfigSchema,
                    body: { logLevel: 'debug' },
                }
            )
        )
        expect(postResult.settings).toEqual({ logLevel: 'debug' })

        expect(server.seen).toHaveLength(2)
        const getSeen = server.seen[0]
        expect(getSeen?.method).toBe('GET')
        expect(getSeen?.path).toBe('/app/v1/runtime/custom')
        const getSearch = new URL(getSeen?.url ?? '/', 'http://localhost')
            .searchParams
        expect(getSearch.get('include')).toBe('env')
        expect(getSearch.get('limit')).toBe('2')
        expect(getSearch.get('enabled')).toBe('true')
        expect(getSearch.has('skip')).toBe(false)

        const postSeen = server.seen[1]
        expect(postSeen?.method).toBe('POST')
        expect(postSeen?.path).toBe('/app/v1/runtime/custom/post')
        expect(JSON.parse(postSeen?.body ?? '')).toEqual({
            logLevel: 'debug',
        })
        expect(postSeen?.headers['x-request-id']).toBe('req_post')

        for (const [index, scopes] of [
            ['config.read'],
            ['config.read', 'identity'],
        ].entries()) {
            const seen = server.seen[index]
            const verified = verifyWorkloadAssertion(
                String(seen?.headers[WORKLOAD_ASSERTION_HEADER]),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(scopes)
            }
        }
    })

    it('forwards idempotency-key for POST/DELETE mutations and omits it when null', async () => {
        const server = await startServer((request, response) => {
            const path = new URL(request.url ?? '/', 'http://localhost')
                .pathname
            if (path === '/app/v1/runtime/idempotent') {
                sendJson(response, 200, configSnapshot)
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })
        const gateway = gatewayFor(server)
        for (const method of ['POST', 'DELETE'] as const) {
            await run(
                gateway.requestDomainJson(
                    call({
                        requestId: `req_${method}`,
                        idempotencyKey: 'idem-header-1',
                    }),
                    'runtime',
                    {
                        path: '/app/v1/runtime/idempotent',
                        method,
                        scopes: ['config.read'],
                        schema: domainAppConfigSchema,
                        ...(method === 'POST' ? { body: { ok: true } } : {}),
                    }
                )
            )
        }
        expect(server.seen).toHaveLength(2)
        expect(server.seen[0]?.headers['idempotency-key']).toBe('idem-header-1')
        expect(server.seen[1]?.headers['idempotency-key']).toBe('idem-header-1')
        await run(
            gateway.requestDomainJson(
                call({ requestId: 'req_no_key', idempotencyKey: null }),
                'runtime',
                {
                    path: '/app/v1/runtime/idempotent',
                    method: 'POST',
                    scopes: ['config.read'],
                    schema: domainAppConfigSchema,
                    body: { ok: true },
                }
            )
        )
        await run(
            gateway.requestDomainJson(
                call({ requestId: 'req_no_key_field' }),
                'runtime',
                {
                    path: '/app/v1/runtime/idempotent',
                    method: 'DELETE',
                    scopes: ['config.read'],
                    schema: domainAppConfigSchema,
                }
            )
        )
        expect(server.seen[2]?.headers['idempotency-key']).toBeUndefined()
        expect(server.seen[3]?.headers['idempotency-key']).toBeUndefined()
    })

    it('exposes the gateway as a Context service', async () => {
        const server = await startServer(domainFixtureHandler)
        const gateway = gatewayFor(server)
        const snapshot = await Effect.runPromise(
            Effect.gen(function* () {
                const service = yield* RuntimeDomainGateway
                return yield* service.getConfig(call())
            }).pipe(
                Effect.provideService(RuntimeDomainGateway, gateway),
                Effect.provideService(NodeState, nodeStateWith())
            )
        )
        expect(snapshot).toEqual(configSnapshot)
    })

    it('routes G04 process, job, schedule and event methods with scopes, params, query and bodies', async () => {
        const PROCESS_ID = '00000000-0000-4000-8000-000000000401'
        const TASK_ID = '00000000-0000-4000-8000-000000000402'
        const JOB_ID = '00000000-0000-4000-8000-000000000403'
        const SCHEDULE_ID = '00000000-0000-4000-8000-000000000404'
        const RUN_ID = '00000000-0000-4000-8000-000000000405'
        const generatedAt = '2026-01-01T00:00:00.000Z'
        const image = `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`
        const process = {
            id: PROCESS_ID,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            workloadId: workload.workloadId,
            nodeId: workload.node,
            name: 'job-runner',
            image,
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
            logConfig: {
                driver: 'json-file',
                maxSize: '10m',
                maxFile: 3,
            },
            ownershipLabels: { 'deployer.process': 'job-runner' },
            createdAt: generatedAt,
            updatedAt: generatedAt,
            expiresAt: null,
            stoppedAt: null,
            lastError: null,
        }
        const processList = {
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            processes: [process],
            quota: {
                maxChildren: 4,
                createRateLimitPerMinute: 10,
                killSwitch: false,
                execEnabled: true,
                execRequiresApproval: false,
            },
            generatedAt,
        }
        const processExec = {
            execId: '00000000-0000-4000-8000-000000000406',
            processId: PROCESS_ID,
            exitCode: 0,
            output: 'ok',
            outputTruncated: false,
            timedOut: false,
            durationMs: 12,
            commandDigest: 'sha256:digest',
            auditId: null,
            executedAt: generatedAt,
        }
        const processTask = {
            taskId: TASK_ID,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            image,
            imageDigest: `sha256:${'a'.repeat(64)}`,
            commandDigest: 'sha256:digest',
            status: 'succeeded',
            exitCode: 0,
            output: 'ok',
            outputTruncated: false,
            timedOut: false,
            timeoutMs: 10000,
            ttlSeconds: 600,
            maxOutputBytes: 65536,
            startedAt: generatedAt,
            finishedAt: generatedAt,
            createdAt: generatedAt,
            expiresAt: null,
            error: null,
        }
        const job = {
            id: JOB_ID,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            workloadId: workload.workloadId,
            name: 'job-1',
            status: 'queued',
            payload: {},
            attempts: 0,
            maxAttempts: 3,
            timeoutMs: 30000,
            ttlSeconds: 3600,
            runAt: generatedAt,
            expiresAt: generatedAt,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: null,
            error: null,
            completedAt: null,
            cancelledAt: null,
            createdAt: generatedAt,
            updatedAt: generatedAt,
        }
        const jobsList = {
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            jobs: [job],
            nextCursor: null,
            truncated: false,
            generatedAt,
        }
        const schedule = {
            id: SCHEDULE_ID,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            workloadId: workload.workloadId,
            name: 'nightly',
            description: null,
            kind: 'cron',
            expression: '0 0 * * *',
            timezone: null,
            overlap: 'skip',
            command: [],
            placement: 'docker',
            enabled: true,
            rowVersion: 1,
            pausedAt: null,
            lastRunAt: null,
            nextRunAt: null,
            runCount: 0,
            createdAt: generatedAt,
            updatedAt: generatedAt,
        }
        const scheduleList = {
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            schedules: [schedule],
            generatedAt,
        }
        const scheduleRun = {
            id: RUN_ID,
            scheduleId: SCHEDULE_ID,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            trigger: 'manual',
            actorType: 'workload',
            actorId: null,
            status: 'enqueued',
            jobId: null,
            scheduledFor: null,
            startedAt: null,
            finishedAt: null,
            error: null,
            createdAt: generatedAt,
            updatedAt: generatedAt,
        }
        const scheduleRuns = {
            scheduleId: SCHEDULE_ID,
            runs: [scheduleRun],
            nextCursor: null,
            truncated: false,
            generatedAt,
        }
        const eventPublish = {
            eventId: 'evt-1',
            type: 'app.deploy.started',
            category: 'custom',
            accepted: true,
            replayed: false,
            publishedAt: generatedAt,
        }

        const server = await startServer((request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const path = url.pathname
            const method = request.method ?? 'GET'
            if (path === '/app/v1/runtime/processes') {
                sendJson(
                    response,
                    200,
                    method === 'POST' ? process : processList
                )
                return
            }
            if (path === `/app/v1/runtime/processes/${PROCESS_ID}`) {
                sendJson(response, 200, process)
                return
            }
            if (
                path === `/app/v1/runtime/processes/${PROCESS_ID}/stop` ||
                path === `/app/v1/runtime/processes/${PROCESS_ID}/restart`
            ) {
                sendJson(response, 200, process)
                return
            }
            if (path === '/app/v1/runtime/processes/exec') {
                sendJson(response, 200, processExec)
                return
            }
            if (path === '/app/v1/runtime/processes/tasks') {
                sendJson(response, 200, processTask)
                return
            }
            if (path === `/app/v1/runtime/processes/tasks/${TASK_ID}`) {
                sendJson(response, 200, processTask)
                return
            }
            if (path === '/app/v1/runtime/jobs') {
                sendJson(response, 200, method === 'POST' ? job : jobsList)
                return
            }
            if (path === `/app/v1/runtime/jobs/${JOB_ID}/await`) {
                sendJson(response, 200, job)
                return
            }
            if (path === `/app/v1/runtime/jobs/${JOB_ID}`) {
                sendJson(response, 200, job)
                return
            }
            if (path === '/app/v1/runtime/schedules') {
                sendJson(
                    response,
                    200,
                    method === 'POST' ? schedule : scheduleList
                )
                return
            }
            if (path === `/app/v1/runtime/schedules/${SCHEDULE_ID}/update`) {
                sendJson(response, 200, schedule)
                return
            }
            if (
                path === `/app/v1/runtime/schedules/${SCHEDULE_ID}/pause` ||
                path === `/app/v1/runtime/schedules/${SCHEDULE_ID}/resume`
            ) {
                sendJson(response, 200, schedule)
                return
            }
            if (path === `/app/v1/runtime/schedules/${SCHEDULE_ID}/run-now`) {
                sendJson(response, 200, scheduleRun)
                return
            }
            if (path === `/app/v1/runtime/schedules/${SCHEDULE_ID}/runs`) {
                sendJson(response, 200, scheduleRuns)
                return
            }
            if (
                path ===
                `/app/v1/runtime/schedules/${SCHEDULE_ID}/runs/${RUN_ID}`
            ) {
                sendJson(response, 200, scheduleRun)
                return
            }
            if (path === `/app/v1/runtime/schedules/${SCHEDULE_ID}`) {
                sendJson(response, 200, schedule)
                return
            }
            if (path === '/app/v1/runtime/events') {
                sendJson(response, 200, eventPublish)
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })
        const gateway = gatewayFor(server)
        const processCreateInput = {
            image,
            command: ['true'],
            ttlSeconds: 3600,
        }
        const processExecInput = {
            processId: PROCESS_ID,
            command: ['id'],
            timeoutMs: 10000,
            maxOutputBytes: 65536,
        }
        const processTaskInput = {
            command: ['id'],
            timeoutMs: 10000,
            ttlSeconds: 600,
            maxOutputBytes: 65536,
        }
        const jobCreateInput = {
            name: 'job-1',
            payload: {},
            maxAttempts: 3,
            timeoutMs: 30000,
            ttlSeconds: 3600,
        }
        const scheduleCreateInput = {
            name: 'nightly',
            kind: 'cron' as const,
            expression: '0 0 * * *',
            overlap: 'skip' as const,
            command: [],
            placement: 'docker' as const,
        }
        const scheduleUpdateInput = {
            expression: '0 1 * * *',
            rowVersion: 2,
        }
        const eventPublishInput = {
            eventId: 'evt-1',
            type: 'app.deploy.started',
            category: 'custom' as const,
            payload: {},
        }

        type ExpectedCall = {
            readonly path: string
            readonly method: 'GET' | 'POST' | 'DELETE'
            readonly scopes: readonly string[]
            readonly query?: Readonly<Record<string, string>>
            readonly body?: unknown
            readonly noBody?: boolean
            readonly invoke: (
                gw: RuntimeDomainGatewayImpl,
                domainCall: RuntimeDomainCall
            ) => Effect.Effect<unknown, RuntimeDomainError, NodeState>
        }

        const expected: ExpectedCall[] = [
            {
                path: '/app/v1/runtime/processes',
                method: 'GET',
                scopes: ['processes.read'],
                invoke: (gw, domainCall) => gw.listProcesses(domainCall),
            },
            {
                path: `/app/v1/runtime/processes/${PROCESS_ID}`,
                method: 'GET',
                scopes: ['processes.read'],
                invoke: (gw, domainCall) =>
                    gw.getProcess(domainCall, PROCESS_ID),
            },
            {
                path: '/app/v1/runtime/processes',
                method: 'POST',
                scopes: ['processes.write'],
                body: processCreateInput,
                invoke: (gw, domainCall) =>
                    gw.createProcess(domainCall, {
                        ...processCreateInput,
                        image,
                        command: ['true'],
                    }),
            },
            {
                path: `/app/v1/runtime/processes/${PROCESS_ID}/stop`,
                method: 'POST',
                scopes: ['processes.write'],
                noBody: true,
                invoke: (gw, domainCall) =>
                    gw.stopProcess(domainCall, PROCESS_ID),
            },
            {
                path: `/app/v1/runtime/processes/${PROCESS_ID}/restart`,
                method: 'POST',
                scopes: ['processes.write'],
                noBody: true,
                invoke: (gw, domainCall) =>
                    gw.restartProcess(domainCall, PROCESS_ID),
            },
            {
                path: '/app/v1/runtime/processes/exec',
                method: 'POST',
                scopes: ['processes.exec'],
                body: processExecInput,
                invoke: (gw, domainCall) =>
                    gw.execProcess(domainCall, processExecInput),
            },
            {
                path: '/app/v1/runtime/processes/tasks',
                method: 'POST',
                scopes: ['processes.write'],
                body: processTaskInput,
                invoke: (gw, domainCall) =>
                    gw.runProcessTask(domainCall, processTaskInput),
            },
            {
                path: `/app/v1/runtime/processes/tasks/${TASK_ID}`,
                method: 'GET',
                scopes: ['processes.read'],
                invoke: (gw, domainCall) =>
                    gw.getProcessTask(domainCall, TASK_ID),
            },
            {
                path: '/app/v1/runtime/jobs',
                method: 'GET',
                scopes: ['jobs.read'],
                query: { status: 'queued', limit: '25', cursor: 'cur-1' },
                invoke: (gw, domainCall) =>
                    gw.listJobs(domainCall, {
                        status: 'queued',
                        limit: 25,
                        cursor: 'cur-1',
                    }),
            },
            {
                path: `/app/v1/runtime/jobs/${JOB_ID}`,
                method: 'GET',
                scopes: ['jobs.read'],
                invoke: (gw, domainCall) => gw.getJob(domainCall, JOB_ID),
            },
            {
                path: '/app/v1/runtime/jobs',
                method: 'POST',
                scopes: ['jobs.write'],
                body: jobCreateInput,
                invoke: (gw, domainCall) =>
                    gw.createJob(domainCall, jobCreateInput),
            },
            {
                path: `/app/v1/runtime/jobs/${JOB_ID}/await`,
                method: 'POST',
                scopes: ['jobs.read'],
                body: { timeoutMs: 5000 },
                invoke: (gw, domainCall) =>
                    gw.awaitJob(domainCall, JOB_ID, { timeoutMs: 5000 }),
            },
            {
                path: `/app/v1/runtime/jobs/${JOB_ID}`,
                method: 'DELETE',
                scopes: ['jobs.write'],
                noBody: true,
                invoke: (gw, domainCall) => gw.cancelJob(domainCall, JOB_ID),
            },
            {
                path: '/app/v1/runtime/schedules',
                method: 'GET',
                scopes: ['schedules.read'],
                invoke: (gw, domainCall) => gw.listSchedules(domainCall),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}`,
                method: 'GET',
                scopes: ['schedules.read'],
                invoke: (gw, domainCall) =>
                    gw.getSchedule(domainCall, SCHEDULE_ID),
            },
            {
                path: '/app/v1/runtime/schedules',
                method: 'POST',
                scopes: ['schedules.manage'],
                body: scheduleCreateInput,
                invoke: (gw, domainCall) =>
                    gw.createSchedule(domainCall, scheduleCreateInput),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/update`,
                method: 'POST',
                scopes: ['schedules.manage'],
                body: scheduleUpdateInput,
                invoke: (gw, domainCall) =>
                    gw.updateSchedule(
                        domainCall,
                        SCHEDULE_ID,
                        scheduleUpdateInput
                    ),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}`,
                method: 'DELETE',
                scopes: ['schedules.manage'],
                noBody: true,
                invoke: (gw, domainCall) =>
                    gw.deleteSchedule(domainCall, SCHEDULE_ID),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/pause`,
                method: 'POST',
                scopes: ['schedules.manage'],
                body: { rowVersion: 1 },
                invoke: (gw, domainCall) =>
                    gw.pauseSchedule(domainCall, SCHEDULE_ID, {
                        rowVersion: 1,
                    }),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/resume`,
                method: 'POST',
                scopes: ['schedules.manage'],
                body: { rowVersion: 1 },
                invoke: (gw, domainCall) =>
                    gw.resumeSchedule(domainCall, SCHEDULE_ID, {
                        rowVersion: 1,
                    }),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/run-now`,
                method: 'POST',
                scopes: ['schedules.manage'],
                body: { rowVersion: 1 },
                invoke: (gw, domainCall) =>
                    gw.runNowSchedule(domainCall, SCHEDULE_ID, {
                        rowVersion: 1,
                    }),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/runs`,
                method: 'GET',
                scopes: ['schedules.read'],
                query: { limit: '10', cursor: 'run-cur' },
                invoke: (gw, domainCall) =>
                    gw.listScheduleRuns(domainCall, SCHEDULE_ID, {
                        limit: 10,
                        cursor: 'run-cur',
                    }),
            },
            {
                path: `/app/v1/runtime/schedules/${SCHEDULE_ID}/runs/${RUN_ID}`,
                method: 'GET',
                scopes: ['schedules.read'],
                invoke: (gw, domainCall) =>
                    gw.getScheduleRun(domainCall, SCHEDULE_ID, RUN_ID),
            },
            {
                path: '/app/v1/runtime/events',
                method: 'POST',
                scopes: ['events.publish'],
                body: eventPublishInput,
                invoke: (gw, domainCall) =>
                    gw.publishEvent(domainCall, eventPublishInput),
            },
        ]

        for (const [index, expectedCall] of expected.entries()) {
            const domainCall = call({
                requestId: `g04_req_${String(index)}`,
            })
            const result = await run(expectedCall.invoke(gateway, domainCall))
            expect(result).toBeDefined()
        }

        expect(server.seen).toHaveLength(expected.length)
        for (const [index, expectedCall] of expected.entries()) {
            const seen = server.seen[index]
            expect(seen).toBeDefined()
            if (seen === undefined) continue
            expect(seen.method).toBe(expectedCall.method)
            expect(seen.path).toBe(expectedCall.path)
            const search = new URL(seen.url, 'http://localhost').searchParams
            for (const [key, value] of Object.entries(
                expectedCall.query ?? {}
            )) {
                expect(search.get(key)).toBe(value)
            }
            if (expectedCall.noBody === true) {
                expect(seen.body).toBe('')
                expect(seen.headers['content-type']).toBeUndefined()
            } else if (expectedCall.method === 'POST') {
                expect(JSON.parse(seen.body)).toEqual(expectedCall.body)
                expect(seen.headers['content-type']).toBe('application/json')
            }
            const assertion = seen.headers[WORKLOAD_ASSERTION_HEADER]
            expect(typeof assertion).toBe('string')
            const verified = verifyWorkloadAssertion(
                String(assertion),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(expectedCall.scopes)
            }
        }
    })

    it('routes process policy, start and signal with scopes, bodies and typed error details', async () => {
        const processId = '00000000-0000-4000-8000-000000000401'
        const process = {
            id: processId,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            workloadId: workload.workloadId,
            nodeId: workload.node,
            name: 'job-runner',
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
            logConfig: { driver: 'json-file', maxSize: '10m', maxFile: 3 },
            ownershipLabels: { 'deployer.process': 'job-runner' },
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            expiresAt: null,
            stoppedAt: null,
            lastError: null,
        }
        const policy = {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1000000000,
            maxMemoryBytes: 536870912,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            revision: 1,
        }
        const server = await startServer((request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const path = url.pathname
            const method = request.method ?? 'GET'
            if (path === '/app/v1/runtime/processes/policy') {
                sendJson(
                    response,
                    200,
                    method === 'POST' ? { ...policy, revision: 2 } : policy
                )
                return
            }
            if (
                path === `/app/v1/runtime/processes/${processId}/start` ||
                path === `/app/v1/runtime/processes/${processId}/signal`
            ) {
                sendJson(response, 200, process)
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })
        const gateway = gatewayFor(server)
        const updateInput = { maxChildren: 4, revision: 1 }
        const signalInput = { signal: 'SIGTERM' as const }
        const expected: readonly {
            readonly path: string
            readonly method: string
            readonly scopes: readonly string[]
            readonly body?: unknown
            readonly invoke: (
                gw: RuntimeDomainGatewayImpl
            ) => Effect.Effect<unknown, RuntimeDomainError, NodeState>
        }[] = [
            {
                path: '/app/v1/runtime/processes/policy',
                method: 'GET',
                scopes: ['processes.read'],
                invoke: (gw: RuntimeDomainGatewayImpl) =>
                    gw.getProcessPolicy(call()),
            },
            {
                path: '/app/v1/runtime/processes/policy',
                method: 'POST',
                scopes: ['processes.write'],
                body: updateInput,
                invoke: (gw: RuntimeDomainGatewayImpl) =>
                    gw.updateProcessPolicy(call(), updateInput),
            },
            {
                path: `/app/v1/runtime/processes/${processId}/start`,
                method: 'POST',
                scopes: ['processes.write'],
                invoke: (gw: RuntimeDomainGatewayImpl) =>
                    gw.startProcess(call(), processId),
            },
            {
                path: `/app/v1/runtime/processes/${processId}/signal`,
                method: 'POST',
                scopes: ['processes.write'],
                body: signalInput,
                invoke: (gw: RuntimeDomainGatewayImpl) =>
                    gw.signalProcess(call(), processId, signalInput),
            },
        ]
        for (const expectedCall of expected) {
            await run(expectedCall.invoke(gateway))
        }
        expect(server.seen).toHaveLength(expected.length)
        for (const [index, expectedCall] of expected.entries()) {
            const seen = server.seen[index]
            expect(seen?.method).toBe(expectedCall.method)
            expect(seen?.path).toBe(expectedCall.path)
            if (expectedCall.method === 'POST' && 'body' in expectedCall) {
                expect(JSON.parse(seen?.body ?? 'null')).toEqual(
                    expectedCall.body
                )
            }
            const verified = verifyWorkloadAssertion(
                String(seen?.headers[WORKLOAD_ASSERTION_HEADER]),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(expectedCall.scopes)
            }
        }
        await server.close()

        const refusalServer = await startServer((_request, response) => {
            sendJson(response, 412, {
                code: 'FAILED_PRECONDITION',
                message: 'weakening forbidden',
                data: {
                    details: {
                        reason: 'hardening_policy_weakening_forbidden',
                        field: 'privileged',
                        dependency: 'process-policy',
                        manualPath:
                            'Operator → Runtime → workload process policy',
                    },
                },
            })
        })
        const refusal = await runFailure(
            gatewayFor(refusalServer).updateProcessPolicy(call(), {
                privileged: true,
            })
        )
        expect(refusal).toBeInstanceOf(RuntimeDomainPreconditionError)
        expect((refusal as RuntimeDomainPreconditionError).reason).toBe(
            'hardening_policy_weakening_forbidden'
        )
        expect(
            (refusal as RuntimeDomainPreconditionError).details
        ).toMatchObject({
            field: 'privileged',
            dependency: 'process-policy',
        })
        await refusalServer.close()

        const unavailableServer = await startServer((_request, response) => {
            sendJson(response, 503, {
                code: 'UNAVAILABLE',
                message: 'engine down',
                reason: 'process_engine_unavailable',
                details: {
                    dependency: 'process-engine',
                    manualPath: 'Operator → Runtime → process engine',
                },
            })
        })
        const unavailable = await runFailure(
            gatewayFor(unavailableServer).startProcess(call(), processId)
        )
        expect(unavailable).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((unavailable as RuntimeDomainUnavailableError).reason).toBe(
            'process_engine_unavailable'
        )
        expect(
            (unavailable as RuntimeDomainUnavailableError).details
        ).toMatchObject({
            dependency: 'process-engine',
        })
        await unavailableServer.close()
    })

    it('streams process logs SSE with encoded path params, query and cursor frames', async () => {
        const processId = 'proc/with space'
        const line = {
            id: 'line-1',
            processId: '00000000-0000-4000-8000-000000000401',
            at: '2026-01-01T00:00:00.000Z',
            stream: 'stdout',
            level: 'info',
            message: 'hello',
        }
        const server = await startServer((_request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
            })
            response.end(
                `event: message\nid: ${line.id}\ndata: ${JSON.stringify(line)}\n\n` +
                    'event: close\n\n'
            )
        })
        const iterable = await run(
            gatewayFor(server).watchProcessLogs(call(), processId, {
                after: 'line-0',
                tail: 5,
                limit: 10,
            })
        )
        const chunks: RuntimeDomainWatchChunk<RuntimeProcessLogLine>[] = []
        for await (const chunk of iterable) chunks.push(chunk)
        expect(chunks).toEqual([{ cursor: line.id, event: line }])

        const seen = server.seen[0]
        expect(seen).toBeDefined()
        if (seen === undefined) return
        expect(seen.path).toBe(
            `/app/v1/runtime/processes/${encodeURIComponent(processId)}/logs`
        )
        const search = new URL(seen.url, 'http://localhost').searchParams
        expect(search.get('after')).toBe('line-0')
        expect(search.get('tail')).toBe('5')
        expect(search.get('limit')).toBe('10')
        expect(seen.headers.accept).toBe('text/event-stream')
        const verified = verifyWorkloadAssertion(
            String(seen.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.claims.scopes).toEqual(['processes.read'])
        }
    })

    it('streams lifecycle events SSE with after/tail/category query and cursor frames', async () => {
        const event = {
            eventId: 'evt-1',
            sequence: '42',
            type: 'app.lifecycle.started',
            category: 'lifecycle',
            source: 'publish',
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
            payload: {},
            publishedAt: '2026-01-01T00:00:00.000Z',
        }
        const server = await startServer((_request, response) => {
            response.writeHead(200, {
                'content-type': 'text/event-stream',
            })
            response.end(
                `event: message\nid: evt_cursor_1\ndata: ${JSON.stringify(event)}\n\n` +
                    'event: close\n\n'
            )
        })
        const iterable = await run(
            gatewayFor(server).watchLifecycleEvents(call(), {
                after: 'evt_0',
                tail: 25,
                category: 'lifecycle',
            })
        )
        const chunks: RuntimeDomainWatchChunk<RuntimeLifecycleEvent>[] = []
        for await (const chunk of iterable) chunks.push(chunk)
        expect(chunks).toEqual([{ cursor: 'evt_cursor_1', event }])

        const seen = server.seen[0]
        expect(seen).toBeDefined()
        if (seen === undefined) return
        expect(seen.path).toBe('/app/v1/runtime/events/lifecycle')
        const search = new URL(seen.url, 'http://localhost').searchParams
        expect(search.get('after')).toBe('evt_0')
        expect(search.get('tail')).toBe('25')
        expect(search.get('category')).toBe('lifecycle')
        expect(seen.headers.accept).toBe('text/event-stream')
        const verified = verifyWorkloadAssertion(
            String(seen.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.claims.scopes).toEqual(['events.read'])
        }
    })

    it('maps a bounded job await deadline 504 to DeadlineExceeded', async () => {
        const server = await startServer((_request, response) => {
            sendJson(response, 504, {
                code: 'DEADLINE_EXCEEDED',
                reason: 'await_timeout',
            })
        })
        const failure = await runFailure(
            gatewayFor(server).awaitJob(
                call(),
                '00000000-0000-4000-8000-000000000403',
                { timeoutMs: 500 }
            )
        )
        expect(failure).toBeInstanceOf(RuntimeDomainDeadlineExceededError)
        expect((failure as RuntimeDomainDeadlineExceededError).code).toBe(
            'DEADLINE_EXCEEDED'
        )
        expect((failure as RuntimeDomainDeadlineExceededError).reason).toBe(
            'await_timeout'
        )
    })

    it('routes H05 metrics emit/stream/scrape-config with scopes, query, idempotency and optional SSE ids', async () => {
        const emitResult = {
            accepted: 1,
            duplicates: 0,
            receivedAt: '2026-01-01T00:00:00.000Z',
        }
        const scrapeConfig = {
            configured: true,
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http' as const,
            intervalSeconds: 30,
            timeoutMs: 5000,
            labels: {},
            authSecretConfigured: false,
            authSecretRefMasked: null,
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            source: 'runtime-app' as const,
            applied: false,
            provider: { available: true, status: 'available' as const },
        }
        const sampleEvent = {
            type: 'sample' as const,
            sample: {
                metric: 'cpu',
                kind: 'gauge' as const,
                value: 0.5,
                labels: {},
                at: '2026-01-01T00:00:00.000Z',
                cursor: 'msm_1',
            },
            cursor: 'msm_1',
        }
        const endEvent = {
            type: 'end' as const,
            cursor: 'msm_1',
            reason: 'follow_disabled',
            at: '2026-01-01T00:00:00.000Z',
        }
        const server = await startServer((request, response, body) => {
            const path = new URL(request.url ?? '/', 'http://localhost')
                .pathname
            const method = request.method ?? 'GET'
            if (path === '/app/v1/runtime/metrics/emit' && method === 'POST') {
                sendJson(response, 200, emitResult)
                return
            }
            if (path === '/app/v1/runtime/metrics/stream' && method === 'GET') {
                response.writeHead(200, {
                    'content-type': 'text/event-stream',
                })
                // Deliberately no SSE `id:` fields: stream events carry their
                // own cursors and metrics stream does not require frame ids.
                response.end(
                    `data: ${JSON.stringify(sampleEvent)}\n\n` +
                        `data: ${JSON.stringify(endEvent)}\n\n` +
                        'event: close\n\n'
                )
                return
            }
            if (
                path === '/app/v1/runtime/metrics/scrape-config' &&
                method === 'GET'
            ) {
                sendJson(response, 200, scrapeConfig)
                return
            }
            if (
                path === '/app/v1/runtime/metrics/scrape-config' &&
                method === 'POST'
            ) {
                sendJson(response, 200, {
                    ...scrapeConfig,
                    port: (JSON.parse(body) as { port: number }).port,
                })
                return
            }
            if (
                path === '/app/v1/runtime/metrics/scrape-config' &&
                method === 'DELETE'
            ) {
                sendJson(response, 200, { deleted: true })
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })

        const gateway = gatewayFor(server)
        const emitInput = {
            points: [{ name: 'cpu', kind: 'gauge' as const, value: 0.5 }],
        }
        const emitted = await run(
            gateway.emitMetric(
                call({ idempotencyKey: 'emit-idem-1' }),
                emitInput
            )
        )
        expect(emitted).toEqual(emitResult)

        const query = {
            metric: 'cpu',
            labels: 'service=api',
            after: 'msm_0',
            tail: 5,
            follow: false,
            mode: 'raw' as const,
            bucketSeconds: 30,
            since: new Date('2026-01-01T00:00:00.000Z'),
            until: new Date('2026-01-01T01:00:00.000Z'),
        }
        const events: unknown[] = []
        for await (const event of await run(
            gateway.streamMetrics(call({ requestId: 'req_stream' }), query)
        )) {
            events.push(event)
        }
        expect(events).toEqual([sampleEvent, endEvent])

        expect(
            await run(
                gateway.getMetricScrapeConfig(call({ requestId: 'req_scrape' }))
            )
        ).toEqual(scrapeConfig)
        const setInput = {
            enabled: true,
            path: '/metrics',
            port: 9100,
            scheme: 'http' as const,
            intervalSeconds: 15,
            timeoutMs: 2000,
        }
        expect(
            await run(
                gateway.setMetricScrapeConfig(
                    call({ idempotencyKey: 'scrape-idem-1' }),
                    setInput
                )
            )
        ).toMatchObject({ port: 9100 })
        expect(
            await run(
                gateway.deleteMetricScrapeConfig(
                    call({ idempotencyKey: 'scrape-delete-1' })
                )
            )
        ).toEqual({ deleted: true })

        const seen = server.seen
        expect(seen).toHaveLength(5)
        const emitSeen = seen[0]
        expect(emitSeen?.method).toBe('POST')
        expect(emitSeen?.path).toBe('/app/v1/runtime/metrics/emit')
        expect(JSON.parse(emitSeen?.body ?? '{}')).toEqual(emitInput)
        expect(emitSeen?.headers['idempotency-key']).toBe('emit-idem-1')
        const emitVerified = verifyWorkloadAssertion(
            String(emitSeen?.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(emitVerified.ok).toBe(true)
        if (emitVerified.ok) {
            expect(emitVerified.claims.scopes).toEqual(['metrics.write'])
        }

        const streamSeen = seen[1]
        expect(streamSeen?.path).toBe('/app/v1/runtime/metrics/stream')
        expect(streamSeen?.headers.accept).toBe('text/event-stream')
        const streamSearch = new URL(streamSeen?.url ?? '/', 'http://localhost')
            .searchParams
        expect(streamSearch.get('metric')).toBe('cpu')
        expect(streamSearch.get('labels')).toBe('service=api')
        expect(streamSearch.get('after')).toBe('msm_0')
        expect(streamSearch.get('tail')).toBe('5')
        expect(streamSearch.get('follow')).toBe('false')
        expect(streamSearch.get('mode')).toBe('raw')
        expect(streamSearch.get('bucketSeconds')).toBe('30')
        expect(streamSearch.get('since')).toBe('2026-01-01T00:00:00.000Z')
        expect(streamSearch.get('until')).toBe('2026-01-01T01:00:00.000Z')
        const streamVerified = verifyWorkloadAssertion(
            String(streamSeen?.headers[WORKLOAD_ASSERTION_HEADER]),
            SECRET,
            'runtime',
            FIXED_NOW_SECONDS
        )
        expect(streamVerified.ok).toBe(true)
        if (streamVerified.ok) {
            expect(streamVerified.claims.scopes).toEqual(['metrics.read'])
        }

        for (const index of [2, 3, 4]) {
            const entry = seen[index]
            const verified = verifyWorkloadAssertion(
                String(entry?.headers[WORKLOAD_ASSERTION_HEADER]),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual([
                    index === 2 ? 'metrics.read' : 'metrics.write',
                ])
            }
        }
        expect(seen[3]?.headers['idempotency-key']).toBe('scrape-idem-1')
        expect(seen[4]?.method).toBe('DELETE')
        expect(seen[4]?.body).toBe('')
    })

    it('cancels a metrics stream iterator and aborts the underlying fetch', async () => {
        const firstEvent = {
            type: 'sample' as const,
            sample: {
                metric: 'cpu',
                kind: 'gauge' as const,
                value: 1,
                labels: {},
                at: '2026-01-01T00:00:00.000Z',
                cursor: 'msm_1',
            },
            cursor: 'msm_1',
        }
        let resolveClosed: (() => void) | undefined
        const closed = new Promise<void>((resolve) => {
            resolveClosed = resolve
        })
        const server = await startServer((request, response) => {
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.write(`data: ${JSON.stringify(firstEvent)}\n\n`)
            request.on('close', () => resolveClosed?.())
        })
        const iterable = await run(
            gatewayFor(server).streamMetrics(call(), {
                tail: 1,
                follow: true,
                mode: 'raw',
            })
        )
        const iterator = iterable[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        if (first.done !== true) expect(first.value).toEqual(firstEvent)
        await iterator.return?.()
        await Promise.race([
            closed,
            new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
        ])
        const outcome = await Promise.race([
            closed.then(() => 'closed'),
            new Promise<string>((resolve) =>
                setTimeout(() => {
                    resolve('timeout')
                }, 1_000)
            ),
        ])
        expect(outcome).toBe('closed')
    })

    it('routes H05 config/flags history, watch-poll and batch with typed 304, subject header and long-poll timeout', async () => {
        const historyEvent = {
            revision: 'rev_1',
            etag: 'etag_1',
            updatedAt: '2026-01-01T00:00:00.000Z',
            changedKeys: ['NODE_ENV'],
            env: { NODE_ENV: 'production' },
            settings: { logLevel: 'info' },
            redactedKeys: [],
            sequence: 1,
            cursor: 'cfg_cursor_1',
            lastModified: '2026-01-01T00:00:00.000Z',
        }
        const configHistory = {
            events: [historyEvent],
            nextCursor: 'cfg_cursor_2',
            hasMore: true,
            retentionFrom: '2025-12-01T00:00:00.000Z',
            generatedAt: '2026-01-01T00:00:00.000Z',
        }
        const configPoll = {
            httpStatus: 304 as const,
            notModified: true,
            timedOut: false,
            cursor: 'cfg_cursor_1',
            revision: 'rev_1',
            etag: 'etag_1',
            lastModified: '2026-01-01T00:00:00.000Z',
        }
        const flagHistoryEvent = {
            version: 'flags_1',
            etag: 'flags_etag_1',
            generatedAt: '2026-01-01T00:00:00.000Z',
            subjectId: 'user-1',
            changedKeys: ['checkout.new'],
            flags: [flagEntry],
            sequence: 1,
            cursor: 'flags_cursor_1',
            lastModified: '2026-01-01T00:00:00.000Z',
        }
        const flagsHistory = {
            events: [flagHistoryEvent],
            nextCursor: null,
            hasMore: false,
            retentionFrom: '2025-12-01T00:00:00.000Z',
            generatedAt: '2026-01-01T00:00:00.000Z',
        }
        const flagsPoll = {
            httpStatus: 304 as const,
            notModified: true,
            timedOut: false,
            cursor: 'flags_cursor_1',
            version: 'flags_1',
            etag: 'flags_etag_1',
            lastModified: '2026-01-01T00:00:00.000Z',
        }
        const batchOutput = {
            etag: 'flags_etag_1',
            version: 'flags_1',
            generatedAt: '2026-01-01T00:00:00.000Z',
            subjectId: 'user-1',
            results: [
                {
                    index: 0,
                    key: 'checkout.new',
                    ok: true as const,
                    evaluation: {
                        key: 'checkout.new',
                        value: true,
                        kind: 'boolean' as const,
                        source: 'flag' as const,
                        reason: 'matched' as const,
                        flagId: 'flag_1',
                        scopeKind: 'platform' as const,
                    },
                },
            ],
        }
        const server = await startServer((request, response) => {
            const path = new URL(request.url ?? '/', 'http://localhost')
                .pathname
            const method = request.method ?? 'GET'
            if (path === '/app/v1/runtime/config/history' && method === 'GET') {
                sendJson(response, 200, configHistory)
                return
            }
            if (
                path === '/app/v1/runtime/config/watch/poll' &&
                method === 'GET'
            ) {
                setTimeout(() => {
                    sendJson(response, 200, configPoll)
                }, 300)
                return
            }
            if (path === '/app/v1/runtime/flags/history' && method === 'GET') {
                sendJson(response, 200, flagsHistory)
                return
            }
            if (
                path === '/app/v1/runtime/flags/watch/poll' &&
                method === 'GET'
            ) {
                sendJson(response, 200, flagsPoll)
                return
            }
            if (
                path === '/app/v1/runtime/flags/evaluate-batch' &&
                method === 'POST'
            ) {
                sendJson(response, 200, batchOutput)
                return
            }
            sendJson(response, 404, { code: 'NOT_FOUND' })
        })

        // Small default timeout: long-poll waitMs must still extend the
        // per-call timeout beyond waitMs + 1s.
        const gateway = gatewayFor(server, { timeoutMs: 100 })
        expect(
            await run(
                gateway.configHistory(call(), { after: 'cfg_0', limit: 10 })
            )
        ).toEqual(configHistory)
        const polledConfig = await run(
            gateway.configWatchPoll(call(), {
                after: 'cfg_0',
                waitMs: 100,
                ifNoneMatch: '"etag_1"',
                ifModifiedSince: 'Wed, 01 Jan 2026 00:00:00 GMT',
            })
        )
        expect(polledConfig.httpStatus).toBe(304)
        expect(polledConfig.notModified).toBe(true)
        expect(
            await run(
                gateway.flagsHistory(call({ subjectId: 'user-1' }), {
                    after: 'flags_0',
                    limit: 5,
                    subjectId: 'user-1',
                })
            )
        ).toEqual(flagsHistory)
        const polledFlags = await run(
            gateway.flagsWatchPoll(call({ subjectId: 'user-1' }), {
                after: 'flags_0',
                waitMs: 25,
                subjectId: 'user-1',
                ifNoneMatch: '"flags_etag_1"',
                ifModifiedSince: 'Wed, 01 Jan 2026 00:00:00 GMT',
            })
        )
        expect(polledFlags.httpStatus).toBe(304)
        expect(polledFlags.notModified).toBe(true)
        const batchInput = {
            items: [{ key: 'checkout.new', fallback: false }],
            subjectId: 'user-1',
        }
        expect(
            await run(
                gateway.flagsEvaluateBatch(
                    call({ subjectId: 'user-1', idempotencyKey: 'flags-idem' }),
                    batchInput
                )
            )
        ).toEqual(batchOutput)

        const seen = server.seen
        expect(seen).toHaveLength(5)
        expect(seen[0]?.path).toBe('/app/v1/runtime/config/history')
        const configHistorySearch = new URL(
            seen[0]?.url ?? '/',
            'http://localhost'
        ).searchParams
        expect(configHistorySearch.get('after')).toBe('cfg_0')
        expect(configHistorySearch.get('limit')).toBe('10')
        expect(seen[1]?.path).toBe('/app/v1/runtime/config/watch/poll')
        const configPollSearch = new URL(
            seen[1]?.url ?? '/',
            'http://localhost'
        ).searchParams
        expect(configPollSearch.get('after')).toBe('cfg_0')
        expect(configPollSearch.get('waitMs')).toBe('100')
        expect(configPollSearch.get('ifNoneMatch')).toBe('"etag_1"')
        expect(configPollSearch.get('ifModifiedSince')).toBe(
            'Wed, 01 Jan 2026 00:00:00 GMT'
        )
        expect(seen[2]?.path).toBe('/app/v1/runtime/flags/history')
        const flagsHistorySearch = new URL(
            seen[2]?.url ?? '/',
            'http://localhost'
        ).searchParams
        expect(flagsHistorySearch.get('after')).toBe('flags_0')
        expect(flagsHistorySearch.get('limit')).toBe('5')
        expect(flagsHistorySearch.get('subjectId')).toBe('user-1')
        expect(seen[2]?.headers[RUNTIME_SUBJECT_HEADER]).toBe('user-1')
        expect(seen[3]?.path).toBe('/app/v1/runtime/flags/watch/poll')
        const flagsPollSearch = new URL(seen[3]?.url ?? '/', 'http://localhost')
            .searchParams
        expect(flagsPollSearch.get('after')).toBe('flags_0')
        expect(flagsPollSearch.get('waitMs')).toBe('25')
        expect(flagsPollSearch.get('subjectId')).toBe('user-1')
        expect(flagsPollSearch.get('ifNoneMatch')).toBe('"flags_etag_1"')
        expect(flagsPollSearch.get('ifModifiedSince')).toBe(
            'Wed, 01 Jan 2026 00:00:00 GMT'
        )
        expect(seen[3]?.headers[RUNTIME_SUBJECT_HEADER]).toBe('user-1')
        expect(seen[4]?.path).toBe('/app/v1/runtime/flags/evaluate-batch')
        expect(seen[4]?.method).toBe('POST')
        expect(JSON.parse(seen[4]?.body ?? '{}')).toEqual(batchInput)
        expect(seen[4]?.headers[RUNTIME_SUBJECT_HEADER]).toBe('user-1')
        expect(seen[4]?.headers['idempotency-key']).toBe('flags-idem')
        const scopes = [
            ['config.read'],
            ['config.read'],
            ['flags.read'],
            ['flags.read'],
            ['flags.read'],
        ]
        for (const [index, expectedScopes] of scopes.entries()) {
            const verified = verifyWorkloadAssertion(
                String(seen[index]?.headers[WORKLOAD_ASSERTION_HEADER]),
                SECRET,
                'runtime',
                FIXED_NOW_SECONDS
            )
            expect(verified.ok).toBe(true)
            if (verified.ok) {
                expect(verified.claims.scopes).toEqual(expectedScopes)
            }
        }
    })
})
