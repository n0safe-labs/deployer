import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { OpenAPIHandler } from '@orpc/openapi/node'
import { implement, withEventMeta } from '@orpc/server'

import {
    runtimeDiscoveryContract,
    runtimeLogsContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'
import type {
    RuntimeFeature,
    RuntimeLogLine,
    RuntimeLogsPage,
} from '@deployer/runtime-app-contracts'

import { runtimeAppContract } from '../contract'

type FakeWhoami = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly scopes: string[]
    readonly protocolVersion: 1
}

type FakeInfo = {
    readonly protocolVersion: 1
    readonly minProtocolVersion: 1
    readonly maxProtocolVersion: 1
    readonly features: RuntimeFeature[]
}

type FakeService = {
    readonly name: string
    readonly endpoint: string
    readonly healthy: boolean
    readonly replicas: number
    readonly deploymentId: string | null
}

const DEFAULT_TOKEN = 'test-token'

const CANONICAL_STATUS: Record<string, number> = {
    INVALID_ARGUMENT: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    FAILED_PRECONDITION: 412,
    RESOURCE_EXHAUSTED: 429,
    UNAVAILABLE: 503,
    DEADLINE_EXCEEDED: 504,
    INTERNAL: 500,
    ABORTED: 408,
}

const ERROR_STATUS_MAP: Record<string, number> = {
    ...CANONICAL_STATUS,
    BAD_REQUEST: 400,
    VALIDATION_ERROR: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    PRECONDITION_FAILED: 412,
    TOO_MANY_REQUESTS: 429,
    PAYLOAD_TOO_LARGE: 413,
    BAD_GATEWAY: 503,
    SERVICE_UNAVAILABLE: 503,
    GATEWAY_TIMEOUT: 504,
    REQUEST_TIMEOUT: 504,
    INTERNAL_SERVER_ERROR: 500,
    CLIENT_CLOSED_REQUEST: 408,
}

const WIRE_CODE: Record<string, string> = {
    BAD_REQUEST: 'INVALID_ARGUMENT',
    VALIDATION_ERROR: 'INVALID_ARGUMENT',
    UNAUTHORIZED: 'UNAUTHENTICATED',
    FORBIDDEN: 'PERMISSION_DENIED',
    PRECONDITION_FAILED: 'FAILED_PRECONDITION',
    TOO_MANY_REQUESTS: 'RESOURCE_EXHAUSTED',
    PAYLOAD_TOO_LARGE: 'RESOURCE_EXHAUSTED',
    BAD_GATEWAY: 'UNAVAILABLE',
    SERVICE_UNAVAILABLE: 'UNAVAILABLE',
    GATEWAY_TIMEOUT: 'DEADLINE_EXCEEDED',
    REQUEST_TIMEOUT: 'DEADLINE_EXCEEDED',
    INTERNAL_SERVER_ERROR: 'INTERNAL',
    CLIENT_CLOSED_REQUEST: 'ABORTED',
}

// Defaults mirror the frozen conformance fixtures so protocol vectors can
// run against this fake agent without special-casing their expected payloads.
const DEFAULT_WHOAMI: FakeWhoami = {
    workloadId: 'wl_conformance',
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    projectId: 'prj_conformance',
    environment: 'test',
    node: 'node_conformance',
    scopes: ['identity', 'discovery', 'logs.read'],
    protocolVersion: 1,
}

const DEFAULT_SERVICES: readonly FakeService[] = [
    {
        name: 'worker',
        endpoint: 'http://worker:3000',
        healthy: true,
        replicas: 2,
        deploymentId: null,
    },
    {
        name: 'api',
        endpoint: 'http://api:3000',
        healthy: true,
        replicas: 1,
        deploymentId: 'dep_conformance',
    },
]

const DEFAULT_LOG_LINES: readonly RuntimeLogLine[] = [
    {
        id: 'cur_1',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:01.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'hello world',
    },
    {
        id: 'cur_2',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:02.000Z',
        stream: 'stdout',
        level: 'warn',
        text: 'warn line',
    },
    {
        id: 'cur_3',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:03.000Z',
        stream: 'stderr',
        level: 'error',
        text: 'error line',
    },
    {
        id: 'cur_4',
        containerId: 'cid_conformance',
        containerName: 'web',
        at: '2026-01-01T00:00:04.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'second info',
    },
]

