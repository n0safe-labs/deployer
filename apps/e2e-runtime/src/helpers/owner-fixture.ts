import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'

import { Effect } from 'effect'

import { agentLink, createMeshClient } from '@deployer/mesh-client'
import {
    MESH_WEBSOCKET_PATH,
    type nodeAgentContract,
} from '@deployer/node-agent-contracts'

import { projectServiceContract } from '../../../../packages/contracts/project/index'
import { runtimeContract } from '../../../../packages/contracts/runtime/index'
import { joinServiceMesh } from '../../../../packages/mesh/service/src/index'

import type { ProjectWorkloadConfigSnapshot } from '../../../../packages/contracts/project/modules/workload-config/index'
import type {
    RuntimeWorkloadAppJob,
    RuntimeWorkloadFlagEvaluation,
    RuntimeWorkloadJobEnqueueBody,
    RuntimeWorkloadJobRun,
    RuntimeWorkloadJobSchedule,
} from '../../../../packages/contracts/runtime/modules/workload/index'
import type { ContractRouterClient } from '@orpc/contract'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

export type OwnerFixtureCall = {
    readonly service: 'project' | 'runtime'
    readonly procedure:
        | 'workloadConfig'
        | 'flags'
        | 'jobs'
        | 'jobRuns'
        | 'jobEnqueue'
        | 'jobGet'
    readonly serviceId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly environment: string
    readonly scopes: readonly string[]
}

export type OwnerFixture = {
    readonly origins: { readonly project: string; readonly runtime: string }
    readonly calls: readonly OwnerFixtureCall[]
    readonly stop: () => Promise<void>
}

export type OwnerFixtureOptions = {
    readonly agentSocketPath: string
    readonly secrets: readonly string[]
    readonly heartbeatMs?: number
    readonly readyTimeoutMs?: number
}

const WORKLOAD_TOKEN_ALG = 'HS256'
const WORKLOAD_TOKEN_TYP = 'DEPLOYER-WORKLOAD'
const WORKLOAD_TOKEN_AUD = 'deployer-runtime'
const BASE64URL_PART = /^[A-Za-z0-9_-]+$/
const BEARER_PATTERN = /^bearer[ \t]+(\S+)$/iu
const RUNS_PATH = /^\/workload\/jobs\/([^/]+)\/runs$/
const JOB_PATH = /^\/workload\/jobs\/([^/]+)$/
const JOB_BODY_LIMIT = 64 * 1024
const GENERATED_AT = '2026-12-16T00:00:00.000Z'
const DEFAULT_HEARTBEAT_MS = 5_000
const DEFAULT_READY_TIMEOUT_MS = 20_000
const READY_POLL_MS = 50
const NOT_FOUND_MESSAGE = 'The requested route does not exist'
const UNAUTHORIZED_MESSAGE = 'A valid workload token is required.'

type WorkloadPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly scopes: readonly string[]
}

type WorkloadTokenClaims = {
    readonly sub: string
    readonly deployment: string
    readonly project: string
    readonly environment: string
    readonly scopes: readonly string[]
    readonly exp: number
}

type ParsedWorkloadToken = {
    readonly signingInput: string
    readonly signature: Buffer
    readonly claims: WorkloadTokenClaims
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)

const isStringArray = (value: unknown): value is readonly string[] =>
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')

const decodeBase64urlJson = (part: string): unknown =>
    JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown

const isWorkloadTokenHeader = (value: unknown): boolean =>
    isPlainObject(value) &&
    value.alg === WORKLOAD_TOKEN_ALG &&
    value.typ === WORKLOAD_TOKEN_TYP

