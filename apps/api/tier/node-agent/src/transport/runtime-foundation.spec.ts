/* eslint-disable turbo/no-undeclared-env-vars -- integration test configures env */
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'

import type { UnixTransportShape } from '@deployer/effect-unix'
import { unixFetch } from '@deployer/effect-unix/testing'
import type { EffectHostShape } from '@deployer/nest-effect'
import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_SUBJECT_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    encodeRuntimeEventCursor,
    runtimeConfigWatchEventSchema,
    runtimeFlagWatchEventSchema,
    verifyWorkloadAssertion,
    type RuntimeConfigWatchEvent,
    type RuntimeFlagWatchEvent,
} from '@deployer/runtime-app-contracts'
import { RuntimeClient, RuntimeHttpError } from '@deployer/runtime-sdk'

import type { AgentStore } from '../local/agent-store/agent-store'
import type { RuntimeGovernanceStoreShape } from '../local/runtime-audit-store/runtime-audit-store'
import type { MeshDirectoryShape } from '../modules/mesh/services/directory/directory.service'
import type { NodeIdentity } from '../modules/mesh/services/node-identity.service'
import type { NodeState } from '../modules/node/services/node-state/node-state.service'
import type { RuntimeQuotaPolicyServiceShape } from '../modules/runtime/services/runtime-quota-policy.service'
import type { INestApplication } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'
import type { AddressInfo } from 'node:net'

const PLATFORM_SECRET = 'test-secret'
const ORG_ID = '11111111-1111-4111-8111-111111111111'
const ENV_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = 'proj-1'
const SERVICE_ID = 'api'
const WORKLOAD_ID = 'api:production'
const DEPLOYMENT_ID = 'dep-api-1'
const NODE_ID = 'node-a'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const TTL_SECONDS = 7 * 24 * 60 * 60
const ALL_SCOPES = [
    'identity',
    'discovery',
    'config.read',
    'flags.read',
    'logs.read',
    'logs.write',
    'metrics.read',
    'metrics.write',
    'usage.read',
    'health.read',
    'health.report',
    'storage.read',
    'storage.write',
    'database.read',
    'database.write',
    'secrets.metadata',
    'secrets.read',
    'secrets.write',
    'secrets.rotate',
    'processes.read',
    'processes.write',
    'processes.exec',
    'jobs.read',
    'jobs.write',
    'schedules.read',
    'schedules.manage',
    'events.read',
    'events.publish',
    'auth.peer',
    'auth.verify',
    'access_log.read',
] as const
const ALL_FEATURES = [
    'identity',
    'discovery',
    'config',
    'flags',
    'logs',
    'metrics',
    'usage',
    'health',
    'storage',
    'database',
    'secrets',
    'processes',
    'jobs',
    'schedules',
    'events',
    'auth',
    'access_log',
    'gateway',
    'network',
    'webhooks',
    'cdn',
    'sidecars',
] as const
const FIXED_UPDATED_AT = '2026-01-01T00:00:00.000Z'
const FIXED_STARTED_AT = '2026-01-02T00:00:00.000Z'
const STORAGE_WORKLOAD_ID = 'api:storage'
const STORAGE_DEPLOYMENT_ID = 'dep-api-storage'
const DATABASES_WORKLOAD_ID = 'api:databases'
const DATABASES_DEPLOYMENT_ID = 'dep-api-databases'
const SECRETS_WORKLOAD_ID = 'api:secrets'
const SECRETS_DEPLOYMENT_ID = 'dep-api-secrets'
const DATABASE_ID = '00000000-0000-4000-8000-000000000201'
const BRANCH_ID = '00000000-0000-4000-8000-000000000202'
const SECRET_LEASE_ID = '00000000-0000-4000-8000-000000000203'
const PROCESS_ID = '00000000-0000-4000-8000-000000000401'
const JOB_ID = '00000000-0000-4000-8000-000000000403'
const G04_IMAGE = `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`
const STORAGE_PRESIGN_SIGNATURE = 'SUPER_SECRET_PRESIGN_SIGNATURE'
const STORAGE_ACCESS_KEY = 'SUPER_SECRET_ACCESS_KEY_MARKER'
const STORAGE_SESSION_TOKEN = 'SUPER_SECRET_SESSION_TOKEN_MARKER'
const SECRET_VALUE = 'SUPER_SECRET_SECRET_VALUE_MARKER'
const SENSITIVE_VALUES = [
    STORAGE_PRESIGN_SIGNATURE,
    STORAGE_ACCESS_KEY,
    STORAGE_SESSION_TOKEN,
    SECRET_VALUE,
] as const
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

const mint = (claims: {
    readonly jti: string
    readonly service: string
    readonly workload: string
    readonly deployment: string
    readonly scopes: readonly string[]
}): string => {
    const payload = {
        aud: 'deployer-runtime',
        v: 1,
        jti: claims.jti,
        gen: 1,
        org: ORG_ID,
        project: PROJECT_ID,
        environment: 'production',
        environmentId: ENV_ID,
        service: claims.service,
        sub: claims.service,
        workload: claims.workload,
        deployment: claims.deployment,
        node: NODE_ID,
        scopes: claims.scopes,
        iat: NOW_SECONDS,
        exp: NOW_SECONDS + TTL_SECONDS,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(PLATFORM_SECRET, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const workloadToken = mint({
    jti: 'credential-runtime',
    service: SERVICE_ID,
    workload: WORKLOAD_ID,
    deployment: DEPLOYMENT_ID,
    scopes: ALL_SCOPES,
})
const storageWorkloadToken = mint({
    jti: 'credential-runtime-storage',
    service: SERVICE_ID,
    workload: STORAGE_WORKLOAD_ID,
    deployment: STORAGE_DEPLOYMENT_ID,
    scopes: ALL_SCOPES,
})
const databasesWorkloadToken = mint({
    jti: 'credential-runtime-databases',
    service: SERVICE_ID,
    workload: DATABASES_WORKLOAD_ID,
    deployment: DATABASES_DEPLOYMENT_ID,
    scopes: ALL_SCOPES,
})
const secretsWorkloadToken = mint({
    jti: 'credential-runtime-secrets',
    service: SERVICE_ID,
    workload: SECRETS_WORKLOAD_ID,
    deployment: SECRETS_DEPLOYMENT_ID,
    scopes: ALL_SCOPES,
})

const AUTH_HEADERS = {
    authorization: `Bearer ${workloadToken}`,
    'x-deployer-runtime-version': '1',
} as const
const STORAGE_AUTH_HEADERS = {
    authorization: `Bearer ${storageWorkloadToken}`,
    'x-deployer-runtime-version': '1',
} as const
const DATABASES_AUTH_HEADERS = {
    authorization: `Bearer ${databasesWorkloadToken}`,
    'x-deployer-runtime-version': '1',
} as const
const SECRETS_AUTH_HEADERS = {
    authorization: `Bearer ${secretsWorkloadToken}`,
    'x-deployer-runtime-version': '1',
} as const

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

const storedCredential = (
    credentialId: string,
    token: string,
    workloadId: string,
    deploymentId: string
) => ({
    credentialId,
    tokenHash: sha256(token),
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    workloadId,
    serviceId: SERVICE_ID,
    deploymentId,
    environment: 'production',
    nodeId: NODE_ID,
    scopes: [...ALL_SCOPES],
    status: 'active' as const,
    generation: 1,
    issuedAt: NOW_SECONDS * 1000,
    expiresAt: (NOW_SECONDS + TTL_SECONDS) * 1000,
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
})

const storedCredentials = [
    storedCredential(
        'credential-runtime',
        workloadToken,
        WORKLOAD_ID,
        DEPLOYMENT_ID
    ),
    storedCredential(
        'credential-runtime-storage',
        storageWorkloadToken,
        STORAGE_WORKLOAD_ID,
        STORAGE_DEPLOYMENT_ID
    ),
    storedCredential(
        'credential-runtime-databases',
        databasesWorkloadToken,
        DATABASES_WORKLOAD_ID,
        DATABASES_DEPLOYMENT_ID
    ),
    storedCredential(
        'credential-runtime-secrets',
        secretsWorkloadToken,
        SECRETS_WORKLOAD_ID,
        SECRETS_DEPLOYMENT_ID
    ),
]

const ENV_KEYS = [
    'NODE_AGENT_RUNTIME_ENABLED',
    'NODE_AGENT_RUNTIME_SOCKET',
    'NODE_AGENT_DATA_DIR',
    'MESH_NODE_ID',
    'NODE_AGENT_SOCKET_UID',
    'NODE_AGENT_SOCKET_GID',
    'DEPLOYER_APP_ORIGIN_RUNTIME',
    'DEPLOYER_APP_ORIGIN_HEALTH',
    'NODE_AGENT_RUNTIME_POLICY_REMOTE',
] as const

type EnvKey = (typeof ENV_KEYS)[number]
let savedEnv: Partial<Record<EnvKey, string>> = {}

const saveEnv = (): void => {
    savedEnv = {}
    for (const key of ENV_KEYS) {
        const value = process.env[key]
        if (value !== undefined) savedEnv[key] = value
    }
}

const restoreEnv = (): void => {
    for (const key of ENV_KEYS) {
        const value = savedEnv[key]
        if (value === undefined) {
            Reflect.deleteProperty(process.env, key)
        } else {
            process.env[key] = value
        }
    }
}

type BootedRuntime = {
    readonly app: INestApplication
    readonly transport: UnixTransportShape
    readonly directory: MeshDirectoryShape
    readonly governance: RuntimeGovernanceStoreShape
    readonly host: EffectHostShape
    readonly moduleRef: TestingModule
}

async function bootRuntimeTransport(): Promise<BootedRuntime> {
    vi.resetModules()
    await import('@orpc/effect/extensions/effect')
    await import('@deployer/shared/core/orpc/context')

    const { EffectHost, EffectHostModule, EffectRuntimeModule } =
        await import('@deployer/nest-effect')
    const { Test } = await import('@nestjs/testing')
    const { UnixTransport } = await import('@deployer/effect-unix')
    const { MeshDirectory } =
        await import('../modules/mesh/services/directory/directory.service')
    const { RuntimeGovernanceStore } =
        await import('../local/runtime-audit-store/runtime-audit-store')
    const { RuntimeTransportModule } =
        await import('./runtime-transport.module')

    const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            RuntimeTransportModule,
        ],
    }).compile()
    const app = moduleRef.createNestApplication()
    await app.init()

    return {
        app,
        transport: moduleRef.get<UnixTransportShape>(UnixTransport, {
            strict: false,
        }),
        directory: moduleRef.get<MeshDirectoryShape>(MeshDirectory, {
            strict: false,
        }),
        governance: moduleRef.get<RuntimeGovernanceStoreShape>(
            RuntimeGovernanceStore,
            { strict: false }
        ),
        host: moduleRef.get<EffectHostShape>(EffectHost, { strict: false }),
        moduleRef,
    }
}

async function seedPlatformSecret(moduleRef: TestingModule): Promise<void> {
    const { Effect } = await import('effect')
    const { AgentStore: AgentStoreTag } =
        await import('../local/agent-store/agent-store')
    const { NodeIdentity: NodeIdentityTag } =
        await import('../modules/mesh/services/node-identity.service')
    const { NodeState: NodeStateTag } =
        await import('../modules/node/services/node-state/node-state.service')

    const nodeState = moduleRef.get<NodeState['Service']>(NodeStateTag, {
        strict: false,
    })
    const store = moduleRef.get<AgentStore['Service']>(AgentStoreTag, {
        strict: false,
    })
    const identity = moduleRef.get<NodeIdentity['Service']>(NodeIdentityTag, {
        strict: false,
    })

    await Effect.runPromise(
        nodeState
            .configure({ platformSecret: PLATFORM_SECRET })
            .pipe(
                Effect.provideService(AgentStoreTag, store),
                Effect.provideService(NodeIdentityTag, identity)
            )
    )
    await Effect.runPromise(
        store.replaceWorkloadCredentials(storedCredentials, Date.now())
    )
}