type BuiltinToken =
    | {
          readonly kind: 'principal'
          readonly scopes: readonly string[]
      }
    | { readonly kind: 'reject'; readonly reason: string }

const BUILTIN_TOKENS: Readonly<Record<string, BuiltinToken>> = {
    'test-token': {
        kind: 'principal',
        scopes: ['identity', 'discovery', 'logs.read'],
    },
    tok_valid: {
        kind: 'principal',
        scopes: ['identity', 'discovery', 'logs.read'],
    },
    tok_limited: { kind: 'principal', scopes: ['identity'] },
    tok_expired: { kind: 'reject', reason: 'WORKLOAD_TOKEN_EXPIRED' },
    tok_wrong_audience: {
        kind: 'reject',
        reason: 'WORKLOAD_TOKEN_UNSUPPORTED',
    },
    tok_wrong_deployment: {
        kind: 'reject',
        reason: 'WORKLOAD_TOKEN_WRONG_DEPLOYMENT',
    },
    tok_wrong_node: { kind: 'reject', reason: 'WORKLOAD_TOKEN_WRONG_NODE' },
    tok_revoked: { kind: 'reject', reason: 'WORKLOAD_CREDENTIAL_REVOKED' },
}

export type FakeStreamFault = {
    /** Never send any frame; keep the connection open until aborted. */
    readonly silent?: boolean
    /** Send this many matching lines, then destroy the connection. */
    readonly dropAfterEvents?: number
}

export type FakeRuntimeAgentOptions = {
    /** Explicit socket path; its parent directory must exist. */
    readonly socketPath?: string
    /** Expected bearer token; `null` disables the auth check. */
    readonly token?: string | null
    /** Features advertised by `meta.info` (default identity, discovery, logs). */
    readonly features?: readonly RuntimeFeature[]
    /** Feature names whose procedures answer 412 FAILED_PRECONDITION. */
    readonly rejectFeatures?: readonly string[]
    /** Version range enforced by the transport; defaults to 1..1. */
    readonly protocol?: {
        readonly minVersion?: number
        readonly maxVersion?: number
        readonly enforce?: boolean
    }
    readonly whoami?: Partial<FakeWhoami>
    readonly services?: readonly FakeService[]
    readonly logLines?: readonly RuntimeLogLine[]
    /** Body-size limit in bytes; defaults to the protocol's 16 MiB. */
    readonly bodyLimitBytes?: number
    /** Per stream connection fault script, indexed by stream attempt. */
    readonly streamFaults?: readonly FakeStreamFault[]
    /** Simulated extra latency for every request handler (milliseconds). */
    readonly delayMs?: number
}

export type FakeAgentRequest = {
    readonly method: string
    readonly url: string
    readonly headers: IncomingHttpHeaders
}

export class FakeAgentUnavailableError extends Error {
    readonly code = 'FAKE_AGENT_UNAVAILABLE'
    readonly socketPath: string

    constructor(socketPath: string, message?: string) {
        super(
            message ??
                `The fake runtime agent cannot bind "${socketPath}": its parent directory does not exist.`
        )
        this.name = 'FakeAgentUnavailableError'
        this.socketPath = socketPath
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonicalCode(raw: string): string {
    if (raw in CANONICAL_STATUS) return raw
    return WIRE_CODE[raw] ?? raw
}

function encodeCanonicalError(error: {
    readonly code: unknown
    readonly message: string
    readonly data?: unknown
}): Record<string, unknown> {
    const rawCode = String(error.code)
    const code = canonicalCode(rawCode)
    const data = isRecord(error.data) ? error.data : undefined
    const details = isRecord(data?.details) ? data.details : undefined
    const detailsRecord = isRecord(data) ? data : undefined
    return {
        code,
        message: error.message,
        ...(typeof data?.requestId === 'string'
            ? { requestId: data.requestId }
            : detailsRecord?.requestId !== undefined &&
                typeof detailsRecord.requestId === 'string'
              ? { requestId: detailsRecord.requestId }
              : {}),
        ...(data?.reason !== undefined && typeof data.reason === 'string'
            ? { reason: data.reason }
            : {}),
        ...(typeof data?.retryable === 'boolean'
            ? { retryable: data.retryable }
            : {}),
        ...(typeof data?.retryAfterMs === 'number'
            ? { retryAfterMs: data.retryAfterMs }
            : {}),
        ...(details === undefined ? {} : { details }),
        ...(error.data === undefined ? {} : { data: error.data }),
    }
}

function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
    if (signal === undefined) return new Promise<void>(() => undefined)
    if (signal.aborted) return Promise.resolve()
    return new Promise<void>((resolve) => {
        signal.addEventListener(
            'abort',
            () => {
                resolve()
            },
            { once: true }
        )
    })
}

function writeJson(
    response: import('node:http').ServerResponse,
    status: number,
    body: unknown
): void {
    const text = JSON.stringify(body)
    response.writeHead(status, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(text, 'utf8')),
    })
    response.end(text)
}