const readWorkloadTokenClaims = (
    value: unknown
): WorkloadTokenClaims | undefined => {
    if (!isPlainObject(value)) return undefined
    const { aud, sub, deployment, project, environment, scopes, iat, exp } =
        value
    if (aud !== WORKLOAD_TOKEN_AUD) return undefined
    if (
        typeof sub !== 'string' ||
        sub.length === 0 ||
        typeof deployment !== 'string' ||
        typeof environment !== 'string'
    ) {
        return undefined
    }
    if (!isFiniteNumber(iat) || !isFiniteNumber(exp)) return undefined
    if (!isStringArray(scopes)) return undefined
    if (
        project !== undefined &&
        project !== null &&
        typeof project !== 'string'
    ) {
        return undefined
    }
    return {
        sub,
        deployment,
        project: typeof project === 'string' ? project : '',
        environment,
        scopes,
        exp,
    }
}

const parseWorkloadToken = (token: string): ParsedWorkloadToken | undefined => {
    try {
        const parts = token.split('.')
        if (parts.length !== 3) return undefined
        const [encodedHeader, encodedPayload, encodedSignature] = parts
        if (
            encodedHeader === undefined ||
            encodedPayload === undefined ||
            encodedSignature === undefined ||
            !BASE64URL_PART.test(encodedHeader) ||
            !BASE64URL_PART.test(encodedPayload) ||
            !BASE64URL_PART.test(encodedSignature)
        ) {
            return undefined
        }
        if (!isWorkloadTokenHeader(decodeBase64urlJson(encodedHeader))) {
            return undefined
        }
        const claims = readWorkloadTokenClaims(
            decodeBase64urlJson(encodedPayload)
        )
        if (claims === undefined) return undefined
        return {
            signingInput: `${encodedHeader}.${encodedPayload}`,
            signature: Buffer.from(encodedSignature, 'base64url'),
            claims,
        }
    } catch {
        return undefined
    }
}

const signatureMatches = (
    token: ParsedWorkloadToken,
    secret: string
): boolean => {
    try {
        const expected = createHmac('sha256', Buffer.from(secret, 'utf8'))
            .update(token.signingInput)
            .digest()
        return (
            expected.length === token.signature.length &&
            timingSafeEqual(expected, token.signature)
        )
    } catch {
        return false
    }
}

const verifyWorkloadToken = (
    token: string,
    secrets: readonly string[],
    nowMs: number
): WorkloadPrincipal | null => {
    const parsed = parseWorkloadToken(token)
    if (parsed === undefined) return null
    if (!secrets.some((secret) => signatureMatches(parsed, secret))) return null
    if (parsed.claims.exp * 1000 <= nowMs) return null
    return {
        workloadId: `${parsed.claims.sub}:${parsed.claims.deployment}`,
        serviceId: parsed.claims.sub,
        deploymentId: parsed.claims.deployment,
        projectId: parsed.claims.project,
        environment: parsed.claims.environment,
        scopes: [...parsed.claims.scopes],
    }
}

const writeJson = (
    response: ServerResponse,
    status: number,
    body: unknown
): void => {
    const payload = JSON.stringify(body)
    response.writeHead(status, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
    })
    response.end(payload)
}

type OrpcErrorCode = 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'BAD_REQUEST'

const ORPC_ERROR_STATUS: Record<OrpcErrorCode, number> = {
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    BAD_REQUEST: 400,
}

const writeOrpcError = (
    response: ServerResponse,
    code: OrpcErrorCode,
    message: string
): void => {
    const statusCode = ORPC_ERROR_STATUS[code]
    writeJson(response, statusCode, {
        defined: true,
        code,
        message,
        data: { statusCode, code, message, orpcCode: code },
    })
}

const bearerTokenOf = (value: unknown): string | undefined => {
    let raw: string | undefined
    if (typeof value === 'string') {
        raw = value
    } else if (Array.isArray(value) && value.length === 1) {
        const only: unknown = value[0]
        if (typeof only === 'string') raw = only
    }
    if (raw === undefined) return undefined
    return BEARER_PATTERN.exec(raw.trim())?.[1]
}