type StubState = {
    allowedFeatures: string[]
    deniedProcedures: string[]
    revision: number
    deploymentNotFound: boolean
    deploymentDown: boolean
    configDown: boolean
    flagsDown: boolean
    quotaPolicyDown: boolean
    evaluations: number
    evaluateBodies: unknown[]
    evaluateSubjects: (string | undefined)[]
    logEmitBodies: unknown[]
    logHistoryLines: unknown[]
    usageSamples: {
        readonly sampleKey: string
        readonly procedure?: string
        readonly bucketStart: string
        readonly requests: number
        readonly mutations: number
        readonly streamOpens: number
        readonly rateLimitRefusals: number
        readonly bytesIn: number
        readonly bytesOut: number
    }[]
    scrapeUnconfigured: boolean
    healthReports: Record<string, unknown>[]
    storageDown: boolean
    storageCredentialUnconfigured: boolean
    storageCredentialNotFound: boolean
    storagePresignCalls: number
    storageCredentialRedeemCalls: number
    databaseNotFound: boolean
    databaseEngineUnsupported: boolean
    databaseBranchQuota: boolean
    databaseRotateCalls: number
    databaseBranchCreateCalls: number
    databaseBranchDeleteCalls: number
    secretsRotationUnsupported: boolean
    secretsPlatformBinding: boolean
    secretReads: number
    secretsRotateCalls: number
    processCreateCalls: number
    processCreateBodies: unknown[]
    eventPublishCalls: number
    jobAwaitBodies: unknown[]
}

type RecordedRequest = {
    readonly method: string
    readonly url: string
    readonly path: string
    readonly headers: IncomingMessage['headers']
    readonly body: string
    readonly validAssertion: boolean
    readonly assertionScopes: readonly string[]
}

const freshStubState = (): StubState => ({
    allowedFeatures: [...ALL_FEATURES],
    deniedProcedures: [],
    revision: 1,
    deploymentNotFound: false,
    deploymentDown: false,
    configDown: false,
    flagsDown: false,
    quotaPolicyDown: false,
    evaluations: 0,
    evaluateBodies: [],
    evaluateSubjects: [],
    logEmitBodies: [],
    logHistoryLines: [],
    usageSamples: [],
    scrapeUnconfigured: false,
    healthReports: [],
    storageDown: false,
    storageCredentialUnconfigured: false,
    storageCredentialNotFound: false,
    storagePresignCalls: 0,
    storageCredentialRedeemCalls: 0,
    databaseNotFound: false,
    databaseEngineUnsupported: false,
    databaseBranchQuota: false,
    databaseRotateCalls: 0,
    databaseBranchCreateCalls: 0,
    databaseBranchDeleteCalls: 0,
    secretsRotationUnsupported: false,
    secretsPlatformBinding: false,
    secretReads: 0,
    secretsRotateCalls: 0,
    processCreateCalls: 0,
    processCreateBodies: [],
    eventPublishCalls: 0,
    jobAwaitBodies: [],
})

const sendJson = (
    response: ServerResponse,
    status: number,
    body: unknown
): void => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(body))
}

const canonicalError = (
    response: ServerResponse,
    status: number,
    code: string,
    message: string,
    reason?: string
): void => {
    sendJson(response, status, {
        code,
        message,
        ...(reason === undefined ? {} : { reason }),
    })
}

const headerString = (
    headers: IncomingMessage['headers'],
    name: string
): string | undefined => {
    const raw = headers[name]
    const value = Array.isArray(raw) ? raw[0] : raw
    return typeof value === 'string' ? value : undefined
}