/**
 * A fake runtime agent that is real on the wire: a `node:http` server on a
 * Unix socket serving the real `runtimeAppContract` through `OpenAPIHandler`.
 *
 * The fake implements the protocol v1 transport rules itself (version header
 * and 426, bearer auth, body limit, canonical error envelope, SSE stream with
 * cursor/`Last-Event-ID` resume) so SDK tests exercise sockets and framing, not
 * a mocked fetch.
 */
export class FakeRuntimeAgent {
    readonly socketPath: string
    readonly token: string | null
    readonly requests: FakeAgentRequest[]
    private readonly server: Server
    private readonly directory: string | undefined
    private closed = false
    private closePromise: Promise<void> | undefined

    private constructor(
        socketPath: string,
        token: string | null,
        server: Server,
        directory: string | undefined,
        requests: FakeAgentRequest[]
    ) {
        this.socketPath = socketPath
        this.token = token
        this.server = server
        this.directory = directory
        this.requests = requests
    }

    static async start(
        options: FakeRuntimeAgentOptions = {}
    ): Promise<FakeRuntimeAgent> {
        let directory: string | undefined
        let socketPath: string
        if (options.socketPath !== undefined) {
            socketPath = options.socketPath
            if (!existsSync(dirname(socketPath))) {
                throw new FakeAgentUnavailableError(socketPath)
            }
            if (existsSync(socketPath)) {
                rmSync(socketPath, { force: true })
            }
        } else {
            directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-agent-'))
            socketPath = join(directory, 'runtime.sock')
        }

        const token =
            options.token === undefined ? DEFAULT_TOKEN : options.token
        const allowBuiltinTokens = options.token === undefined
        const features: readonly RuntimeFeature[] = options.features ?? [
            'identity',
            'discovery',
            'logs',
        ]
        const rejectFeatures = new Set(options.rejectFeatures ?? [])
        const protocol = {
            minVersion: options.protocol?.minVersion ?? 1,
            maxVersion: options.protocol?.maxVersion ?? 1,
            enforce: options.protocol?.enforce ?? true,
        }
        const whoami: FakeWhoami = {
            ...DEFAULT_WHOAMI,
            ...options.whoami,
            protocolVersion: 1,
        }
        const services = options.services ?? DEFAULT_SERVICES
        const logLines = options.logLines ?? DEFAULT_LOG_LINES
        const bodyLimitBytes = options.bodyLimitBytes ?? 16 * 1024 * 1024
        const delayMs = options.delayMs ?? 0
        let streamConnections = 0
        const featureRefusal = (
            feature: RuntimeFeature
        ): {
            statusCode: number
            code: 'FAILED_PRECONDITION'
            message: string
            orpcCode: 'FAILED_PRECONDITION'
            details: {
                feature: RuntimeFeature
                supportedFeatures: readonly RuntimeFeature[]
            }
        } => ({
            statusCode: 412,
            code: 'FAILED_PRECONDITION',
            message: `Runtime feature "${feature}" is not available on this agent.`,
            orpcCode: 'FAILED_PRECONDITION',
            details: { feature, supportedFeatures: features },
        })

        const assertFeature = (
            errors: {
                FAILED_PRECONDITION(input: {
                    message: string
                    data: unknown
                }): Error
            },
            feature: RuntimeFeature
        ): void => {
            if (!rejectFeatures.has(feature)) return
            const data = featureRefusal(feature)
            throw errors.FAILED_PRECONDITION({
                message: data.message,
                data,
            })
        }

        const router = implement(runtimeAppContract).router({
            meta: {
                info: implement(runtimeMetaContract.info).handler(async () => {
                    if (delayMs > 0) {
                        await new Promise((resolve) =>
                            setTimeout(resolve, delayMs)
                        )
                    }
                    const info: FakeInfo = {
                        protocolVersion: 1,
                        minProtocolVersion: 1,
                        maxProtocolVersion: 1,
                        features: [...features],
                    }
                    return info
                }),
                whoami: implement(runtimeMetaContract.whoami).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'identity')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        return scopes === undefined
                            ? whoami
                            : { ...whoami, scopes: [...scopes] }
                    }
                ),
            },
            discovery: {
                resolve: implement(runtimeDiscoveryContract.resolve).handler(
                    ({ input, errors, context }) => {
                        const requestId = (context as { requestId?: string })
                            .requestId
                        assertFeature(errors, 'discovery')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('discovery')
                        ) {
                            const message =
                                'Workload token lacks required scope: discovery'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                    ...(requestId === undefined
                                        ? {}
                                        : { requestId }),
                                },
                            })
                        }
                        const found = services.find(
                            (service) => service.name === input.params.name
                        )
                        if (found === undefined) {
                            const message = `Unknown service: '${input.params.name}'`
                            throw errors.NOT_FOUND({
                                message,
                                data: {
                                    statusCode: 404,
                                    code: 'NOT_FOUND',
                                    message,
                                    orpcCode: 'NOT_FOUND',
                                    ...(requestId === undefined
                                        ? {}
                                        : { requestId }),
                                },
                            })
                        }
                        return found
                    }
                ),
                list: implement(runtimeDiscoveryContract.list).handler(
                    ({ errors, context }) => {
                        assertFeature(errors, 'discovery')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('discovery')
                        ) {
                            const message =
                                'Workload token lacks required scope: discovery'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        return { services: [...services] }
                    }
                ),
            },
            logs: {
                query: implement(runtimeLogsContract.query).handler(
                    ({ input, errors, context }) => {
                        assertFeature(errors, 'logs')
                        const scopes = (
                            context as { readonly scopes?: readonly string[] }
                        ).scopes
                        if (
                            scopes !== undefined &&
                            !scopes.includes('logs.read')
                        ) {
                            const message =
                                'Workload token lacks required scope: logs.read'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        const query =
                            (
                                input as {
                                    query?: {
                                        limit?: number
                                        since?: Date
                                    }
                                }
                            ).query ?? {}
                        const limit = query.limit ?? 300
                        const since =
                            query.since instanceof Date
                                ? query.since.getTime()
                                : undefined
                        const filtered = logLines.filter(
                            (line) =>
                                since === undefined ||
                                Date.parse(line.at) >= since
                        )
                        const page: RuntimeLogsPage = {
                            lines: filtered.slice(0, limit),
                            truncated: filtered.length > limit,
                        }
                        return page
                    }
                ),
                stream: implement(runtimeLogsContract.stream).handler(
                    async function* ({
                        input,
                        errors,
                        lastEventId,
                        signal,
                        context,
                    }) {
                        assertFeature(errors, 'logs')
                        const rawContext = context as {
                            readonly streamIndex?: number
                            readonly url?: string
                            readonly scopes?: readonly string[]
                        }
                        if (
                            rawContext.scopes !== undefined &&
                            !rawContext.scopes.includes('logs.read')
                        ) {
                            const message =
                                'Workload token lacks required scope: logs.read'
                            throw errors.PERMISSION_DENIED({
                                message,
                                data: {
                                    statusCode: 403,
                                    code: 'PERMISSION_DENIED',
                                    message,
                                    orpcCode: 'PERMISSION_DENIED',
                                },
                            })
                        }
                        const connection = rawContext.streamIndex ?? 0
                        const fault = options.streamFaults?.[connection]
                        if (fault?.silent === true) {
                            await waitForAbort(signal)
                            return
                        }
                        const query =
                            (
                                input as {
                                    query?: {
                                        level?: RuntimeLogLine['level']
                                        stream?: RuntimeLogLine['stream']
                                        after?: string
                                        tail?: number
                                        follow?: boolean
                                    }
                                }
                            ).query ?? {}
                        // z.coerce.boolean("false") is true in Zod, so read the
                        // wire query directly to honor the frozen follow=false.
                        const rawFollow =
                            rawContext.url === undefined
                                ? null
                                : new URL(
                                      rawContext.url,
                                      'http://deployer'
                                  ).searchParams.get('follow')
                        const follow =
                            rawFollow === null
                                ? (query.follow ?? true)
                                : !(rawFollow === 'false' || rawFollow === '0')
                        let lines = [...logLines]
                        if (query.level !== undefined) {
                            lines = lines.filter(
                                (line) => line.level === query.level
                            )
                        }
                        if (query.stream !== undefined) {
                            lines = lines.filter(
                                (line) => line.stream === query.stream
                            )
                        }
                        const cursor =
                            query.after !== undefined && query.after !== ''
                                ? query.after
                                : lastEventId
                        let start = 0
                        if (cursor !== undefined && cursor !== '') {
                            const match = /^cur_([0-9]+)$/u.exec(cursor)
                            if (match === null) {
                                const message = 'Invalid log stream cursor'
                                throw errors.INVALID_ARGUMENT({
                                    message,
                                    data: {
                                        statusCode: 400,
                                        code: 'INVALID_ARGUMENT',
                                        message,
                                        orpcCode: 'INVALID_ARGUMENT',
                                        reason: 'invalid_cursor',
                                    },
                                })
                            }
                            const numeric = Number.parseInt(match[1] ?? '', 10)
                            if (!Number.isSafeInteger(numeric) || numeric < 1) {
                                const message =
                                    'The log stream cursor is beyond retention'
                                throw errors.FAILED_PRECONDITION({
                                    message,
                                    data: {
                                        statusCode: 412,
                                        code: 'FAILED_PRECONDITION',
                                        message,
                                        orpcCode: 'FAILED_PRECONDITION',
                                        reason: 'cursor_expired',
                                    },
                                })
                            }
                            const index = lines.findIndex(
                                (line) => line.id === cursor
                            )
                            start = index >= 0 ? index + 1 : 0
                        } else if (
                            query.tail !== undefined &&
                            query.tail >= 0 &&
                            query.tail < lines.length
                        ) {
                            start = lines.length - query.tail
                        }
                        const cutoff =
                            fault?.dropAfterEvents === undefined
                                ? lines.length
                                : Math.min(
                                      lines.length,
                                      start + fault.dropAfterEvents
                                  )
                        for (let index = start; index < cutoff; index++) {
                            const line = lines[index]
                            if (line === undefined) continue
                            yield withEventMeta(line, { id: line.id })
                        }
                        if (fault?.dropAfterEvents !== undefined) {
                            await waitForAbort(signal)
                            return
                        }
                        if (!follow) return
                        await waitForAbort(signal)
                    }
                ),
            },
        })

        const handler = new OpenAPIHandler(router, {
            errorStatusMap: ERROR_STATUS_MAP,
            customErrorResponseBodyEncoder: encodeCanonicalError,
        })

        const recordedRequests: FakeAgentRequest[] = []
        const server = createServer((request, response) => {
            const rawId = request.headers['x-request-id']
            const requestId =
                typeof rawId === 'string' && rawId.trim() !== ''
                    ? rawId
                    : `req_${randomUUID()}`
            const method = request.method ?? 'GET'
            const url = request.url ?? '/'
            response.setHeader('x-request-id', requestId)
            response.setHeader(
                'x-deployer-runtime-version',
                String(protocol.minVersion)
            )
            recordedRequests.push({
                method,
                url,
                headers: request.headers,
            })

            const contentLength = Number(request.headers['content-length'])
            if (
                Number.isFinite(contentLength) &&
                contentLength > bodyLimitBytes
            ) {
                response.setHeader('connection', 'close')
                writeJson(response, 413, {
                    code: 'RESOURCE_EXHAUSTED',
                    message: `The request body must be at most ${String(bodyLimitBytes)} bytes`,
                    requestId,
                })
                return
            }

            if (protocol.enforce) {
                const rawHeader = request.headers['x-deployer-runtime-version']
                const header = Array.isArray(rawHeader)
                    ? rawHeader[0]
                    : rawHeader
                const actual = header?.trim()
                const parsed =
                    actual !== undefined && /^\d+$/u.test(actual)
                        ? Number(actual)
                        : undefined
                const accepted =
                    parsed !== undefined &&
                    Number.isSafeInteger(parsed) &&
                    parsed >= protocol.minVersion &&
                    parsed <= protocol.maxVersion
                if (!accepted) {
                    response.setHeader(
                        'x-deployer-runtime-version-min',
                        String(protocol.minVersion)
                    )
                    response.setHeader(
                        'x-deployer-runtime-version-max',
                        String(protocol.maxVersion)
                    )
                    const message =
                        actual === undefined || actual === ''
                            ? 'Missing required x-deployer-runtime-version header'
                            : parsed === undefined
                              ? 'Invalid x-deployer-runtime-version header'
                              : `Unsupported runtime protocol version ${String(parsed)}; supported versions are ${String(protocol.minVersion)}..${String(protocol.maxVersion)}`
                    writeJson(response, 426, {
                        code: 'FAILED_PRECONDITION',
                        message,
                        requestId,
                        minVersion: protocol.minVersion,
                        maxVersion: protocol.maxVersion,
                        ...(actual === undefined || actual === ''
                            ? {}
                            : { actualVersion: actual }),
                    })
                    return
                }
            }

            let principalScopes: readonly string[] | undefined
            if (token !== null) {
                const authorization = request.headers.authorization
                if (
                    authorization === undefined ||
                    !authorization.startsWith('Bearer ') ||
                    authorization.slice('Bearer '.length).trim() === ''
                ) {
                    writeJson(response, 401, {
                        code: 'UNAUTHENTICATED',
                        message: 'Missing or malformed bearer token',
                        requestId,
                    })
                    return
                }
                const presented = authorization.slice('Bearer '.length).trim()
                if (allowBuiltinTokens) {
                    const entry = BUILTIN_TOKENS[presented]
                    if (entry === undefined) {
                        writeJson(response, 401, {
                            code: 'UNAUTHENTICATED',
                            message: 'Invalid workload token',
                            reason: 'token-invalid',
                            requestId,
                        })
                        return
                    }
                    if (entry.kind === 'reject') {
                        writeJson(response, 401, {
                            code: 'UNAUTHENTICATED',
                            message: 'A valid workload token is required',
                            reason: entry.reason,
                            requestId,
                        })
                        return
                    }
                    principalScopes = entry.scopes
                } else if (presented !== token) {
                    writeJson(response, 401, {
                        code: 'UNAUTHENTICATED',
                        message: 'Invalid workload token',
                        reason: 'token-invalid',
                        requestId,
                    })
                    return
                } else {
                    principalScopes = whoami.scopes
                }
            }

            const pathname = (() => {
                try {
                    return new URL(url, 'http://deployer').pathname
                } catch {
                    return url
                }
            })()
            const isStream = pathname === '/api/v1/logs/stream'
            if (isStream) {
                const parsedUrl = new URL(url, 'http://deployer')
                const rawLastEventId = request.headers['last-event-id']
                const headerCursor = Array.isArray(rawLastEventId)
                    ? rawLastEventId[0]
                    : rawLastEventId
                const cursor =
                    parsedUrl.searchParams.get('after') ??
                    headerCursor ??
                    undefined
                if (cursor !== undefined && cursor !== '') {
                    const match = /^cur_([0-9]+)$/u.exec(cursor)
                    if (match === null) {
                        writeJson(response, 400, {
                            code: 'INVALID_ARGUMENT',
                            message: 'Invalid log stream cursor',
                            reason: 'invalid_cursor',
                            requestId,
                        })
                        return
                    }
                    const numeric = Number.parseInt(match[1] ?? '', 10)
                    if (!Number.isSafeInteger(numeric) || numeric < 1) {
                        writeJson(response, 412, {
                            code: 'FAILED_PRECONDITION',
                            message:
                                'The log stream cursor is beyond retention',
                            reason: 'cursor_expired',
                            requestId,
                        })
                        return
                    }
                }
            }
            const streamIndex = isStream ? streamConnections++ : undefined
            const streamFault =
                streamIndex === undefined
                    ? undefined
                    : options.streamFaults?.[streamIndex]
            if (
                streamFault?.dropAfterEvents !== undefined &&
                streamFault.dropAfterEvents <= 0
            ) {
                request.socket.destroy(
                    new Error('fake agent dropped the stream')
                )
                return
            }
            if (
                streamFault?.dropAfterEvents !== undefined &&
                streamFault.dropAfterEvents > 0
            ) {
                let dataFrames = 0
                const originalWrite = response.write.bind(response)
                const dropAt = streamFault.dropAfterEvents
                response.write = ((
                    chunk: string | Uint8Array,
                    ...rest: unknown[]
                ): boolean => {
                    const text =
                        typeof chunk === 'string'
                            ? chunk
                            : Buffer.from(chunk).toString('utf8')
                    const occurrences = text.match(/^data:/gmu)?.length ?? 0
                    const result = (
                        originalWrite as (
                            chunk: string | Uint8Array,
                            ...args: unknown[]
                        ) => boolean
                    )(chunk, ...rest)
                    dataFrames += occurrences
                    if (dataFrames >= dropAt && !response.destroyed) {
                        setImmediate(() => {
                            if (!response.destroyed) {
                                response.destroy(
                                    new Error('fake agent dropped the stream')
                                )
                            }
                        })
                    }
                    return result
                }) as typeof response.write
            }

            const handle = async (): Promise<void> => {
                if (delayMs > 0) {
                    await new Promise((resolve) => setTimeout(resolve, delayMs))
                }
                const result = await handler.handle(request, response, {
                    prefix: '/api',
                    context: {
                        requestId,
                        url,
                        ...(streamIndex === undefined ? {} : { streamIndex }),
                        ...(principalScopes === undefined
                            ? {}
                            : { scopes: principalScopes }),
                    },
                })
                if (!result.matched) {
                    if (!response.headersSent) {
                        writeJson(response, 404, {
                            code: 'NOT_FOUND',
                            message: 'The requested route does not exist',
                            requestId,
                        })
                    }
                }
            }
            void handle().catch(() => {
                if (!response.headersSent) {
                    writeJson(response, 500, {
                        code: 'INTERNAL',
                        message: 'Internal server error',
                        requestId,
                    })
                } else {
                    response.destroy()
                }
            })
        })

        const agent = new FakeRuntimeAgent(
            socketPath,
            token,
            server,
            directory,
            recordedRequests
        )

        await new Promise<void>((resolve, reject) => {
            const onError = (error: unknown): void => {
                server.off('listening', onListening)
                if (directory !== undefined) {
                    rmSync(directory, { recursive: true, force: true })
                }
                reject(
                    error instanceof FakeAgentUnavailableError
                        ? error
                        : new FakeAgentUnavailableError(
                              socketPath,
                              `The fake runtime agent failed to bind "${socketPath}": ${
                                  error instanceof Error
                                      ? error.message
                                      : String(error)
                              }`
                          )
                )
            }
            const onListening = (): void => {
                server.off('error', onError)
                resolve()
            }
            server.once('error', onError)
            server.once('listening', onListening)
            server.listen(socketPath)
        })

        return agent
    }

    /** Stop the server, destroy open connections and remove the socket. */
    close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    [Symbol.asyncDispose](): Promise<void> {
        return this.close()
    }

    private finishClose(): Promise<void> {
        if (this.closed) return Promise.resolve()
        this.closed = true
        this.server.closeAllConnections()
        return new Promise<void>((resolve) => {
            this.server.close(() => {
                rmSync(this.socketPath, { force: true })
                if (this.directory !== undefined) {
                    rmSync(this.directory, { recursive: true, force: true })
                }
                resolve()
            })
        })
    }
}

/** Convenience factory mirroring `FakeRuntimeAgent.start`. */
export function startFakeAgent(
    options: FakeRuntimeAgentOptions = {}
): Promise<FakeRuntimeAgent> {
    return FakeRuntimeAgent.start(options)
}