const authenticate = (
    request: IncomingMessage,
    response: ServerResponse,
    secrets: readonly string[],
    scope: string
): WorkloadPrincipal | undefined => {
    const token = bearerTokenOf(request.headers.authorization)
    const principal =
        token === undefined
            ? null
            : verifyWorkloadToken(token, secrets, Date.now())
    if (principal === null) {
        writeOrpcError(response, 'UNAUTHORIZED', UNAUTHORIZED_MESSAGE)
        return undefined
    }
    if (!principal.scopes.includes(scope)) {
        writeOrpcError(
            response,
            'FORBIDDEN',
            `Workload token is missing required scope: ${scope}`
        )
        return undefined
    }
    return principal
}

const recordCall = (
    calls: OwnerFixtureCall[],
    service: OwnerFixtureCall['service'],
    procedure: OwnerFixtureCall['procedure'],
    principal: WorkloadPrincipal
): void => {
    calls.push({
        service,
        procedure,
        serviceId: principal.serviceId,
        projectId: principal.projectId,
        deploymentId: principal.deploymentId,
        environment: principal.environment,
        scopes: [...principal.scopes],
    })
}

const flagEvaluation = (key: string): RuntimeWorkloadFlagEvaluation => {
    if (key === 'new-ui') {
        return {
            key: 'new-ui',
            value: true,
            kind: 'boolean',
            source: 'flag',
            reason: 'matched',
            flagId: 'flag-new-ui',
            scopeKind: 'project',
        }
    }
    if (key === 'beta') {
        return {
            key: 'beta',
            value: false,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        }
    }
    return {
        key,
        value: false,
        kind: 'boolean',
        source: 'fallback',
        reason: 'unknown',
        flagId: null,
        scopeKind: null,
    }
}

const ALL_FLAGS = ['new-ui', 'beta'].map(flagEvaluation)

const parseFlagKeys = (raw: string): readonly string[] => {
    const keys = new Set<string>()
    for (const part of raw.split(',')) {
        const key = part.trim()
        if (key.length > 0) keys.add(key)
    }
    return [...keys]
}

const jobScheduleFor = (serviceId: string): RuntimeWorkloadJobSchedule => ({
    id: 'job-1',
    serviceId,
    name: 'job-1',
    enabled: true,
    kind: 'cron',
    expression: '0 * * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'echo job-1',
    steps: null,
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 0,
    timeoutSeconds: 60,
    ttlSeconds: 300,
    rowVersion: 1,
    refusal: null,
    nextRunAt: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
})

const JOB_RUN: RuntimeWorkloadJobRun = {
    id: 'run-1',
    scheduleId: 'job-1',
    status: 'success',
    trigger: 'manual',
    actor: null,
    scheduledFor: null,
    attempt: 1,
    hasLogs: false,
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    exitCode: 0,
    containerId: null,
    error: null,
    createdAt: '2026-12-16T00:00:00.000Z',
}

const parseRunsLimit = (raw: string | null): number | undefined => {
    if (raw === null) return 50
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) return undefined
    const value = Number(trimmed)
    if (!Number.isInteger(value) || value < 1 || value > 200) return undefined
    return value
}

const decodePathSegment = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

const handleProjectRequest = (
    request: IncomingMessage,
    response: ServerResponse,
    secrets: readonly string[],
    calls: OwnerFixtureCall[]
): void => {
    if (request.method !== 'GET') {
        writeOrpcError(response, 'NOT_FOUND', NOT_FOUND_MESSAGE)
        return
    }
    const url = new URL(request.url ?? '/', 'http://owner-fixture')
    if (url.pathname !== '/workload/config') {
        writeOrpcError(response, 'NOT_FOUND', NOT_FOUND_MESSAGE)
        return
    }
    const principal = authenticate(request, response, secrets, 'config.read')
    if (principal === undefined) return
    const snapshot: ProjectWorkloadConfigSnapshot = {
        deploymentId: principal.deploymentId,
        serviceId: principal.serviceId,
        projectId: principal.projectId,
        environment: principal.environment,
        environmentId: 'env-e2e',
        environmentName: 'Production',
        environmentKind: 'production',
        variables: [
            {
                key: 'APP_MODE',
                source: 'environment',
                scope: 'both',
                secret: false,
                value: 'production',
            },
            {
                key: 'DATABASE_URL',
                source: 'project',
                scope: 'runtime',
                secret: true,
                value: null,
            },
        ],
        generatedAt: GENERATED_AT,
    }
    recordCall(calls, 'project', 'workloadConfig', principal)
    writeJson(response, 200, snapshot)
}