async function startStubServer(): Promise<{
    readonly origin: string
    readonly state: StubState
    readonly seen: RecordedRequest[]
    readonly close: () => Promise<void>
}> {
    const state = freshStubState()
    const seen: RecordedRequest[] = []

    const server = createServer((request, response) => {
        response.on('error', () => undefined)
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer | string) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            const method = request.method ?? 'GET'
            const parsedUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
            const url = `${parsedUrl.pathname}${parsedUrl.search}`
            const path = parsedUrl.pathname
            const assertion = headerString(
                request.headers,
                WORKLOAD_ASSERTION_HEADER
            )
            const audience = path.startsWith('/app/v1/health')
                ? 'health'
                : 'runtime'
            const verified =
                assertion === undefined
                    ? { ok: false as const, reason: 'malformed' as const }
                    : verifyWorkloadAssertion(
                          assertion,
                          PLATFORM_SECRET,
                          audience
                      )
            const validAssertion = verified.ok
            seen.push({
                method,
                url,
                path,
                headers: request.headers,
                body,
                validAssertion,
                assertionScopes: verified.ok ? verified.claims.scopes : [],
            })

            if (!verified.ok) {
                canonicalError(
                    response,
                    401,
                    'UNAUTHENTICATED',
                    'Invalid workload assertion'
                )
                return
            }
            const claims = verified.claims
            const requestId = headerString(
                request.headers,
                RUNTIME_REQUEST_ID_HEADER
            )
            const traceparent = headerString(
                request.headers,
                RUNTIME_TRACEPARENT_HEADER
            )
            if (
                claims.organizationId !== ORG_ID ||
                claims.environmentId !== ENV_ID ||
                requestId !== claims.requestId ||
                (traceparent ?? null) !== claims.traceparent
            ) {
                canonicalError(
                    response,
                    401,
                    'UNAUTHENTICATED',
                    'Assertion context mismatch'
                )
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/policy') {
                sendJson(response, 200, {
                    organizationId: ORG_ID,
                    scopeKind: 'organization',
                    scopeRef: ORG_ID,
                    allowedFeatures: [...state.allowedFeatures],
                    deniedProcedures: [...state.deniedProcedures],
                    allowedScopes: [...ALL_SCOPES],
                    revision: state.revision,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/quota-policy') {
                if (state.quotaPolicyDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime quota policy unavailable'
                    )
                    return
                }
                sendJson(response, 200, {
                    config: {
                        requestWindowMs: 60_000,
                        requestMax: 120,
                        mutationWindowMs: 60_000,
                        mutationMax: 30,
                        maxConcurrency: 8,
                        maxStreams: 2,
                        leaseRetryAfterMs: 1_000,
                    },
                    source: 'policy',
                    policyId: 'quota-policy-foundation-1',
                    scopeKind: 'workload',
                    scopeRef: WORKLOAD_ID,
                    revision: 2,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/deployment') {
                if (state.deploymentDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                if (state.deploymentNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Deployment not found',
                        'deployment_not_found'
                    )
                    return
                }
                sendJson(response, 200, {
                    organizationId: ORG_ID,
                    projectId: PROJECT_ID,
                    environmentId: ENV_ID,
                    environment: 'production',
                    deploymentId: DEPLOYMENT_ID,
                    serviceId: SERVICE_ID,
                    node: NODE_ID,
                    release: 'rel_2026_12',
                    image: 'ghcr.io/demo/api:1',
                    replicas: 2,
                    startedAt: FIXED_STARTED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/config') {
                if (state.configDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                sendJson(response, 200, {
                    revision: 'rev_1',
                    etag: '"rev_1"',
                    updatedAt: FIXED_UPDATED_AT,
                    env: {
                        APP_MODE: 'production',
                        API_TOKEN: 'super-secret-token',
                    },
                    settings: {
                        port: 8080,
                        databasePassword: 'super-secret-password',
                        nested: { ok: true },
                    },
                    redactedKeys: [],
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/flags') {
                if (state.flagsDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                const subject =
                    headerString(request.headers, RUNTIME_SUBJECT_HEADER) ??
                    null
                sendJson(response, 200, {
                    version: 'flags_v1',
                    etag: 'flags_v1',
                    generatedAt: FIXED_UPDATED_AT,
                    subjectId: subject,
                    flags: [flagEntry()],
                })
                return
            }

            if (
                method === 'POST' &&
                path === '/app/v1/runtime/flags/evaluate'
            ) {
                if (state.flagsDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                state.evaluations += 1
                const parsed = JSON.parse(body) as {
                    readonly key: string
                    readonly fallback: unknown
                    readonly subjectId?: string
                }
                state.evaluateBodies.push(parsed)
                state.evaluateSubjects.push(
                    headerString(request.headers, RUNTIME_SUBJECT_HEADER)
                )
                if (parsed.key === 'checkout.new') {
                    sendJson(response, 200, {
                        key: 'checkout.new',
                        value: true,
                        kind: 'boolean',
                        source: 'flag',
                        reason: 'matched',
                        flagId: 'flag_1',
                        scopeKind: 'platform',
                    })
                    return
                }
                const fallbackKind =
                    typeof parsed.fallback === 'boolean'
                        ? 'boolean'
                        : typeof parsed.fallback === 'string'
                          ? 'string'
                          : typeof parsed.fallback === 'number'
                            ? 'number'
                            : 'json'
                sendJson(response, 200, {
                    key: parsed.key,
                    value: parsed.fallback,
                    kind: fallbackKind,
                    source: 'fallback',
                    reason: 'unknown',
                    flagId: null,
                    scopeKind: null,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/config/watch') {
                if (state.configDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                const event = runtimeConfigWatchEventSchema.parse({
                    revision: 'rev_1',
                    etag: '"rev_1"',
                    updatedAt: FIXED_UPDATED_AT,
                    changedKeys: ['APP_MODE'],
                    env: {
                        APP_MODE: 'production',
                        API_TOKEN: 'super-secret-token',
                    },
                    settings: {
                        port: 8080,
                        databasePassword: 'super-secret-password',
                        nested: { ok: true },
                    },
                    redactedKeys: [],
                })
                response.writeHead(200, {
                    'content-type': 'text/event-stream',
                    'cache-control': 'no-cache',
                })
                response.write(
                    `event: message\nid: config_1\ndata: ${JSON.stringify(event)}\n\n`
                )
                response.write('event: close\n\n')
                response.end()
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/flags/watch') {
                if (state.flagsDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                const subject =
                    headerString(request.headers, RUNTIME_SUBJECT_HEADER) ??
                    null
                const event = runtimeFlagWatchEventSchema.parse({
                    version: 'flags_v1',
                    etag: 'flags_v1',
                    generatedAt: FIXED_UPDATED_AT,
                    subjectId: subject,
                    changedKeys: ['checkout.new'],
                    flags: [flagEntry()],
                })
                response.writeHead(200, {
                    'content-type': 'text/event-stream',
                    'cache-control': 'no-cache',
                })
                response.write(
                    `event: message\nid: flags_1\ndata: ${JSON.stringify(event)}\n\n`
                )
                response.write('event: close\n\n')
                response.end()
                return
            }

            if (method === 'POST' && path === '/app/v1/runtime/logs/emit') {
                const parsed = JSON.parse(body) as {
                    readonly lines: readonly unknown[]
                }
                state.logEmitBodies.push(parsed)
                const count = parsed.lines.length
                sendJson(response, 200, {
                    accepted: count,
                    duplicates: 0,
                    firstId: count === 0 ? null : 'emitted_1',
                    lastId: count === 0 ? null : `emitted_${String(count)}`,
                    receivedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/logs/history') {
                sendJson(response, 200, {
                    lines: state.logHistoryLines,
                    nextCursor: null,
                    truncated: false,
                    retentionFrom: FIXED_UPDATED_AT,
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/metrics') {
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    metrics: [],
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/metrics/series') {
                const metric =
                    parsedUrl.searchParams.get('metric') ?? 'container.cpu'
                const stepSeconds = Number(
                    parsedUrl.searchParams.get('stepSeconds') ?? '60'
                )
                sendJson(response, 200, {
                    metric,
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    from: FIXED_UPDATED_AT,
                    to: FIXED_STARTED_AT,
                    stepSeconds,
                    aggregation: 'avg',
                    source: 'none',
                    coverage: 'none',
                    sampleCount: 0,
                    points: [],
                    retentionFrom: null,
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/metrics/scrape') {
                if (state.scrapeUnconfigured) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Scrape configuration unavailable',
                        'scrape_unconfigured'
                    )
                    return
                }
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    configured: true,
                    descriptor: {
                        enabled: true,
                        path: '/metrics',
                        port: 9464,
                        scheme: 'http',
                        intervalSeconds: 15,
                        labels: {},
                    },
                    source: 'service',
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'POST' && path === '/app/v1/runtime/usage/record') {
                const parsed = JSON.parse(body) as {
                    readonly samples: StubState['usageSamples']
                }
                state.usageSamples.push(...parsed.samples)
                sendJson(response, 200, { recorded: parsed.samples.length })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/usage') {
                const byBucket = new Map<
                    string,
                    {
                        bucketStart: string
                        requests: number
                        mutations: number
                        streamOpens: number
                        rateLimitRefusals: number
                        bytesIn: number
                        bytesOut: number
                        sampleCount: number
                    }
                >()
                for (const sample of state.usageSamples) {
                    const existing = byBucket.get(sample.bucketStart)
                    if (existing === undefined) {
                        byBucket.set(sample.bucketStart, {
                            bucketStart: sample.bucketStart,
                            requests: sample.requests,
                            mutations: sample.mutations,
                            streamOpens: sample.streamOpens,
                            rateLimitRefusals: sample.rateLimitRefusals,
                            bytesIn: sample.bytesIn,
                            bytesOut: sample.bytesOut,
                            sampleCount: 1,
                        })
                    } else {
                        existing.requests += sample.requests
                        existing.mutations += sample.mutations
                        existing.streamOpens += sample.streamOpens
                        existing.rateLimitRefusals += sample.rateLimitRefusals
                        existing.bytesIn += sample.bytesIn
                        existing.bytesOut += sample.bytesOut
                        existing.sampleCount += 1
                    }
                }
                const series = [...byBucket.values()].sort((left, right) =>
                    left.bucketStart.localeCompare(right.bucketStart)
                )
                const totals =
                    series.length === 0
                        ? null
                        : series.reduce(
                              (sum, bucket) => ({
                                  requests: sum.requests + bucket.requests,
                                  mutations: sum.mutations + bucket.mutations,
                                  streamOpens:
                                      sum.streamOpens + bucket.streamOpens,
                                  rateLimitRefusals:
                                      sum.rateLimitRefusals +
                                      bucket.rateLimitRefusals,
                                  bytesIn: sum.bytesIn + bucket.bytesIn,
                                  bytesOut: sum.bytesOut + bucket.bytesOut,
                                  sampleCount:
                                      sum.sampleCount + bucket.sampleCount,
                              }),
                              {
                                  requests: 0,
                                  mutations: 0,
                                  streamOpens: 0,
                                  rateLimitRefusals: 0,
                                  bytesIn: 0,
                                  bytesOut: 0,
                                  sampleCount: 0,
                              }
                          )
                sendJson(response, 200, {
                    range: parsedUrl.searchParams.get('range') ?? '24h',
                    bucketSeconds: 60,
                    series,
                    totals,
                    sampleCount:
                        series.length === 0 ? 0 : state.usageSamples.length,
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/health/history') {
                const latest = state.healthReports.at(-1) ?? null
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    state: latest === null ? 'unknown' : 'ready',
                    source: latest === null ? 'none' : 'report',
                    latestReport: latest,
                    latestProbe: {
                        status: 'unknown',
                        checkedAt: null,
                        source: 'none',
                    },
                    reports: latest === null ? [] : [latest],
                    nextCursor: null,
                    truncated: false,
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }

            if (method === 'POST' && path === '/app/v1/health/report') {
                const parsed = JSON.parse(body) as {
                    readonly runner: string
                    readonly reportedAt?: string
                    readonly components: readonly {
                        readonly name: string
                        readonly liveness: string
                        readonly readiness: string
                        readonly dependencies?: readonly unknown[]
                    }[]
                    readonly details?: Record<string, unknown>
                }
                if (
                    !['node-agent', 'process', 'container'].includes(
                        parsed.runner
                    )
                ) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Health runner is not supported',
                        'unsupported_runner'
                    )
                    return
                }
                const anyDead = parsed.components.some(
                    (component) => component.liveness === 'dead'
                )
                const anyNotReady = parsed.components.some(
                    (component) => component.readiness === 'not_ready'
                )
                const anyDegraded = parsed.components.some(
                    (component) => component.readiness === 'degraded'
                )
                const report = {
                    id: `hrec_${String(state.healthReports.length + 1)}`,
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    environmentId: ENV_ID,
                    runner: parsed.runner,
                    liveness: anyDead ? 'dead' : 'alive',
                    readiness: anyNotReady
                        ? 'not_ready'
                        : anyDegraded
                          ? 'degraded'
                          : 'ready',
                    transition:
                        state.healthReports.length === 0
                            ? 'first'
                            : 'unchanged',
                    previousReadiness:
                        state.healthReports.length === 0 ? null : 'ready',
                    components: parsed.components,
                    dependencies: parsed.components.flatMap(
                        (component) => component.dependencies ?? []
                    ),
                    details: parsed.details ?? null,
                    reportedAt: parsed.reportedAt ?? FIXED_UPDATED_AT,
                    receivedAt: FIXED_UPDATED_AT,
                }
                state.healthReports.push(report)
                sendJson(response, 200, report)
                return
            }

            if (path.startsWith('/app/v1/runtime/storage/')) {
                if (state.storageDown) {
                    canonicalError(
                        response,
                        503,
                        'UNAVAILABLE',
                        'Runtime domain unavailable',
                        'domain_unavailable'
                    )
                    return
                }
                if (
                    method === 'GET' &&
                    path === '/app/v1/runtime/storage/volumes'
                ) {
                    sendJson(response, 200, {
                        serviceId: SERVICE_ID,
                        deploymentId: DEPLOYMENT_ID,
                        environment: 'production',
                        storageType: 's3',
                        volumes: [
                            {
                                name: 'data',
                                storageType: 'volume',
                                mountPath: '/data',
                                readOnly: false,
                                freeSpace: {
                                    status: 'known',
                                    bytes: 1024,
                                    reason: null,
                                },
                            },
                        ],
                        objectStore: {
                            bucketId: 'bkt_1',
                            bucketName: 'bucket',
                            endpoint: 'https://s3.example.test',
                            region: 'us-east-1',
                            prefix: null,
                            forcePathStyle: true,
                        },
                        generatedAt: FIXED_UPDATED_AT,
                    })
                    return
                }
                if (
                    method === 'POST' &&
                    (path === '/app/v1/runtime/storage/presign/get' ||
                        path === '/app/v1/runtime/storage/presign/put')
                ) {
                    state.storagePresignCalls += 1
                    const parsed = JSON.parse(body) as {
                        readonly key: string
                        readonly expiresSeconds?: number
                    }
                    if (
                        parsed.key.includes('..') ||
                        parsed.key.startsWith('/')
                    ) {
                        canonicalError(
                            response,
                            400,
                            'INVALID_ARGUMENT',
                            'Object key is invalid',
                            'invalid_object_key'
                        )
                        return
                    }
                    const ttlSeconds = parsed.expiresSeconds ?? 300
                    sendJson(response, 200, {
                        url: `https://s3.example.test/bucket/${encodeURIComponent(parsed.key)}?X-Amz-Signature=${STORAGE_PRESIGN_SIGNATURE}`,
                        method: path.endsWith('/put') ? 'PUT' : 'GET',
                        key: parsed.key,
                        ttlSeconds,
                        expiresAt: new Date(
                            Date.parse(FIXED_UPDATED_AT) + ttlSeconds * 1000
                        ).toISOString(),
                    })
                    return
                }
                if (
                    method === 'POST' &&
                    path === '/app/v1/runtime/storage/credentials/redeem'
                ) {
                    state.storageCredentialRedeemCalls += 1
                    if (state.storageCredentialUnconfigured) {
                        canonicalError(
                            response,
                            412,
                            'FAILED_PRECONDITION',
                            'Bucket storage is not configured',
                            'bucket_unconfigured'
                        )
                        return
                    }
                    if (state.storageCredentialNotFound) {
                        canonicalError(
                            response,
                            404,
                            'NOT_FOUND',
                            'Credential ref was not found',
                            'credential_ref_not_found'
                        )
                        return
                    }
                    const parsed = JSON.parse(body) as {
                        readonly ref: string
                        readonly ttlSeconds?: number
                    }
                    const ttl = parsed.ttlSeconds ?? 900
                    sendJson(response, 200, {
                        leaseId: SECRET_LEASE_ID,
                        ref: parsed.ref,
                        status: 'active',
                        bucketId: 'bkt_1',
                        bucketName: 'bucket',
                        endpoint: 'https://s3.example.test',
                        region: 'us-east-1',
                        prefix: null,
                        forcePathStyle: true,
                        issuedAt: FIXED_UPDATED_AT,
                        expiresAt: new Date(
                            Date.parse(FIXED_UPDATED_AT) + ttl * 1000
                        ).toISOString(),
                        revokedPriorLeaseIds: [],
                        credentials: {
                            accessKeyId: STORAGE_ACCESS_KEY,
                            secretAccessKey: 'SUPER_SECRET_ACCESS_KEY_MARKER',
                            sessionToken: STORAGE_SESSION_TOKEN,
                        },
                    })
                    return
                }
            }

            const branchFixture = (
                overrides: Record<string, unknown> = {}
            ) => ({
                id: BRANCH_ID,
                sourceDatabaseId: DATABASE_ID,
                name: 'preview',
                databaseName: 'app_preview',
                engine: 'postgres',
                mode: 'live',
                status: 'ready',
                usable: true,
                expiresAt: null,
                createdBy: null,
                lastError: null,
                metadata: null,
                connection: null,
                createdAt: FIXED_UPDATED_AT,
                updatedAt: FIXED_UPDATED_AT,
                ...overrides,
            })

            if (path === '/app/v1/runtime/databases' && method === 'GET') {
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    databases: [
                        {
                            databaseId: DATABASE_ID,
                            name: 'main',
                            engine: 'postgres',
                            status: 'running',
                            databaseName: 'app',
                            username: 'app',
                            host: 'db.internal',
                            port: 5432,
                            publicPort: null,
                            credentialRef: 'secret://db/main',
                            serviceId: SERVICE_ID,
                            projectId: PROJECT_ID,
                        },
                    ],
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'GET' &&
                path === '/app/v1/runtime/databases/connection-helper'
            ) {
                if (state.databaseEngineUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Database engine is not supported',
                        'engine_unsupported'
                    )
                    return
                }
                if (state.databaseNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Database not found',
                        'database_not_found'
                    )
                    return
                }
                const databaseId =
                    parsedUrl.searchParams.get('databaseId') ?? DATABASE_ID
                sendJson(response, 200, {
                    databaseId,
                    name: 'main',
                    engine: 'postgres',
                    credentialRef: 'secret://db/main',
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
                        note: 'Password is never embedded in the helper.',
                    },
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'POST' &&
                path === '/app/v1/runtime/databases/rotate-credentials'
            ) {
                state.databaseRotateCalls += 1
                if (state.databaseEngineUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Database engine is not supported',
                        'engine_unsupported'
                    )
                    return
                }
                if (state.databaseNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Database not found',
                        'database_not_found'
                    )
                    return
                }
                const parsed = JSON.parse(body) as {
                    readonly databaseId?: string
                }
                sendJson(response, 200, {
                    databaseId: parsed.databaseId ?? DATABASE_ID,
                    engine: 'postgres',
                    rotated: true,
                    operationId: null,
                    operationStatus: 'completed',
                    rotatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'GET' &&
                path === '/app/v1/runtime/databases/branches'
            ) {
                if (state.databaseEngineUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Database engine is not supported',
                        'engine_unsupported'
                    )
                    return
                }
                if (state.databaseNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Database not found',
                        'database_not_found'
                    )
                    return
                }
                const sourceDatabaseId =
                    parsedUrl.searchParams.get('sourceDatabaseId') ??
                    DATABASE_ID
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    sourceDatabaseId,
                    branches: [branchFixture()],
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'POST' &&
                path === '/app/v1/runtime/databases/branches'
            ) {
                state.databaseBranchCreateCalls += 1
                if (state.databaseBranchQuota) {
                    sendJson(response, 429, {
                        code: 'RESOURCE_EXHAUSTED',
                        message: 'Database branch quota exceeded',
                        reason: 'branch_quota_exceeded',
                        retryAfterMs: 3000,
                    })
                    return
                }
                if (state.databaseEngineUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Database engine is not supported',
                        'engine_unsupported'
                    )
                    return
                }
                if (state.databaseNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Database not found',
                        'database_not_found'
                    )
                    return
                }
                const parsed = JSON.parse(body) as {
                    readonly name: string
                    readonly mode?: string
                    readonly sourceDatabaseId?: string
                }
                sendJson(
                    response,
                    200,
                    branchFixture({
                        name: parsed.name,
                        mode: parsed.mode ?? 'live',
                        sourceDatabaseId:
                            parsed.sourceDatabaseId ?? DATABASE_ID,
                    })
                )
                return
            }
            if (
                method === 'DELETE' &&
                path.startsWith('/app/v1/runtime/databases/branches/')
            ) {
                state.databaseBranchDeleteCalls += 1
                if (state.databaseEngineUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Database engine is not supported',
                        'engine_unsupported'
                    )
                    return
                }
                if (state.databaseNotFound) {
                    canonicalError(
                        response,
                        404,
                        'NOT_FOUND',
                        'Database branch not found',
                        'database_not_found'
                    )
                    return
                }
                const branchId = decodeURIComponent(
                    path.slice(path.lastIndexOf('/') + 1)
                )
                sendJson(response, 200, {
                    deleted: true,
                    branchId,
                    message: 'Branch deleted',
                })
                return
            }

            if (method === 'GET' && path === '/app/v1/runtime/secrets') {
                if (parsedUrl.searchParams.get('includeValues') === 'true') {
                    canonicalError(
                        response,
                        403,
                        'PERMISSION_DENIED',
                        'Secret values cannot be listed',
                        'include_values_forbidden'
                    )
                    return
                }
                sendJson(response, 200, {
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    secrets: [
                        {
                            ref: 'DATABASE_URL',
                            kind: 'environment_variable',
                            key: 'DATABASE_URL',
                            name: 'Database URL',
                            scope: 'service',
                            isSecret: true,
                            secretVersion: 1,
                            rotatedAt: null,
                            updatedAt: FIXED_UPDATED_AT,
                            readable: true,
                            rotatable: true,
                            refusal: null,
                        },
                        {
                            ref: 'PLATFORM_SIGNING_KEY',
                            kind: 'platform_secret',
                            key: 'PLATFORM_SIGNING_KEY',
                            name: null,
                            scope: 'project_secret',
                            isSecret: true,
                            secretVersion: null,
                            rotatedAt: null,
                            updatedAt: FIXED_UPDATED_AT,
                            readable: false,
                            rotatable: false,
                            refusal: {
                                code: 'PLATFORM_SECRET_BINDING',
                                reason: 'platform_secret_binding',
                                dependency: 'platform',
                                manualPath: 'platform/settings',
                            },
                        },
                    ],
                    generatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (method === 'POST' && path === '/app/v1/runtime/secrets/read') {
                state.secretReads += 1
                const parsed = JSON.parse(body) as {
                    readonly ref?: string
                    readonly refs?: readonly string[]
                }
                const ref = parsed.ref ?? parsed.refs?.[0] ?? 'DATABASE_URL'
                sendJson(response, 200, {
                    ref,
                    kind: 'environment_variable',
                    value: SECRET_VALUE,
                    lease: {
                        id: SECRET_LEASE_ID,
                        action: 'read',
                        status: 'active',
                        issuedAt: FIXED_UPDATED_AT,
                        expiresAt: '2026-01-01T00:05:00.000Z',
                        revokedAt: null,
                        usedAt: null,
                    },
                    revealedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'POST' &&
                path === '/app/v1/runtime/secrets/rotate'
            ) {
                state.secretsRotateCalls += 1
                if (state.secretsPlatformBinding) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Platform secret binding is not rotatable',
                        'platform_secret_binding'
                    )
                    return
                }
                if (state.secretsRotationUnsupported) {
                    canonicalError(
                        response,
                        412,
                        'FAILED_PRECONDITION',
                        'Secret rotation is unsupported',
                        'secret_rotation_unsupported'
                    )
                    return
                }
                const parsed = JSON.parse(body) as { readonly ref: string }
                sendJson(response, 200, {
                    ref: parsed.ref,
                    kind: 'environment_variable',
                    rotated: true,
                    secretVersion: 2,
                    rotatedAt: FIXED_UPDATED_AT,
                    lease: {
                        id: SECRET_LEASE_ID,
                        action: 'rotate',
                        status: 'active',
                        issuedAt: FIXED_UPDATED_AT,
                        expiresAt: '2026-01-01T00:05:00.000Z',
                        revokedAt: null,
                        usedAt: null,
                    },
                    revokedLeaseIds: ['00000000-0000-4000-8000-000000000299'],
                })
                return
            }

            const processFixture = {
                id: PROCESS_ID,
                serviceId: SERVICE_ID,
                deploymentId: DEPLOYMENT_ID,
                environment: 'production',
                workloadId: WORKLOAD_ID,
                nodeId: NODE_ID,
                name: 'job-runner',
                image: G04_IMAGE,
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
                createdAt: FIXED_UPDATED_AT,
                updatedAt: FIXED_UPDATED_AT,
                expiresAt: null,
                stoppedAt: null,
                lastError: null,
            }
            if (path === '/app/v1/runtime/processes') {
                if (method === 'GET') {
                    sendJson(response, 200, {
                        serviceId: SERVICE_ID,
                        deploymentId: DEPLOYMENT_ID,
                        environment: 'production',
                        processes: [processFixture],
                        quota: {
                            maxChildren: 4,
                            createRateLimitPerMinute: 10,
                            killSwitch: false,
                            execEnabled: true,
                            execRequiresApproval: false,
                        },
                        generatedAt: FIXED_UPDATED_AT,
                    })
                    return
                }
                if (method === 'POST') {
                    state.processCreateCalls += 1
                    state.processCreateBodies.push(
                        body === '' ? null : JSON.parse(body)
                    )
                    sendJson(response, 200, processFixture)
                    return
                }
            }
            if (
                method === 'GET' &&
                path.startsWith('/app/v1/runtime/processes/') &&
                path.endsWith('/logs')
            ) {
                const line = {
                    id: 'line-1',
                    processId: PROCESS_ID,
                    at: FIXED_UPDATED_AT,
                    stream: 'stdout',
                    level: 'info',
                    message: 'hello process',
                }
                response.writeHead(200, {
                    'content-type': 'text/event-stream',
                    'cache-control': 'no-cache',
                })
                response.write(
                    `event: message\nid: ${line.id}\ndata: ${JSON.stringify(line)}\n\n`
                )
                response.write('event: close\n\n')
                response.end()
                return
            }
            if (
                method === 'POST' &&
                path === `/app/v1/runtime/jobs/${JOB_ID}/await`
            ) {
                state.jobAwaitBodies.push(body === '' ? null : JSON.parse(body))
                sendJson(response, 200, {
                    id: JOB_ID,
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    workloadId: WORKLOAD_ID,
                    name: 'job-1',
                    status: 'queued',
                    payload: {},
                    attempts: 0,
                    maxAttempts: 3,
                    timeoutMs: 30000,
                    ttlSeconds: 3600,
                    runAt: FIXED_UPDATED_AT,
                    expiresAt: FIXED_UPDATED_AT,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    result: null,
                    error: null,
                    completedAt: null,
                    cancelledAt: null,
                    createdAt: FIXED_UPDATED_AT,
                    updatedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (method === 'POST' && path === '/app/v1/runtime/events') {
                state.eventPublishCalls += 1
                const parsed = JSON.parse(body) as {
                    readonly eventId: string
                    readonly type: string
                    readonly category?: 'lifecycle' | 'custom'
                }
                sendJson(response, 200, {
                    eventId: parsed.eventId,
                    type: parsed.type,
                    category: parsed.category ?? 'custom',
                    accepted: true,
                    replayed: false,
                    publishedAt: FIXED_UPDATED_AT,
                })
                return
            }
            if (
                method === 'GET' &&
                path === '/app/v1/runtime/events/lifecycle'
            ) {
                const event = {
                    eventId: 'evt-1',
                    sequence: '7',
                    type: 'app.lifecycle.started',
                    category: 'lifecycle',
                    source: 'publish',
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    environment: 'production',
                    payload: {},
                    publishedAt: FIXED_UPDATED_AT,
                }
                response.writeHead(200, {
                    'content-type': 'text/event-stream',
                    'cache-control': 'no-cache',
                })
                response.write(
                    `event: message\nid: evt_domain_cursor\ndata: ${JSON.stringify(event)}\n\n`
                )
                response.write('event: close\n\n')
                response.end()
                return
            }

            canonicalError(
                response,
                404,
                'NOT_FOUND',
                'The requested route does not exist'
            )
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
    return {
        origin: `http://127.0.0.1:${String(address.port)}`,
        state,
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
}

function flagEntry() {
    return {
        id: 'flag_1',
        key: 'checkout.new',
        name: 'Checkout',
        description: '',
        kind: 'boolean' as const,
        value: true,
        enabled: true,
        scopeKind: 'platform' as const,
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
        priority: 0,
        rolloutPercentage: 100,
        rowVersion: 1,
        updatedAt: FIXED_UPDATED_AT,
    }
}

describe('runtime foundation integration over the Unix socket', () => {
    let rootDir = ''
    let dataDir = ''
    let socketPath = ''
    let stub: Awaited<ReturnType<typeof startStubServer>>
    let client: RuntimeClient
    let booted = false
    let bootedRuntime: BootedRuntime

    beforeAll(async () => {
        saveEnv()
        rootDir = mkdtempSync(join(tmpdir(), 'node-agent-runtime-foundation-'))
        dataDir = join(rootDir, 'data')
        socketPath = join(rootDir, 'runtime.sock')
        stub = await startStubServer()

        process.env.NODE_AGENT_RUNTIME_ENABLED = 'true'
        process.env.NODE_AGENT_RUNTIME_SOCKET = socketPath
        process.env.NODE_AGENT_DATA_DIR = dataDir
        process.env.MESH_NODE_ID = NODE_ID
        process.env.NODE_AGENT_SOCKET_UID = String(process.getuid?.() ?? 1001)
        process.env.NODE_AGENT_SOCKET_GID = String(process.getgid?.() ?? 1001)
        process.env.DEPLOYER_APP_ORIGIN_RUNTIME = stub.origin
        process.env.DEPLOYER_APP_ORIGIN_HEALTH = stub.origin
        process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE = 'true'

        bootedRuntime = await bootRuntimeTransport()
        await seedPlatformSecret(bootedRuntime.moduleRef)
        client = new RuntimeClient({
            socketPath,
            token: workloadToken,
        })
        booted = true
    }, 60_000)

    beforeEach(() => {
        stub.state.allowedFeatures = [...ALL_FEATURES]
        stub.state.deniedProcedures = []
        stub.state.revision = 1
        stub.state.deploymentNotFound = false
        stub.state.deploymentDown = false
        stub.state.configDown = false
        stub.state.flagsDown = false
        stub.state.quotaPolicyDown = false
        stub.state.evaluations = 0
        stub.state.evaluateBodies = []
        stub.state.evaluateSubjects = []
        stub.state.logEmitBodies = []
        stub.state.logHistoryLines = []
        stub.state.usageSamples = []
        stub.state.scrapeUnconfigured = false
        stub.state.healthReports = []
        stub.state.storageDown = false
        stub.state.storageCredentialUnconfigured = false
        stub.state.storageCredentialNotFound = false
        stub.state.storagePresignCalls = 0
        stub.state.storageCredentialRedeemCalls = 0
        stub.state.databaseNotFound = false
        stub.state.databaseEngineUnsupported = false
        stub.state.databaseBranchQuota = false
        stub.state.databaseRotateCalls = 0
        stub.state.databaseBranchCreateCalls = 0
        stub.state.databaseBranchDeleteCalls = 0
        stub.state.secretsRotationUnsupported = false
        stub.state.secretsPlatformBinding = false
        stub.state.secretReads = 0
        stub.state.secretsRotateCalls = 0
        stub.state.processCreateCalls = 0
        stub.state.processCreateBodies = []
        stub.state.eventPublishCalls = 0
        stub.state.jobAwaitBodies = []
    })

    afterAll(async () => {
        if (booted) {
            await client.close()
            await bootedRuntime.app.close()
        }
        await stub.close()
        restoreEnv()
        if (rootDir !== '') {
            rmSync(rootDir, { recursive: true, force: true })
        }
    }, 60_000)

    it('returns sanitized config snapshot and records a valid delegated policy call', async () => {
        const snapshot = await client.config.all()
        expect(snapshot).toMatchObject({
            revision: 'rev_1',
            etag: '"rev_1"',
            updatedAt: FIXED_UPDATED_AT,
        })
        const json = JSON.stringify(snapshot)
        expect(json).not.toContain('super-secret-token')
        expect(json).not.toContain('super-secret-password')
        expect(snapshot.env).toEqual({ APP_MODE: 'production' })
        expect(snapshot.settings).toEqual({
            port: 8080,
            nested: { ok: true },
        })
        expect(snapshot.redactedKeys).toEqual(
            expect.arrayContaining(['API_TOKEN', 'databasePassword'])
        )
        expect(snapshot.redactedKeys).not.toContain('APP_MODE')

        await expect(client.config.get()).resolves.toEqual(snapshot)

        const configCalls = stub.seen.filter(
            (request) =>
                request.method === 'GET' &&
                request.path === '/app/v1/runtime/config'
        )
        expect(configCalls.length).toBeGreaterThanOrEqual(2)
        expect(configCalls.every((request) => request.validAssertion)).toBe(
            true
        )
        expect(
            configCalls.every(
                (request) =>
                    typeof request.headers[RUNTIME_REQUEST_ID_HEADER] ===
                    'string'
            )
        ).toBe(true)
        const policyCalls = stub.seen.filter(
            (request) =>
                request.method === 'GET' &&
                request.path === '/app/v1/runtime/policy'
        )
        expect(policyCalls.length).toBeGreaterThan(0)
        expect(policyCalls.every((request) => request.validAssertion)).toBe(
            true
        )

        const quotaPolicyCalls = stub.seen.filter(
            (request) =>
                request.method === 'GET' &&
                request.path === '/app/v1/runtime/quota-policy'
        )
        expect(quotaPolicyCalls.length).toBeGreaterThan(0)
        expect(
            quotaPolicyCalls.every((request) => request.validAssertion)
        ).toBe(true)
    })

    it('streams one sanitized config watch event and reports its cursor', async () => {
        const ids: string[] = []
        const events: RuntimeConfigWatchEvent[] = []
        for await (const event of client.config.watch(undefined, {
            onEventId: (id) => ids.push(id),
        })) {
            events.push(event)
        }
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            revision: 'rev_1',
            etag: '"rev_1"',
            updatedAt: FIXED_UPDATED_AT,
        })
        const json = JSON.stringify(events[0])
        expect(json).not.toContain('super-secret-token')
        expect(json).not.toContain('super-secret-password')
        expect(events[0]?.env).toEqual({ APP_MODE: 'production' })
        expect(events[0]?.settings).toEqual({
            port: 8080,
            nested: { ok: true },
        })
        expect(events[0]?.redactedKeys).toEqual(
            expect.arrayContaining(['API_TOKEN', 'databasePassword'])
        )
        expect(ids).toEqual(['config_1'])
    })

    it('serves flag snapshot, evaluate and watch with subject propagation', async () => {
        const snapshot = await client.flags.snapshot({ subjectId: 'subject-1' })
        expect(snapshot).toMatchObject({
            version: 'flags_v1',
            etag: 'flags_v1',
            generatedAt: FIXED_UPDATED_AT,
            subjectId: 'subject-1',
        })
        expect(snapshot.flags).toEqual([flagEntry()])
        const snapshotCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/flags')
            .at(-1)
        expect(snapshotCall?.headers[RUNTIME_SUBJECT_HEADER]).toBe('subject-1')

        await expect(
            client.flags.evaluate(
                { key: 'checkout.new', fallback: false },
                { subjectId: 'subject-1' }
            )
        ).resolves.toEqual({
            key: 'checkout.new',
            value: true,
            kind: 'boolean',
            source: 'flag',
            reason: 'matched',
            flagId: 'flag_1',
            scopeKind: 'platform',
        })
        expect(stub.state.evaluateSubjects).toEqual(['subject-1'])

        await expect(
            client.flags.evaluate(
                { key: 'missing.flag', fallback: false },
                { subjectId: 'subject-1' }
            )
        ).resolves.toEqual({
            key: 'missing.flag',
            value: false,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })

        const ids: string[] = []
        const events: RuntimeFlagWatchEvent[] = []
        for await (const event of client.flags.watch(
            { subjectId: 'subject-1' },
            { onEventId: (id) => ids.push(id) }
        )) {
            events.push(event)
        }
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            version: 'flags_v1',
            etag: 'flags_v1',
            subjectId: 'subject-1',
            changedKeys: ['checkout.new'],
        })
        expect(events[0]?.flags).toEqual([flagEntry()])
        expect(ids).toEqual(['flags_1'])
    })

    it('replays idempotent flag evaluations and refuses conflicts or invalid keys', async () => {
        const first = await client.flags.evaluate(
            { key: 'checkout.new', fallback: false },
            { idempotencyKey: 'flags-idem-1' }
        )
        const second = await client.flags.evaluate(
            { key: 'checkout.new', fallback: false },
            { idempotencyKey: 'flags-idem-1' }
        )
        expect(second).toEqual(first)
        expect(stub.state.evaluations).toBe(1)

        const conflict = await client.flags
            .evaluate(
                { key: 'checkout.new', fallback: true },
                { idempotencyKey: 'flags-idem-1' }
            )
            .catch((error: unknown) => error)
        expect(conflict).toBeInstanceOf(RuntimeHttpError)
        if (conflict instanceof RuntimeHttpError) {
            expect(conflict.status).toBe(409)
            expect(conflict.code).toBe('CONFLICT')
            expect(
                (conflict.details as { reason?: unknown } | undefined)
                    ?.reason ?? conflict.body
            ).toBeDefined()
            const details = conflict.details as { reason?: unknown } | undefined
            const body = conflict.body as
                { reason?: unknown; details?: { reason?: unknown } } | undefined
            expect(
                details?.reason ?? body?.reason ?? body?.details?.reason
            ).toBe('idempotency_conflict')
        }

        const tooLong = await client.flags
            .evaluate(
                { key: 'checkout.new', fallback: false },
                { idempotencyKey: 'a'.repeat(201) }
            )
            .catch((error: unknown) => error)
        expect(tooLong).toBeInstanceOf(RuntimeHttpError)
        if (tooLong instanceof RuntimeHttpError) {
            expect(tooLong.status).toBe(400)
            expect(tooLong.code).toBe('INVALID_ARGUMENT')
            const details = tooLong.details as { reason?: unknown } | undefined
            const body = tooLong.body as
                { reason?: unknown; details?: { reason?: unknown } } | undefined
            expect(
                details?.reason ?? body?.reason ?? body?.details?.reason
            ).toBe('invalid_idempotency_key')
        }
        expect(stub.state.evaluations).toBe(1)
    })

    it('enforces effective policy and maps domain failures', async () => {
        stub.state.allowedFeatures = ['identity', 'discovery', 'logs', 'config']
        const denied = await client.flags
            .evaluate({ key: 'checkout.new', fallback: false })
            .catch((error: unknown) => error)
        expect(denied).toBeInstanceOf(RuntimeHttpError)
        if (denied instanceof RuntimeHttpError) {
            expect(denied.status).toBe(403)
            expect(denied.code).toBe('PERMISSION_DENIED')
        }
        expect(stub.state.evaluations).toBe(0)

        stub.state.allowedFeatures = [...ALL_FEATURES]
        stub.state.configDown = true
        const configError = await client.config
            .get()
            .catch((error: unknown) => error)
        expect(configError).toBeInstanceOf(RuntimeHttpError)
        if (configError instanceof RuntimeHttpError) {
            expect(configError.status).toBe(503)
            expect(configError.code).toBe('UNAVAILABLE')
            const details = configError.details as
                { reason?: unknown } | undefined
            const body = configError.body as
                { reason?: unknown; details?: { reason?: unknown } } | undefined
            expect(
                details?.reason ?? body?.reason ?? body?.details?.reason
            ).toBe('domain_unavailable')
        }
    })

    it('propagates identity, deployment, trace and audit, and preserves trace context on errors', async () => {
        const deployment = await client.meta.deployment({
            traceparent: TRACEPARENT,
        })
        expect(deployment).toMatchObject({
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            environmentId: ENV_ID,
            environment: 'production',
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            node: NODE_ID,
            release: 'rel_2026_12',
            image: 'ghcr.io/demo/api:1',
            replicas: 2,
            startedAt: FIXED_STARTED_AT,
        })

        const whoami = await client.whoami()
        expect(whoami).toMatchObject({
            organizationId: ORG_ID,
            environmentId: ENV_ID,
            gen: 1,
            exp: expect.any(Number),
            jti: 'credential-runtime',
            aud: 'deployer-runtime',
            nodes: ['node-a'],
            features: [...ALL_FEATURES],
            effectivePolicy: {
                allowedFeatures: [...ALL_FEATURES],
                deniedProcedures: [],
                allowedScopes: [...ALL_SCOPES],
                scopeKind: 'organization',
                scopeRef: ORG_ID,
                revision: 1,
            },
            quota: {
                source: 'runtime_policy',
                requestWindowMs: 60_000,
                requestMax: 120,
                mutationWindowMs: 60_000,
                mutationMax: 30,
                maxConcurrency: 8,
                maxStreams: 2,
                policyId: 'quota-policy-foundation-1',
                scopeKind: 'workload',
                scopeRef: WORKLOAD_ID,
                revision: 2,
                fetchedAt: expect.any(String),
            },
        })

        const deploymentCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/deployment')
            .at(-1)
        expect(deploymentCall?.validAssertion).toBe(true)
        expect(deploymentCall?.headers[RUNTIME_TRACEPARENT_HEADER]).toBe(
            TRACEPARENT
        )
        const deploymentRequestId =
            deploymentCall?.headers[RUNTIME_REQUEST_ID_HEADER]
        expect(typeof deploymentRequestId).toBe('string')
        if (
            typeof deploymentRequestId === 'string' &&
            deploymentCall !== undefined
        ) {
            const { Effect } = await import('effect')
            const events = await Effect.runPromise(
                bootedRuntime.governance.auditEvents()
            )
            const recorded = events.find(
                (event) => event.requestId === deploymentRequestId
            )
            expect(recorded).toBeDefined()
            expect(recorded?.traceparent).toBe(TRACEPARENT)
            const verification = await Effect.runPromise(
                bootedRuntime.governance.verifyAudit()
            )
            expect(verification.ok).toBe(true)
        }

        stub.state.configDown = true
        const failure = await client.config
            .get({ traceparent: TRACEPARENT })
            .catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(RuntimeHttpError)
        if (failure instanceof RuntimeHttpError) {
            expect(failure.status).toBe(503)
            const failureCall = stub.seen
                .filter(
                    (request) =>
                        request.path === '/app/v1/runtime/config' &&
                        request.headers[RUNTIME_TRACEPARENT_HEADER] ===
                            TRACEPARENT
                )
                .at(-1)
            const requestId = failureCall?.headers[RUNTIME_REQUEST_ID_HEADER]
            const body = failure.body as
                | {
                      requestId?: unknown
                      details?: { traceparent?: unknown }
                      data?: {
                          requestId?: unknown
                          details?: { traceparent?: unknown }
                      }
                  }
                | undefined
            const details = failure.details as
                { traceparent?: unknown } | undefined
            const echoedRequestId =
                failure.requestId ??
                (typeof body?.requestId === 'string'
                    ? body.requestId
                    : typeof body?.data?.requestId === 'string'
                      ? body.data.requestId
                      : undefined)
            expect(echoedRequestId).toBe(requestId)
            expect(
                details?.traceparent ??
                    body?.details?.traceparent ??
                    body?.data?.details?.traceparent
            ).toBe(TRACEPARENT)
        }
    })

    it('serves logs.emit with idempotency replay/conflict, validation limits and audit', async () => {
        const body = {
            lines: [
                {
                    level: 'info',
                    message: 'hello emitted',
                    fields: { route: '/checkout' },
                },
            ],
        }
        const emitHeaders = {
            ...AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'emit-idem-1',
            traceparent: TRACEPARENT,
        }
        const first = await unixFetch(socketPath, '/api/v1/logs/emit', {
            method: 'POST',
            headers: emitHeaders,
            body: JSON.stringify(body),
        })
        expect(first.status).toBe(200)
        expect(first.json()).toMatchObject({
            accepted: 1,
            duplicates: 0,
            firstId: 'emitted_1',
            lastId: 'emitted_1',
        })
        expect(stub.state.logEmitBodies).toHaveLength(1)

        const replay = await unixFetch(socketPath, '/api/v1/logs/emit', {
            method: 'POST',
            headers: emitHeaders,
            body: JSON.stringify(body),
        })
        expect(replay.status).toBe(200)
        expect(replay.json()).toEqual(first.json())
        expect(stub.state.logEmitBodies).toHaveLength(1)

        const conflict = await unixFetch(socketPath, '/api/v1/logs/emit', {
            method: 'POST',
            headers: emitHeaders,
            body: JSON.stringify({
                lines: [{ level: 'info', message: 'different' }],
            }),
        })
        expect(conflict.status).toBe(409)
        expect(conflict.json()).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_conflict',
        })

        const malformed = await unixFetch(socketPath, '/api/v1/logs/emit', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ lines: [] }),
        })
        expect(malformed.status).toBe(400)
        expect(malformed.json()).toMatchObject({ code: 'INVALID_ARGUMENT' })

        const oversize = await unixFetch(socketPath, '/api/v1/logs/emit', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                lines: [
                    {
                        level: 'info',
                        message: 'x'.repeat(16 * 1024 + 1),
                    },
                ],
            }),
        })
        expect(oversize.status).toBe(413)
        expect(oversize.json()).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            reason: 'payload_too_large',
        })

        const emitCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/logs/emit')
            .at(-1)
        expect(emitCall?.validAssertion).toBe(true)
        const { Effect } = await import('effect')
        const events = await Effect.runPromise(
            bootedRuntime.governance.auditEvents()
        )
        expect(
            events.some(
                (event) =>
                    event.action === 'logs.emit' &&
                    event.decision === 'allowed' &&
                    event.status === 200
            )
        ).toBe(true)
        expect(
            events.some(
                (event) =>
                    event.procedure === '/v1/logs/emit' &&
                    event.traceparent === TRACEPARENT &&
                    event.status === 200
            )
        ).toBe(true)
        expect(
            (await Effect.runPromise(bootedRuntime.governance.verifyAudit())).ok
        ).toBe(true)
    })

    it('serves metrics catalog/series/scrape with query propagation and 412 preconditions', async () => {
        const catalog = await unixFetch(socketPath, '/api/v1/metrics', {
            headers: AUTH_HEADERS,
        })
        expect(catalog.status).toBe(200)
        expect(catalog.json()).toMatchObject({
            serviceId: SERVICE_ID,
            metrics: [],
        })

        const series = await unixFetch(
            socketPath,
            '/api/v1/metrics/series?metric=container.cpu&range=6h&stepSeconds=30&labels=%7B%22container%22%3A%22web%22%7D',
            { headers: AUTH_HEADERS }
        )
        expect(series.status).toBe(200)
        expect(series.json()).toMatchObject({
            metric: 'container.cpu',
            stepSeconds: 30,
        })
        const seriesCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/metrics/series'
            )
            .at(-1)
        expect(seriesCall?.url).toContain('metric=container.cpu')
        expect(seriesCall?.url).toContain('range=6h')
        expect(seriesCall?.url).toContain('stepSeconds=30')
        expect(seriesCall?.url).toContain('labels=')
        expect(seriesCall?.validAssertion).toBe(true)

        const scrape = await unixFetch(socketPath, '/api/v1/metrics/scrape', {
            headers: AUTH_HEADERS,
        })
        expect(scrape.status).toBe(200)
        expect(scrape.json()).toMatchObject({ configured: true })

        stub.state.scrapeUnconfigured = true
        const unconfigured = await unixFetch(
            socketPath,
            '/api/v1/metrics/scrape',
            { headers: AUTH_HEADERS }
        )
        expect(unconfigured.status).toBe(412)
        expect(unconfigured.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'scrape_unconfigured',
        })
    })

    it('serves logs history replay + resumable history SSE and rejects malformed cursors', async () => {
        const line = {
            id: '00000000-0000-4000-8000-000000000101',
            at: '2026-01-01T00:00:01.000Z',
            receivedAt: '2026-01-01T00:00:01.500Z',
            level: 'info',
            stream: 'stdout',
            message: 'stored line',
            fields: { route: '/checkout' },
            traceparent: null,
            traceId: null,
            spanId: null,
            containerId: '',
            containerName: '',
            source: 'emit',
            serviceId: SERVICE_ID,
            deploymentId: DEPLOYMENT_ID,
            environment: 'production',
        }
        stub.state.logHistoryLines = [line]
        const history = await unixFetch(
            socketPath,
            '/api/v1/logs/history?limit=10&level=info',
            { headers: AUTH_HEADERS }
        )
        expect(history.status).toBe(200)
        expect(history.json()).toMatchObject({
            lines: [line],
            truncated: false,
        })
        const historyCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/logs/history'
            )
            .at(-1)
        expect(historyCall?.url).toContain('limit=10')
        expect(historyCall?.url).toContain('level=info')
        expect(historyCall?.validAssertion).toBe(true)

        const stream = await unixFetch(
            socketPath,
            '/api/v1/logs/history/stream?tail=1',
            {
                headers: {
                    ...AUTH_HEADERS,
                    accept: 'text/event-stream',
                },
            }
        )
        expect(stream.status).toBe(200)
        expect(String(stream.headers['content-type'])).toContain(
            'text/event-stream'
        )
        expect(stream.body).toContain('stored line')
        expect(stream.body).toMatch(/id: hist_[A-Za-z0-9_-]+/)

        const invalid = await unixFetch(
            socketPath,
            '/api/v1/logs/history?cursor=bogus',
            { headers: AUTH_HEADERS }
        )
        expect(invalid.status).toBe(400)
        expect(invalid.json()).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_cursor',
        })
        const invalidStream = await unixFetch(
            socketPath,
            '/api/v1/logs/history/stream?after=bogus',
            {
                headers: {
                    ...AUTH_HEADERS,
                    accept: 'text/event-stream',
                },
            }
        )
        expect(invalidStream.status).toBe(400)
        expect(invalidStream.json()).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_cursor',
        })
    })

    it('records app health reports/history and serves usage with metered flush and quota', async () => {
        const reportInput = {
            runner: 'node-agent',
            components: [
                {
                    name: 'api',
                    liveness: 'alive',
                    readiness: 'degraded',
                    dependencies: [{ name: 'db', status: 'unknown' }],
                },
            ],
        }
        const reportHeaders = {
            ...AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'health-report-1',
        }
        const report = await unixFetch(socketPath, '/api/v1/health/report', {
            method: 'POST',
            headers: reportHeaders,
            body: JSON.stringify(reportInput),
        })
        expect(report.status).toBe(200)
        expect(report.json()).toMatchObject({
            runner: 'node-agent',
            readiness: 'degraded',
            transition: 'first',
        })
        const replay = await unixFetch(socketPath, '/api/v1/health/report', {
            method: 'POST',
            headers: reportHeaders,
            body: JSON.stringify(reportInput),
        })
        expect(replay.status).toBe(200)
        expect(replay.json()).toEqual(report.json())
        expect(stub.state.healthReports).toHaveLength(1)

        const unsupported = await unixFetch(
            socketPath,
            '/api/v1/health/report',
            {
                method: 'POST',
                headers: {
                    ...AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    runner: 'bogus',
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive',
                            readiness: 'ready',
                        },
                    ],
                }),
            }
        )
        expect(unsupported.status).toBe(412)
        expect(unsupported.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'unsupported_runner',
        })

        const health = await unixFetch(socketPath, '/api/v1/health', {
            headers: AUTH_HEADERS,
        })
        expect(health.status).toBe(200)
        expect(health.json()).toMatchObject({
            state: 'ready',
            source: 'report',
        })
        const healthCall = stub.seen
            .filter(
                (request) =>
                    request.path === '/app/v1/health/history' ||
                    request.path === '/app/v1/health/report'
            )
            .at(-1)
        expect(healthCall?.validAssertion).toBe(true)

        const usage = await unixFetch(socketPath, '/api/v1/usage', {
            headers: AUTH_HEADERS,
        })
        expect(usage.status).toBe(200)
        const usageBody = usage.json<{
            range: string
            bucketSeconds: number
            sampleCount: number
            quota: {
                used: { requests: number | null; mutations: number | null }
                remaining: {
                    requests: number | null
                    mutations: number | null
                }
                source: string
                policyId?: string | null
                scopeKind?: string | null
                scopeRef?: string | null
                revision?: number | null
                fetchedAt?: string
                requestMax: number
                mutationMax: number
            }
        }>()
        expect(usageBody.range).toBe('24h')
        expect(usageBody.bucketSeconds).toBe(60)
        expect(usageBody.sampleCount).toBeGreaterThanOrEqual(1)
        expect(usageBody.quota).toMatchObject({
            source: 'runtime_policy',
            policyId: 'quota-policy-foundation-1',
            scopeKind: 'workload',
            scopeRef: WORKLOAD_ID,
            revision: 2,
            requestMax: 120,
            mutationMax: 30,
        })
        expect(usageBody.quota.fetchedAt).toEqual(expect.any(String))
        expect(usageBody.quota.used.requests).not.toBeNull()
        expect(usageBody.quota.remaining.requests).toBe(
            Math.max(
                0,
                usageBody.quota.requestMax -
                    (usageBody.quota.used.requests ?? 0)
            )
        )
        expect(stub.state.usageSamples.length).toBeGreaterThanOrEqual(1)
        expect(stub.state.usageSamples[0]).toMatchObject({
            procedure: '',
            sampleKey: expect.stringContaining(`${DEPLOYMENT_ID}:${NODE_ID}:`),
        })
        expect(
            stub.state.usageSamples.some(
                (sample) => sample.bytesIn > 0 || sample.bytesOut > 0
            )
        ).toBe(true)
        const usageRecordCall = stub.seen.find(
            (request) => request.path === '/app/v1/runtime/usage/record'
        )
        expect(usageRecordCall?.validAssertion).toBe(true)
        const usageGetCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/usage')
            .at(-1)
        expect(usageGetCall?.url).toContain('range=24h')
        expect(usageGetCall?.validAssertion).toBe(true)
    })

    it('maps quota policy failures to typed UNAVAILABLE usage errors and omits whoami quota', async () => {
        const { RuntimeQuotaPolicyService } =
            await import('../modules/runtime/services/runtime-quota-policy.service')
        const quotaPolicy =
            bootedRuntime.moduleRef.get<RuntimeQuotaPolicyServiceShape>(
                RuntimeQuotaPolicyService,
                { strict: false }
            )
        quotaPolicy.invalidate()
        stub.state.quotaPolicyDown = true
        try {
            const failure = await client.usage
                .get()
                .catch((error: unknown) => error)
            expect(failure).toBeInstanceOf(RuntimeHttpError)
            if (failure instanceof RuntimeHttpError) {
                expect(failure.status).toBe(503)
                expect(failure.code).toBe('UNAVAILABLE')
                const details = failure.details as
                    { reason?: unknown } | undefined
                const body = failure.body as
                    | { reason?: unknown; details?: { reason?: unknown } }
                    | undefined
                expect(
                    details?.reason ?? body?.reason ?? body?.details?.reason
                ).toBe('quota_policy_unavailable')
            }

            const whoami = await client.whoami()
            expect(whoami).toMatchObject({
                organizationId: ORG_ID,
                environmentId: ENV_ID,
                effectivePolicy: {
                    scopeKind: 'organization',
                    scopeRef: ORG_ID,
                },
            })
            expect(whoami.quota).toBeUndefined()
        } finally {
            stub.state.quotaPolicyDown = false
            quotaPolicy.invalidate()
        }
    })

    it('serves storage volumes, presigns and credential redemption with scoped assertions and redacted idempotency', async () => {
        const volumes = await unixFetch(socketPath, '/api/v1/storage/volumes', {
            headers: STORAGE_AUTH_HEADERS,
        })
        expect(volumes.status).toBe(200)
        expect(volumes.json()).toMatchObject({
            serviceId: SERVICE_ID,
            storageType: 's3',
            objectStore: {
                bucketId: 'bkt_1',
                bucketName: 'bucket',
            },
        })
        const volumesCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/storage/volumes'
            )
            .at(-1)
        expect(volumesCall?.validAssertion).toBe(true)
        expect(volumesCall?.assertionScopes).toEqual(['storage.read'])

        const presignHeaders = {
            ...STORAGE_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'storage-presign-get-1',
        }
        const presignBody = { key: 'reports/a.txt', expiresSeconds: 120 }
        const presign = await unixFetch(
            socketPath,
            '/api/v1/storage/presign/get',
            {
                method: 'POST',
                headers: presignHeaders,
                body: JSON.stringify(presignBody),
            }
        )
        expect(presign.status).toBe(200)
        expect(presign.json()).toMatchObject({
            key: 'reports/a.txt',
            method: 'GET',
            ttlSeconds: 120,
        })
        expect(presign.json<{ url: string }>().url).toContain(
            STORAGE_PRESIGN_SIGNATURE
        )
        expect(stub.state.storagePresignCalls).toBe(1)
        const presignGetCall = stub.seen
            .filter(
                (request) =>
                    request.path === '/app/v1/runtime/storage/presign/get'
            )
            .at(-1)
        expect(presignGetCall?.validAssertion).toBe(true)
        expect(presignGetCall?.assertionScopes).toEqual(['storage.read'])

        const presignReplay = await unixFetch(
            socketPath,
            '/api/v1/storage/presign/get',
            {
                method: 'POST',
                headers: presignHeaders,
                body: JSON.stringify(presignBody),
            }
        )
        expect(presignReplay.status).toBe(409)
        expect(presignReplay.json()).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_replay_unavailable',
        })
        expect(stub.state.storagePresignCalls).toBe(1)

        const put = await unixFetch(socketPath, '/api/v1/storage/presign/put', {
            method: 'POST',
            headers: {
                ...STORAGE_AUTH_HEADERS,
                'content-type': 'application/json',
                'idempotency-key': 'storage-presign-put-1',
            },
            body: JSON.stringify({ key: 'uploads/b.txt' }),
        })
        expect(put.status).toBe(200)
        expect(put.json()).toMatchObject({
            key: 'uploads/b.txt',
            method: 'PUT',
            ttlSeconds: 300,
        })
        const presignPutCall = stub.seen
            .filter(
                (request) =>
                    request.path === '/app/v1/runtime/storage/presign/put'
            )
            .at(-1)
        expect(presignPutCall?.assertionScopes).toEqual(['storage.write'])

        const invalidKey = await unixFetch(
            socketPath,
            '/api/v1/storage/presign/get',
            {
                method: 'POST',
                headers: {
                    ...STORAGE_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ key: '../escape' }),
            }
        )
        expect(invalidKey.status).toBe(400)
        expect(invalidKey.json()).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_object_key',
        })

        stub.state.storageDown = true
        const down = await unixFetch(socketPath, '/api/v1/storage/volumes', {
            headers: STORAGE_AUTH_HEADERS,
        })
        expect(down.status).toBe(503)
        expect(down.json()).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'domain_unavailable',
        })
        stub.state.storageDown = false

        const redeemHeaders = {
            ...STORAGE_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'storage-redeem-1',
        }
        const redeemBody = { ref: 'bucket-a', ttlSeconds: 900 }
        const redeem = await unixFetch(
            socketPath,
            '/api/v1/storage/credentials/redeem',
            {
                method: 'POST',
                headers: redeemHeaders,
                body: JSON.stringify(redeemBody),
            }
        )
        expect(redeem.status).toBe(200)
        expect(redeem.json()).toMatchObject({
            ref: 'bucket-a',
            status: 'active',
            leaseId: SECRET_LEASE_ID,
            credentials: {
                accessKeyId: STORAGE_ACCESS_KEY,
                secretAccessKey: STORAGE_ACCESS_KEY,
                sessionToken: STORAGE_SESSION_TOKEN,
            },
        })
        expect(stub.state.storageCredentialRedeemCalls).toBe(1)
        const redeemCall = stub.seen
            .filter(
                (request) =>
                    request.path ===
                    '/app/v1/runtime/storage/credentials/redeem'
            )
            .at(-1)
        expect(redeemCall?.assertionScopes).toEqual(['storage.write'])

        const redeemReplay = await unixFetch(
            socketPath,
            '/api/v1/storage/credentials/redeem',
            {
                method: 'POST',
                headers: redeemHeaders,
                body: JSON.stringify(redeemBody),
            }
        )
        expect(redeemReplay.status).toBe(409)
        expect(redeemReplay.json()).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_replay_unavailable',
        })
        expect(stub.state.storageCredentialRedeemCalls).toBe(1)

        const { Effect } = await import('effect')
        const events = await Effect.runPromise(
            bootedRuntime.governance.auditEvents()
        )
        const auditJson = JSON.stringify(events)
        for (const value of SENSITIVE_VALUES) {
            expect(auditJson).not.toContain(value)
        }
        expect(
            (await Effect.runPromise(bootedRuntime.governance.verifyAudit())).ok
        ).toBe(true)

        stub.state.storageCredentialUnconfigured = true
        const unconfigured = await unixFetch(
            socketPath,
            '/api/v1/storage/credentials/redeem',
            {
                method: 'POST',
                headers: {
                    ...STORAGE_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ ref: 'bucket-b' }),
            }
        )
        expect(unconfigured.status).toBe(412)
        expect(unconfigured.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'bucket_unconfigured',
        })
        stub.state.storageCredentialUnconfigured = false
        stub.state.storageCredentialNotFound = true
        const wrongRef = await unixFetch(
            socketPath,
            '/api/v1/storage/credentials/redeem',
            {
                method: 'POST',
                headers: {
                    ...STORAGE_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ ref: 'bucket-missing' }),
            }
        )
        expect(wrongRef.status).toBe(404)
        expect(wrongRef.json()).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'credential_ref_not_found',
        })
        stub.state.storageCredentialNotFound = false
    })

    it('serves database listing, helpers, rotation and branches with idempotency, quota and typed refusals', async () => {
        const list = await unixFetch(socketPath, '/api/v1/databases', {
            headers: DATABASES_AUTH_HEADERS,
        })
        expect(list.status).toBe(200)
        const listBody = list.json<{
            databases: Record<string, unknown>[]
        }>()
        expect(listBody.databases).toHaveLength(1)
        const binding = listBody.databases[0] ?? {}
        expect(binding).not.toHaveProperty('password')
        expect(binding).not.toHaveProperty('connectionString')
        expect(binding).not.toHaveProperty('url')
        const listCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/databases')
            .at(-1)
        expect(listCall?.assertionScopes).toEqual(['database.read'])

        const helper = await unixFetch(
            socketPath,
            `/api/v1/databases/connection-helper?databaseId=${DATABASE_ID}`,
            { headers: DATABASES_AUTH_HEADERS }
        )
        expect(helper.status).toBe(200)
        const helperBody = helper.json<{
            databaseId: string
            helper: Record<string, unknown>
        }>()
        expect(helperBody.databaseId).toBe(DATABASE_ID)
        expect(helperBody.helper).not.toHaveProperty('password')
        expect(helperBody.helper).not.toHaveProperty('url')
        const helperCall = stub.seen
            .filter(
                (request) =>
                    request.path ===
                    '/app/v1/runtime/databases/connection-helper'
            )
            .at(-1)
        expect(helperCall?.url).toContain(`databaseId=${DATABASE_ID}`)
        expect(helperCall?.assertionScopes).toEqual(['database.read'])

        const rotateHeaders = {
            ...DATABASES_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'db-rotate-1',
        }
        const rotateBody = { databaseId: DATABASE_ID }
        const rotate = await unixFetch(
            socketPath,
            '/api/v1/databases/rotate-credentials',
            {
                method: 'POST',
                headers: rotateHeaders,
                body: JSON.stringify(rotateBody),
            }
        )
        expect(rotate.status).toBe(200)
        expect(rotate.json()).toMatchObject({
            databaseId: DATABASE_ID,
            rotated: true,
        })
        const rotateReplay = await unixFetch(
            socketPath,
            '/api/v1/databases/rotate-credentials',
            {
                method: 'POST',
                headers: rotateHeaders,
                body: JSON.stringify(rotateBody),
            }
        )
        expect(rotateReplay.status).toBe(200)
        expect(rotateReplay.json()).toEqual(rotate.json())
        expect(stub.state.databaseRotateCalls).toBe(1)
        const rotateCall = stub.seen
            .filter(
                (request) =>
                    request.path ===
                    '/app/v1/runtime/databases/rotate-credentials'
            )
            .at(-1)
        expect(rotateCall?.assertionScopes).toEqual(['database.write'])

        stub.state.databaseEngineUnsupported = true
        const engineUnsupported = await unixFetch(
            socketPath,
            '/api/v1/databases/rotate-credentials',
            {
                method: 'POST',
                headers: {
                    ...DATABASES_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({}),
            }
        )
        expect(engineUnsupported.status).toBe(412)
        expect(engineUnsupported.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'engine_unsupported',
        })
        stub.state.databaseEngineUnsupported = false

        const branches = await unixFetch(
            socketPath,
            `/api/v1/databases/branches?sourceDatabaseId=${DATABASE_ID}&status=ready&limit=10`,
            { headers: DATABASES_AUTH_HEADERS }
        )
        expect(branches.status).toBe(200)
        expect(branches.json()).toMatchObject({
            sourceDatabaseId: DATABASE_ID,
            branches: [{ id: BRANCH_ID }],
        })
        const branchesCall = stub.seen
            .filter(
                (request) =>
                    request.path === '/app/v1/runtime/databases/branches' &&
                    request.method === 'GET'
            )
            .at(-1)
        expect(branchesCall?.url).toContain(`sourceDatabaseId=${DATABASE_ID}`)
        expect(branchesCall?.url).toContain('status=ready')
        expect(branchesCall?.url).toContain('limit=10')
        expect(branchesCall?.assertionScopes).toEqual(['database.read'])

        const createHeaders = {
            ...DATABASES_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'db-branch-create-1',
        }
        const createBody = { name: 'preview' }
        const created = await unixFetch(
            socketPath,
            '/api/v1/databases/branches',
            {
                method: 'POST',
                headers: createHeaders,
                body: JSON.stringify(createBody),
            }
        )
        expect(created.status).toBe(200)
        expect(created.json()).toMatchObject({
            id: BRANCH_ID,
            name: 'preview',
            mode: 'live',
            status: 'ready',
        })
        const createdReplay = await unixFetch(
            socketPath,
            '/api/v1/databases/branches',
            {
                method: 'POST',
                headers: createHeaders,
                body: JSON.stringify(createBody),
            }
        )
        expect(createdReplay.status).toBe(200)
        expect(createdReplay.json()).toEqual(created.json())
        expect(stub.state.databaseBranchCreateCalls).toBe(1)
        const createCall = stub.seen
            .filter(
                (request) =>
                    request.path === '/app/v1/runtime/databases/branches' &&
                    request.method === 'POST'
            )
            .at(-1)
        expect(createCall?.assertionScopes).toEqual(['database.write'])

        stub.state.databaseBranchQuota = true
        const quota = await unixFetch(
            socketPath,
            '/api/v1/databases/branches',
            {
                method: 'POST',
                headers: {
                    ...DATABASES_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ name: 'over-quota' }),
            }
        )
        expect(quota.status).toBe(429)
        expect(quota.json()).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            reason: 'branch_quota_exceeded',
            retryAfterMs: 3000,
        })
        stub.state.databaseBranchQuota = false

        const deleteHeaders = {
            ...DATABASES_AUTH_HEADERS,
            'idempotency-key': 'db-branch-delete-1',
        }
        const deleted = await unixFetch(
            socketPath,
            `/api/v1/databases/branches/${BRANCH_ID}`,
            { method: 'DELETE', headers: deleteHeaders }
        )
        expect(deleted.status).toBe(200)
        expect(deleted.json()).toEqual({
            deleted: true,
            branchId: BRANCH_ID,
            message: 'Branch deleted',
        })
        const deletedReplay = await unixFetch(
            socketPath,
            `/api/v1/databases/branches/${BRANCH_ID}`,
            { method: 'DELETE', headers: deleteHeaders }
        )
        expect(deletedReplay.status).toBe(200)
        expect(deletedReplay.json()).toEqual(deleted.json())
        expect(stub.state.databaseBranchDeleteCalls).toBe(1)
        const deleteCall = stub.seen
            .filter(
                (request) =>
                    request.method === 'DELETE' &&
                    request.path ===
                        `/app/v1/runtime/databases/branches/${BRANCH_ID}`
            )
            .at(-1)
        expect(deleteCall?.validAssertion).toBe(true)
        expect(deleteCall?.assertionScopes).toEqual(['database.write'])

        stub.state.databaseNotFound = true
        const notOwned = await unixFetch(
            socketPath,
            `/api/v1/databases/branches/${BRANCH_ID}`,
            {
                method: 'DELETE',
                headers: DATABASES_AUTH_HEADERS,
            }
        )
        expect(notOwned.status).toBe(404)
        expect(notOwned.json()).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'database_not_found',
        })
        stub.state.databaseNotFound = false

        const { Effect } = await import('effect')
        const events = await Effect.runPromise(
            bootedRuntime.governance.auditEvents()
        )
        expect(
            events.some(
                (event) =>
                    event.action === 'databases.branches.create' &&
                    event.decision === 'allowed' &&
                    event.status === 200
            )
        ).toBe(true)
        expect(
            events.some(
                (event) =>
                    event.action === 'databases.branches.delete' &&
                    event.decision === 'allowed' &&
                    event.status === 200
            )
        ).toBe(true)
        expect(
            (await Effect.runPromise(bootedRuntime.governance.verifyAudit())).ok
        ).toBe(true)
    })

    it('serves secret metadata, one-shot reads and rotation without persisting or auditing values', async () => {
        const list = await unixFetch(socketPath, '/api/v1/secrets', {
            headers: SECRETS_AUTH_HEADERS,
        })
        expect(list.status).toBe(200)
        const listJson = list.json<{
            secrets: Record<string, unknown>[]
        }>()
        expect(listJson.secrets.length).toBe(2)
        expect(listJson.secrets[0]).not.toHaveProperty('value')
        expect(listJson.secrets[0]).toMatchObject({
            ref: 'DATABASE_URL',
            readable: true,
            rotatable: true,
        })
        expect(JSON.stringify(listJson)).not.toContain(SECRET_VALUE)
        const listCall = stub.seen
            .filter((request) => request.path === '/app/v1/runtime/secrets')
            .at(-1)
        expect(listCall?.assertionScopes).toEqual(['secrets.metadata'])

        const includeValues = await unixFetch(
            socketPath,
            '/api/v1/secrets?includeValues=true',
            { headers: SECRETS_AUTH_HEADERS }
        )
        expect(includeValues.status).toBe(403)
        expect(includeValues.json()).toMatchObject({
            code: 'PERMISSION_DENIED',
            reason: 'include_values_forbidden',
        })

        const readHeaders = {
            ...SECRETS_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'secret-read-1',
        }
        const readBody = { ref: 'DATABASE_URL' }
        const read = await unixFetch(socketPath, '/api/v1/secrets/read', {
            method: 'POST',
            headers: readHeaders,
            body: JSON.stringify(readBody),
        })
        expect(read.status).toBe(200)
        expect(read.json()).toMatchObject({
            ref: 'DATABASE_URL',
            value: SECRET_VALUE,
            lease: { id: SECRET_LEASE_ID, action: 'read' },
        })
        expect(stub.state.secretReads).toBe(1)
        const readCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/secrets/read'
            )
            .at(-1)
        expect(readCall?.assertionScopes).toEqual(['secrets.read'])

        const readReplay = await unixFetch(socketPath, '/api/v1/secrets/read', {
            method: 'POST',
            headers: readHeaders,
            body: JSON.stringify(readBody),
        })
        expect(readReplay.status).toBe(409)
        expect(readReplay.json()).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_replay_unavailable',
        })
        expect(stub.state.secretReads).toBe(1)

        const { Effect } = await import('effect')
        const events = await Effect.runPromise(
            bootedRuntime.governance.auditEvents()
        )
        const auditJson = JSON.stringify(events)
        for (const value of SENSITIVE_VALUES) {
            expect(auditJson).not.toContain(value)
        }

        const rotateHeaders = {
            ...SECRETS_AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'secret-rotate-1',
        }
        const rotateBody = { ref: 'API_KEY' }
        const rotate = await unixFetch(socketPath, '/api/v1/secrets/rotate', {
            method: 'POST',
            headers: rotateHeaders,
            body: JSON.stringify(rotateBody),
        })
        expect(rotate.status).toBe(200)
        expect(rotate.json()).toMatchObject({
            ref: 'API_KEY',
            rotated: true,
            secretVersion: 2,
        })
        const rotateReplay = await unixFetch(
            socketPath,
            '/api/v1/secrets/rotate',
            {
                method: 'POST',
                headers: rotateHeaders,
                body: JSON.stringify(rotateBody),
            }
        )
        expect(rotateReplay.status).toBe(200)
        expect(rotateReplay.json()).toEqual(rotate.json())
        expect(stub.state.secretsRotateCalls).toBe(1)
        const rotateCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/secrets/rotate'
            )
            .at(-1)
        expect(rotateCall?.assertionScopes).toEqual(['secrets.rotate'])

        stub.state.secretsRotationUnsupported = true
        const unsupported = await unixFetch(
            socketPath,
            '/api/v1/secrets/rotate',
            {
                method: 'POST',
                headers: {
                    ...SECRETS_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ ref: 'UNSUPPORTED' }),
            }
        )
        expect(unsupported.status).toBe(412)
        expect(unsupported.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'secret_rotation_unsupported',
        })
        stub.state.secretsRotationUnsupported = false
        stub.state.secretsPlatformBinding = true
        const platformBinding = await unixFetch(
            socketPath,
            '/api/v1/secrets/rotate',
            {
                method: 'POST',
                headers: {
                    ...SECRETS_AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ ref: 'PLATFORM_SIGNING_KEY' }),
            }
        )
        expect(platformBinding.status).toBe(412)
        expect(platformBinding.json()).toMatchObject({
            code: 'FAILED_PRECONDITION',
            reason: 'platform_secret_binding',
        })
        stub.state.secretsPlatformBinding = false
        expect(
            (await Effect.runPromise(bootedRuntime.governance.verifyAudit())).ok
        ).toBe(true)
    })

    it('serves G04 process/job/event procedures with scoped assertions, idempotency and SSE cursors', async () => {
        const list = await unixFetch(socketPath, '/api/v1/processes', {
            headers: AUTH_HEADERS,
        })
        expect(list.status).toBe(200)
        expect(list.json()).toMatchObject({
            serviceId: SERVICE_ID,
            deploymentId: DEPLOYMENT_ID,
            processes: [{ id: PROCESS_ID }],
        })
        const listCall = stub.seen
            .filter(
                (request) =>
                    request.method === 'GET' &&
                    request.path === '/app/v1/runtime/processes'
            )
            .at(-1)
        expect(listCall?.validAssertion).toBe(true)
        expect(listCall?.assertionScopes).toEqual(['processes.read'])

        const createHeaders = {
            ...AUTH_HEADERS,
            'content-type': 'application/json',
            'idempotency-key': 'g04-proc-create-1',
        }
        const createBody = { image: G04_IMAGE, command: ['true'] }
        const create = await unixFetch(socketPath, '/api/v1/processes', {
            method: 'POST',
            headers: createHeaders,
            body: JSON.stringify(createBody),
        })
        expect(create.status).toBe(200)
        expect(create.json()).toMatchObject({ id: PROCESS_ID })
        expect(stub.state.processCreateCalls).toBe(1)
        expect(stub.state.processCreateBodies[0]).toEqual({
            ...createBody,
            ttlSeconds: 3600,
        })
        const createCall = stub.seen
            .filter(
                (request) =>
                    request.method === 'POST' &&
                    request.path === '/app/v1/runtime/processes'
            )
            .at(-1)
        expect(createCall?.validAssertion).toBe(true)
        expect(createCall?.assertionScopes).toEqual(['processes.write'])

        const replay = await unixFetch(socketPath, '/api/v1/processes', {
            method: 'POST',
            headers: createHeaders,
            body: JSON.stringify(createBody),
        })
        expect(replay.status).toBe(200)
        expect(replay.json()).toEqual(create.json())
        expect(stub.state.processCreateCalls).toBe(1)

        const conflict = await unixFetch(socketPath, '/api/v1/processes', {
            method: 'POST',
            headers: createHeaders,
            body: JSON.stringify({ image: G04_IMAGE, command: ['false'] }),
        })
        expect(conflict.status).toBe(409)
        expect(conflict.json()).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_conflict',
        })
        expect(stub.state.processCreateCalls).toBe(1)

        const awaited = await unixFetch(
            socketPath,
            `/api/v1/jobs/${JOB_ID}/await`,
            {
                method: 'POST',
                headers: {
                    ...AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ timeoutMs: 1500 }),
            }
        )
        expect(awaited.status).toBe(200)
        expect(awaited.json()).toMatchObject({ id: JOB_ID, status: 'queued' })
        expect(stub.state.jobAwaitBodies).toEqual([{ timeoutMs: 1500 }])
        const awaitCall = stub.seen
            .filter(
                (request) =>
                    request.path === `/app/v1/runtime/jobs/${JOB_ID}/await`
            )
            .at(-1)
        expect(awaitCall?.assertionScopes).toEqual(['jobs.read'])

        const published = await unixFetch(socketPath, '/api/v1/events', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
                'idempotency-key': 'g04-event-publish-1',
            },
            body: JSON.stringify({
                eventId: 'evt-1',
                type: 'app.deploy.started',
            }),
        })
        expect(published.status).toBe(200)
        expect(published.json()).toMatchObject({
            eventId: 'evt-1',
            type: 'app.deploy.started',
            category: 'custom',
            accepted: true,
        })
        expect(stub.state.eventPublishCalls).toBe(1)
        const publishCall = stub.seen
            .filter(
                (request) =>
                    request.method === 'POST' &&
                    request.path === '/app/v1/runtime/events'
            )
            .at(-1)
        expect(publishCall?.assertionScopes).toEqual(['events.publish'])

        const logs = await unixFetch(
            socketPath,
            `/api/v1/processes/${PROCESS_ID}/logs?tail=5`,
            {
                headers: {
                    ...AUTH_HEADERS,
                    accept: 'text/event-stream',
                    'last-event-id': 'line-0',
                },
            }
        )
        expect(logs.status).toBe(200)
        expect(String(logs.headers['content-type'])).toContain(
            'text/event-stream'
        )
        expect(logs.body).toContain('id: line-1')
        expect(logs.body).toContain('hello process')
        const logsCall = stub.seen
            .filter(
                (request) =>
                    request.path ===
                    `/app/v1/runtime/processes/${PROCESS_ID}/logs`
            )
            .at(-1)
        expect(logsCall?.assertionScopes).toEqual(['processes.read'])
        expect(logsCall).toBeDefined()
        if (logsCall !== undefined) {
            const search = new URL(logsCall.url, 'http://localhost')
                .searchParams
            expect(search.get('after')).toBe('line-0')
            expect(search.get('tail')).toBe('5')
            expect(search.get('limit')).toBe('100')
        }

        const lifecycle = await unixFetch(
            socketPath,
            '/api/v1/events/lifecycle?tail=5&category=lifecycle',
            {
                headers: {
                    ...AUTH_HEADERS,
                    accept: 'text/event-stream',
                    'last-event-id': 'evt_0',
                },
            }
        )
        expect(lifecycle.status).toBe(200)
        expect(lifecycle.body).toContain('evt-1')
        expect(lifecycle.body).toContain(
            `id: ${encodeRuntimeEventCursor({
                sequence: '7',
                publishedAt: FIXED_UPDATED_AT,
            })}`
        )
        const lifecycleCall = stub.seen
            .filter(
                (request) => request.path === '/app/v1/runtime/events/lifecycle'
            )
            .at(-1)
        expect(lifecycleCall?.assertionScopes).toEqual(['events.read'])
        expect(lifecycleCall).toBeDefined()
        if (lifecycleCall !== undefined) {
            const search = new URL(lifecycleCall.url, 'http://localhost')
                .searchParams
            expect(search.get('after')).toBe('evt_0')
            expect(search.get('tail')).toBe('5')
            expect(search.get('category')).toBe('lifecycle')
        }
    })

    it('enforces the mutation quota on logs.emit with 429 and denied audit', async () => {
        let refused = false
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const response = await unixFetch(socketPath, '/api/v1/logs/emit', {
                method: 'POST',
                headers: {
                    ...AUTH_HEADERS,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    lines: [
                        {
                            level: 'info',
                            message: `quota ${String(attempt)}`,
                        },
                    ],
                }),
            })
            if (response.status === 429) {
                const body = response.json<{
                    code?: string
                    reason?: string
                    details?: { reason?: string }
                }>()
                expect(body.code).toBe('RESOURCE_EXHAUSTED')
                expect(body.reason ?? body.details?.reason).toBe(
                    'QUOTA_EXCEEDED'
                )
                const { Effect } = await import('effect')
                const events = await Effect.runPromise(
                    bootedRuntime.governance.auditEvents()
                )
                expect(
                    events.some(
                        (event) =>
                            event.procedure === '/v1/logs/emit' &&
                            event.decision === 'denied' &&
                            event.status === 429
                    )
                ).toBe(true)
                refused = true
                break
            }
            expect(response.status).toBe(200)
        }
        expect(refused).toBe(true)
    })
})