type JobFixtureStore = {
    readonly jobs: Map<string, RuntimeWorkloadAppJob>
    readonly byIdempotency: Map<string, RuntimeWorkloadAppJob>
    sequence: number
}

const newJobStore = (): JobFixtureStore => ({
    jobs: new Map(),
    byIdempotency: new Map(),
    sequence: 1,
})

const JOB_CREATED_AT = '2026-12-16T00:00:00.000Z'
const JOB_EXPIRES_AT = '2026-12-16T01:00:00.000Z'

const makeAppJob = (
    principal: WorkloadPrincipal,
    input: RuntimeWorkloadJobEnqueueBody,
    id: string
): RuntimeWorkloadAppJob => ({
    id,
    serviceId: principal.serviceId,
    deploymentId: principal.deploymentId,
    status: 'queued',
    command: input.command,
    result: null,
    error: null,
    attempt: 1,
    maxAttempts: 1,
    timeoutSeconds: input.timeoutSeconds ?? 60,
    ttlSeconds: 360,
    createdAt: JOB_CREATED_AT,
    startedAt: null,
    finishedAt: null,
    expiresAt: JOB_EXPIRES_AT,
})

const seedJobFor = (
    store: JobFixtureStore,
    principal: WorkloadPrincipal
): RuntimeWorkloadAppJob => {
    const existing = [...store.jobs.values()].find(
        (job) => job.id === 'job-1' && job.serviceId === principal.serviceId
    )
    if (existing !== undefined) return existing
    const seeded: RuntimeWorkloadAppJob = {
        id: 'job-1',
        serviceId: principal.serviceId,
        deploymentId: principal.deploymentId,
        status: 'queued',
        command: 'echo job-1',
        result: null,
        error: null,
        attempt: 1,
        maxAttempts: 1,
        timeoutSeconds: 60,
        ttlSeconds: 360,
        createdAt: JOB_CREATED_AT,
        startedAt: null,
        finishedAt: null,
        expiresAt: JOB_EXPIRES_AT,
    }
    store.jobs.set(seeded.id, seeded)
    return seeded
}

const readBody = async (request: IncomingMessage): Promise<unknown> => {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk as string, 'utf8')
        size += buffer.length
        if (size > JOB_BODY_LIMIT) throw new Error('body too large')
        chunks.push(buffer)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    return text.length === 0 ? undefined : (JSON.parse(text) as unknown)
}

const isEnqueueBody = (
    value: unknown
): value is RuntimeWorkloadJobEnqueueBody =>
    isPlainObject(value) &&
    typeof value.command === 'string' &&
    value.command.trim().length > 0 &&
    value.command.length <= 1024 &&
    (value.idempotencyKey === undefined ||
        (typeof value.idempotencyKey === 'string' &&
            value.idempotencyKey.length > 0 &&
            value.idempotencyKey.length <= 200)) &&
    (value.timeoutSeconds === undefined ||
        (typeof value.timeoutSeconds === 'number' &&
            Number.isInteger(value.timeoutSeconds) &&
            value.timeoutSeconds >= 1 &&
            value.timeoutSeconds <= 3600))

const handleRuntimeRequest = async (
    request: IncomingMessage,
    response: ServerResponse,
    secrets: readonly string[],
    calls: OwnerFixtureCall[],
    jobStore: JobFixtureStore
): Promise<void> => {
    const url = new URL(request.url ?? '/', 'http://owner-fixture')
    if (request.method === 'POST' && url.pathname === '/workload/jobs') {
        const principal = authenticate(request, response, secrets, 'jobs.run')
        if (principal === undefined) return
        let raw: unknown
        try {
            raw = await readBody(request)
        } catch {
            writeOrpcError(response, 'BAD_REQUEST', 'Invalid job body')
            return
        }
        if (!isEnqueueBody(raw)) {
            writeOrpcError(response, 'BAD_REQUEST', 'Missing job command')
            return
        }
        const key =
            raw.idempotencyKey === undefined
                ? undefined
                : `${principal.serviceId}:${raw.idempotencyKey}`
        const existing =
            key === undefined ? undefined : jobStore.byIdempotency.get(key)
        if (existing !== undefined) {
            recordCall(calls, 'runtime', 'jobEnqueue', principal)
            writeJson(response, 200, existing)
            return
        }
        jobStore.sequence += 1
        const job = makeAppJob(
            principal,
            raw,
            `job-enqueued-${String(jobStore.sequence)}`
        )
        jobStore.jobs.set(job.id, job)
        if (key !== undefined) jobStore.byIdempotency.set(key, job)
        recordCall(calls, 'runtime', 'jobEnqueue', principal)
        writeJson(response, 200, job)
        return
    }
    if (request.method !== 'GET') {
        writeOrpcError(response, 'NOT_FOUND', NOT_FOUND_MESSAGE)
        return
    }
    if (url.pathname === '/workload/flags') {
        const principal = authenticate(request, response, secrets, 'flags.read')
        if (principal === undefined) return
        const rawKeys = url.searchParams.get('keys')
        const evaluations =
            rawKeys === null
                ? ALL_FLAGS
                : parseFlagKeys(rawKeys).map(flagEvaluation)
        recordCall(calls, 'runtime', 'flags', principal)
        writeJson(response, 200, {
            evaluations,
            generatedAt: GENERATED_AT,
        })
        return
    }
    if (url.pathname === '/workload/jobs') {
        const principal = authenticate(request, response, secrets, 'jobs.read')
        if (principal === undefined) return
        recordCall(calls, 'runtime', 'jobs', principal)
        writeJson(response, 200, {
            jobs: [jobScheduleFor(principal.serviceId)],
        })
        return
    }
    const jobMatch = JOB_PATH.exec(url.pathname)
    if (jobMatch !== null) {
        const principal = authenticate(request, response, secrets, 'jobs.run')
        if (principal === undefined) return
        const id = decodePathSegment(jobMatch[1] ?? '')
        const job =
            id === 'job-1'
                ? seedJobFor(jobStore, principal)
                : jobStore.jobs.get(id)
        if (job?.serviceId !== principal.serviceId) {
            writeOrpcError(response, 'NOT_FOUND', `Job '${id}' not found`)
            return
        }
        recordCall(calls, 'runtime', 'jobGet', principal)
        writeJson(response, 200, job)
        return
    }
    const runsMatch = RUNS_PATH.exec(url.pathname)
    if (runsMatch !== null) {
        const principal = authenticate(request, response, secrets, 'jobs.read')
        if (principal === undefined) return
        const id = decodePathSegment(runsMatch[1] ?? '')
        if (id !== 'job-1') {
            writeOrpcError(response, 'NOT_FOUND', `Schedule '${id}' not found`)
            return
        }
        const limit = parseRunsLimit(url.searchParams.get('limit'))
        if (limit === undefined) {
            writeOrpcError(
                response,
                'BAD_REQUEST',
                'limit must be an integer between 1 and 200'
            )
            return
        }
        recordCall(calls, 'runtime', 'jobRuns', principal)
        writeJson(response, 200, { runs: [JOB_RUN].slice(0, limit) })
        return
    }
    writeOrpcError(response, 'NOT_FOUND', NOT_FOUND_MESSAGE)
}

type NodeAgentRouterClient = ContractRouterClient<typeof nodeAgentContract>

const sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
    })

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const listen = (server: Server): Promise<number> =>
    new Promise<number>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject)
            resolve((server.address() as AddressInfo).port)
        })
    })

const closeServer = async (server: Server): Promise<void> => {
    if (!server.listening) return
    await new Promise<void>((resolve) => {
        server.close(() => {
            resolve()
        })
        // Pooled mesh links keep connections alive; do not let one hold the fixture open.
        ;(
            server as { closeAllConnections?: () => void }
        ).closeAllConnections?.()
    })
}

const waitForDirectory = async (
    agentSocketPath: string,
    timeoutMs: number
): Promise<void> => {
    const link = agentLink(agentSocketPath)
    const client = createMeshClient<NodeAgentRouterClient>(link)
    const deadline = Date.now() + timeoutMs
    try {
        for (;;) {
            try {
                await Effect.runPromise(
                    client.directory.resolve({ service: 'project' })
                )
                await Effect.runPromise(
                    client.directory.resolve({ service: 'runtime' })
                )
                return
            } catch (error) {
                if (Date.now() >= deadline) {
                    throw new Error(
                        `owner fixture services project/runtime did not resolve through the node-agent at ${agentSocketPath} within ${String(timeoutMs)}ms: ${messageOf(error)}`,
                        { cause: error }
                    )
                }
            }
            await sleep(READY_POLL_MS)
        }
    } finally {
        await link.closeAll().catch(() => undefined)
    }
}

export async function startOwnerFixture(
    options: OwnerFixtureOptions
): Promise<OwnerFixture> {
    if (options.secrets.length === 0) {
        throw new Error(
            'startOwnerFixture requires at least one workload token secret'
        )
    }
    const secrets = [...options.secrets]
    const calls: OwnerFixtureCall[] = []
    const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS
    const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS

    const projectServer = createServer((request, response) => {
        handleProjectRequest(request, response, secrets, calls)
    })
    const jobStore = newJobStore()
    const runtimeServer = createServer((request, response) => {
        void handleRuntimeRequest(
            request,
            response,
            secrets,
            calls,
            jobStore
        ).catch(() => {
            if (!response.headersSent) {
                writeJson(response, 500, {
                    defined: false,
                    code: 'INTERNAL_SERVER_ERROR',
                    message: 'Owner fixture failed',
                })
            } else {
                response.destroy()
            }
        })
    })

    let projectMembership: ReturnType<typeof joinServiceMesh> | undefined
    let runtimeMembership: ReturnType<typeof joinServiceMesh> | undefined
    let stopping: Promise<void> | null = null

    const stop = (): Promise<void> => {
        stopping ??= (async () => {
            await projectMembership?.stop().catch(() => undefined)
            await runtimeMembership?.stop().catch(() => undefined)
            await closeServer(projectServer)
            await closeServer(runtimeServer)
        })()
        return stopping
    }

    try {
        const projectPort = await listen(projectServer)
        const runtimePort = await listen(runtimeServer)
        const projectOrigin = `http://127.0.0.1:${String(projectPort)}`
        const runtimeOrigin = `http://127.0.0.1:${String(runtimePort)}`

        projectMembership = joinServiceMesh({
            service: 'project',
            replicaId: 'project-owner-1',
            server: projectServer,
            contracts: [projectServiceContract as never],
            loopbackOrigin: projectOrigin,
            agentSocketPath: options.agentSocketPath,
            advertiseUrl: `ws://127.0.0.1:${String(projectPort)}${MESH_WEBSOCKET_PATH}`,
            heartbeatMs,
        })
        runtimeMembership = joinServiceMesh({
            service: 'runtime',
            replicaId: 'runtime-owner-1',
            server: runtimeServer,
            contracts: [runtimeContract as never],
            loopbackOrigin: runtimeOrigin,
            agentSocketPath: options.agentSocketPath,
            advertiseUrl: `ws://127.0.0.1:${String(runtimePort)}${MESH_WEBSOCKET_PATH}`,
            heartbeatMs,
        })

        await waitForDirectory(options.agentSocketPath, readyTimeoutMs)

        return {
            origins: { project: projectOrigin, runtime: runtimeOrigin },
            calls,
            stop,
        }
    } catch (error) {
        await stop().catch(() => undefined)
        throw new Error(
            `Could not start the owner fixture: ${messageOf(error)}`,
            { cause: error }
        )
    }
}
