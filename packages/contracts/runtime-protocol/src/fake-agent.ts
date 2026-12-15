import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import {
    createServer,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
    RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    RUNTIME_DEFAULT_HEARTBEAT_MS,
    RUNTIME_DEFAULT_SERVER_TIMEOUT_MS,
    RUNTIME_ERROR_TAXONOMY,
    RUNTIME_FEATURES,
    RUNTIME_HEALTH_PATH,
    RUNTIME_OPENAPI_PATH,
    RUNTIME_PROTOCOL_MAX_VERSION,
    RUNTIME_PROTOCOL_MIN_VERSION,
    RUNTIME_PROTOCOL_VERSION,
    RUNTIME_VERSION_MAX_HEADER,
    RUNTIME_VERSION_MIN_HEADER,
    type RuntimeErrorCode,
    type RuntimeFeature,
} from './constants'

export type FakeTokenPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly scopes: readonly string[]
}

type BuiltinToken =
    | { readonly kind: 'principal'; readonly principal: FakeTokenPrincipal }
    | { readonly kind: 'reject'; readonly reason: string }

const VALID_PRINCIPAL: FakeTokenPrincipal = {
    workloadId: 'wl_conformance',
    serviceId: 'svc_conformance',
    deploymentId: 'dep_conformance',
    projectId: 'prj_conformance',
    environment: 'test',
    node: 'node_conformance',
    scopes: ['identity', 'discovery', 'logs.read'],
}

const BUILTIN_TOKENS: Readonly<Record<string, BuiltinToken>> = {
    'test-token': { kind: 'principal', principal: VALID_PRINCIPAL },
    tok_valid: { kind: 'principal', principal: VALID_PRINCIPAL },
    tok_limited: {
        kind: 'principal',
        principal: { ...VALID_PRINCIPAL, scopes: ['identity'] },
    },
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

export type FakeAgentOptions = {
    /** Bind at this socket path; omit for a fresh temp directory/socket. */
    readonly socketPath?: string
    readonly bodyLimitBytes?: number
    /** Subset of runtime features advertised (and callable) by this agent. */
    readonly features?: readonly RuntimeFeature[]
    readonly maxTimeoutMs?: number
    readonly heartbeatMs?: number
    /** Override the served `/openapi.json` document body. */
    readonly openapiDocument?: unknown
}

/** Typed failure for a fake agent that could not create or bind its socket. */
export class FakeAgentUnavailableError extends Error {
    readonly status = 'unavailable' as const
    readonly reason: string
    readonly errno: string | undefined

    constructor(reason: string, message: string, errno?: string) {
        super(message)
        this.name = 'FakeAgentUnavailableError'
        this.reason = reason
        this.errno = errno
    }
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/
const BEARER_PATTERN = /^Bearer +(\S+)$/i

type Principal = FakeTokenPrincipal

function headerValue(
    headers: IncomingHttpHeaders,
    name: string
): string | undefined {
    const raw = headers[name]
    if (Array.isArray(raw)) return raw[0]
    return raw
}

function resolveRequestId(headers: IncomingHttpHeaders): string {
    const candidate = headerValue(headers, 'x-request-id')?.trim()
    if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) {
        return candidate
    }
    return randomUUID()
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function setCommonHeaders(response: ServerResponse, requestId: string): void {
    response.setHeader('x-request-id', requestId)
    response.setHeader(
        'x-deployer-runtime-version',
        String(RUNTIME_PROTOCOL_VERSION)
    )
}

/** Runtime log fixture rows (ids are opaque server cursors). */
const LOG_LINES = [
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
] as const

const PAGE_ITEMS = [
    { id: 'item-1', position: 1 },
    { id: 'item-2', position: 2 },
    { id: 'item-3', position: 3 },
    { id: 'item-4', position: 4 },
    { id: 'item-5', position: 5 },
] as const

const SEED_IDEMPOTENCY_KEY = 'idem-seed'
const SEED_IDEMPOTENCY_BODY = Buffer.from('{"value":1}', 'utf8')
const SEED_IDEMPOTENCY_RESPONSE = {
    ok: true,
    value: 1,
    idempotencyKey: SEED_IDEMPOTENCY_KEY,
}

const SERVICES = [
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
] as const

type CursorResult =
    | { readonly kind: 'none' }
    | { readonly kind: 'ok'; readonly index: number }
    | { readonly kind: 'invalid' }
    | { readonly kind: 'expired' }

function parseCursor(raw: string | undefined): CursorResult {
    if (raw === undefined) return { kind: 'none' }
    const match = /^cur_([0-9]+)$/.exec(raw)
    if (match === null) return { kind: 'invalid' }
    const numeric = Number.parseInt(match[1] ?? '', 10)
    if (numeric < 1) return { kind: 'expired' }
    return { kind: 'ok', index: numeric }
}

function logLinesAfter(
    cursor: number | undefined
): (typeof LOG_LINES)[number][] {
    return LOG_LINES.filter((line) => {
        const numeric = Number.parseInt(line.id.slice('cur_'.length), 10)
        return cursor === undefined || numeric > cursor
    })
}

function writeSseFrame(
    response: ServerResponse,
    frame: {
        event: string
        id?: string
        data?: unknown
        retry?: number
    },
    eol = '\n'
): void {
    const lines: string[] = []
    if (frame.retry !== undefined) lines.push(`retry: ${String(frame.retry)}`)
    if (frame.id !== undefined) lines.push(`id: ${frame.id}`)
    lines.push(`event: ${frame.event}`)
    if (frame.data !== undefined)
        lines.push(`data: ${JSON.stringify(frame.data)}`)
    response.write(`${lines.join(eol)}${eol}${eol}`)
}

function writeSseComment(
    response: ServerResponse,
    text: string,
    eol = '\n'
): void {
    response.write(`: ${text}${eol}${eol}`)
}

function writeSseClose(
    response: ServerResponse,
    reason: string,
    eol = '\n'
): void {
    if (reason === 'end') {
        // Match the runtime transport's normal end frame: `event: close` with
        // no data payload (clients treat data-less close as normal end).
        response.write(`event: close${eol}${eol}`)
    } else {
        writeSseFrame(response, { event: 'close', data: { reason } }, eol)
    }
    response.end()
}

function startSse(response: ServerResponse): void {
    response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'x-accel-buffering': 'no',
    })
}

type ErrorPayload = {
    readonly status: number
    readonly code: RuntimeErrorCode
    readonly message: string
    readonly reason?: string
    readonly retryable?: boolean
    readonly retryAfterMs?: number
    readonly minVersion?: number
    readonly maxVersion?: number
    readonly actualVersion?: number | string
    readonly details?: Record<string, unknown>
    readonly headers?: Record<string, string>
}

type BodyReadResult =
    | { readonly ok: true; readonly body: Buffer }
    | { readonly ok: false; readonly kind: 'too_large' | 'aborted' }

export class FakeAgent {
    readonly socketPath: string
    readonly directory: string | undefined
    readonly features: readonly RuntimeFeature[]
    private readonly server: Server
    private readonly bodyLimitBytes: number
    private readonly maxTimeoutMs: number
    readonly heartbeatMs: number
    private readonly openapiDocument: unknown
    private readonly startedAt = new Date().toISOString()
    private readonly idempotency = new Map<
        string,
        { readonly body: Buffer; readonly response: Record<string, unknown> }
    >()
    private closed = false
    private closePromise: Promise<void> | undefined

    static async start(options: FakeAgentOptions = {}): Promise<FakeAgent> {
        let directory: string | undefined
        let socketPath = options.socketPath
        try {
            if (socketPath === undefined) {
                directory = mkdtempSync(join(tmpdir(), 'deployer-rt-'))
                socketPath = join(directory, 'r.sock')
            } else {
                mkdirSync(dirname(socketPath), { recursive: true })
            }
            const agent = new FakeAgent({ ...options, socketPath, directory })
            await agent.listen()
            return agent
        } catch (error) {
            if (directory !== undefined) {
                rmSync(directory, { recursive: true, force: true })
            }
            if (error instanceof FakeAgentUnavailableError) throw error
            const errno =
                typeof error === 'object' && error !== null && 'code' in error
                    ? String((error as { code?: unknown }).code)
                    : undefined
            const message =
                error instanceof Error ? error.message : String(error)
            throw new FakeAgentUnavailableError(
                'socket-bind-failed',
                message,
                errno
            )
        }
    }

    private constructor(
        options: FakeAgentOptions & {
            readonly socketPath: string
            readonly directory: string | undefined
        }
    ) {
        this.socketPath = options.socketPath
        this.directory = options.directory
        this.features = [...(options.features ?? RUNTIME_FEATURES)]
        this.bodyLimitBytes =
            options.bodyLimitBytes ?? RUNTIME_DEFAULT_BODY_LIMIT_BYTES
        this.maxTimeoutMs =
            options.maxTimeoutMs ?? RUNTIME_DEFAULT_SERVER_TIMEOUT_MS
        this.heartbeatMs = options.heartbeatMs ?? RUNTIME_DEFAULT_HEARTBEAT_MS
        this.openapiDocument = options.openapiDocument
        this.idempotency.set(SEED_IDEMPOTENCY_KEY, {
            body: SEED_IDEMPOTENCY_BODY,
            response: SEED_IDEMPOTENCY_RESPONSE,
        })
        this.server = createServer(
            // node:http forwards net.ServerOptions (allowHalfOpen) at runtime;
            // @types/node's http.ServerOptions type omits it.
            { allowHalfOpen: true } as never,
            (request, response) => {
                void this.handle(request, response).catch(() => {
                    if (!response.headersSent) {
                        response.writeHead(500, {
                            'content-type': 'application/json',
                        })
                        response.end(
                            JSON.stringify({
                                code: 'INTERNAL',
                                message: 'Internal server error',
                            })
                        )
                    } else if (!response.writableEnded) {
                        response.end()
                    }
                })
            }
        )
    }

    private listen(): Promise<void> {
        return new Promise((resolve, reject) => {
            const onError = (error: Error): void => {
                this.server.removeListener('listening', onListening)
                reject(error)
            }
            const onListening = (): void => {
                this.server.removeListener('error', onError)
                resolve()
            }
            this.server.once('error', onError)
            this.server.once('listening', onListening)
            this.server.listen(this.socketPath)
        })
    }

    async close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    private async finishClose(): Promise<void> {
        if (this.closed) return
        this.closed = true
        await new Promise<void>((resolve) => {
            this.server.close(() => {
                resolve()
            })
            this.server.closeAllConnections()
        })
        if (this.directory !== undefined) {
            rmSync(this.directory, { recursive: true, force: true })
        } else {
            rmSync(this.socketPath, { force: true })
            rmSync(`${this.socketPath}.ready`, { force: true })
        }
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        const requestId = resolveRequestId(request.headers)
        setCommonHeaders(response, requestId)
        const method = (request.method ?? 'GET').toUpperCase()
        const url = new URL(request.url ?? '/', 'http://deployer')
        const path = url.pathname

        if (path === RUNTIME_HEALTH_PATH) {
            this.sendJson(response, 200, {
                status: 'ok',
                state: 'listening',
                pid: process.pid,
                startedAt: this.startedAt,
                inFlight: 0,
            })
            return
        }
        if (path === RUNTIME_OPENAPI_PATH) {
            const document = this.openapiDocument ?? this.readOpenApiDocument()
            if (document === undefined) {
                this.sendError(response, requestId, {
                    status: 503,
                    code: 'UNAVAILABLE',
                    message: 'OpenAPI document is unavailable',
                    reason: 'spec_unavailable',
                    retryable: true,
                })
                return
            }
            this.sendJson(response, 200, document)
            return
        }

        if (!(path === '/api' || path.startsWith('/api/'))) {
            this.sendError(response, requestId, {
                status: 404,
                code: 'NOT_FOUND',
                message: 'Not found',
            })
            return
        }

        if (this.exceedsDeclaredBodyLimit(request)) {
            this.sendError(response, requestId, {
                status: 413,
                code: 'RESOURCE_EXHAUSTED',
                message: `The request body must be at most ${String(this.bodyLimitBytes)} bytes`,
                reason: 'body_too_large',
                retryable: false,
                headers: { connection: 'close' },
            })
            response.shouldKeepAlive = false
            return
        }

        if (!this.checkVersion(request, response, requestId)) return

        const auth = this.authenticate(request)
        if (auth.kind === 'reject') {
            this.sendError(response, requestId, {
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'A valid workload token is required',
                ...(auth.reason === undefined ? {} : { reason: auth.reason }),
                retryable: false,
            })
            return
        }
        const principal = auth.principal

        if (path === '/api/v1/meta' && method === 'GET') {
            this.sendJson(response, 200, {
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                minProtocolVersion: RUNTIME_PROTOCOL_MIN_VERSION,
                maxProtocolVersion: RUNTIME_PROTOCOL_MAX_VERSION,
                features: this.features,
            })
            return
        }
        if (path === '/api/v1/meta/whoami' && method === 'GET') {
            if (!this.requireFeature(response, requestId, 'identity')) return
            this.sendJson(response, 200, {
                workloadId: principal.workloadId,
                serviceId: principal.serviceId,
                deploymentId: principal.deploymentId,
                projectId: principal.projectId,
                environment: principal.environment,
                node: principal.node,
                scopes: [...principal.scopes],
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
            })
            return
        }
        if (path === '/api/v1/discovery/services' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'discovery'))
                return
            if (!this.requireFeature(response, requestId, 'discovery')) return
            this.sendJson(response, 200, { services: [...SERVICES] })
            return
        }
        if (
            path.startsWith('/api/v1/discovery/services/') &&
            method === 'GET'
        ) {
            if (!this.requireScope(response, requestId, principal, 'discovery'))
                return
            if (!this.requireFeature(response, requestId, 'discovery')) return
            const rawName = path.slice('/api/v1/discovery/services/'.length)
            let name: string
            try {
                name = decodeURIComponent(rawName)
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid service name',
                    reason: 'invalid_service_name',
                })
                return
            }
            const service = SERVICES.find(
                (candidate) => candidate.name === name
            )
            if (service === undefined) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: `Service ${name} was not found`,
                    reason: 'service_not_found',
                })
                return
            }
            this.sendJson(response, 200, service)
            return
        }
        if (path === '/api/v1/logs' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            const limitRaw = url.searchParams.get('limit')
            let limit = 300
            if (limitRaw !== null) {
                if (!/^[0-9]+$/.test(limitRaw)) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'limit must be an integer between 1 and 5000',
                        reason: 'invalid_limit',
                    })
                    return
                }
                limit = Number.parseInt(limitRaw, 10)
                if (limit < 1 || limit > 5000) {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'limit must be an integer between 1 and 5000',
                        reason: 'invalid_limit',
                    })
                    return
                }
            }
            this.sendJson(response, 200, {
                lines: LOG_LINES.slice(0, limit),
                truncated: false,
            })
            return
        }
        if (path === '/api/v1/logs/stream' && method === 'GET') {
            if (!this.requireScope(response, requestId, principal, 'logs.read'))
                return
            if (!this.requireFeature(response, requestId, 'logs')) return
            await this.handleLogsStream(request, response, requestId, url)
            return
        }
        if (path.startsWith('/api/v1/conformance/')) {
            await this.handleConformance(
                request,
                response,
                requestId,
                method,
                url
            )
            return
        }

        this.sendError(response, requestId, {
            status: 404,
            code: 'NOT_FOUND',
            message: 'Not found',
        })
    }

    private readOpenApiDocument(): unknown {
        try {
            const file = new URL(
                '../../../../protocol/openapi.json',
                import.meta.url
            )
            return JSON.parse(readFileSync(file, 'utf8')) as unknown
        } catch {
            return undefined
        }
    }

    private checkVersion(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): boolean {
        const raw = headerValue(
            request.headers,
            'x-deployer-runtime-version'
        )?.trim()
        if (raw === undefined || raw === '') {
            // Missing header: refuse with 426 below.
        } else if (/^[0-9]+$/.test(raw)) {
            const parsed = Number.parseInt(raw, 10)
            if (
                parsed >= RUNTIME_PROTOCOL_MIN_VERSION &&
                parsed <= RUNTIME_PROTOCOL_MAX_VERSION
            ) {
                return true
            }
        }
        response.setHeader(
            RUNTIME_VERSION_MIN_HEADER,
            String(RUNTIME_PROTOCOL_MIN_VERSION)
        )
        response.setHeader(
            RUNTIME_VERSION_MAX_HEADER,
            String(RUNTIME_PROTOCOL_MAX_VERSION)
        )
        const message =
            raw === undefined || raw === ''
                ? 'Missing required x-deployer-runtime-version header'
                : !/^[0-9]+$/.test(raw)
                  ? 'Invalid x-deployer-runtime-version header'
                  : `Unsupported runtime protocol version ${raw}; supported versions are ${String(RUNTIME_PROTOCOL_MIN_VERSION)}..${String(RUNTIME_PROTOCOL_MAX_VERSION)}`
        this.sendError(response, requestId, {
            status: 426,
            code: 'FAILED_PRECONDITION',
            message,
            minVersion: RUNTIME_PROTOCOL_MIN_VERSION,
            maxVersion: RUNTIME_PROTOCOL_MAX_VERSION,
            ...(raw === undefined || raw === '' ? {} : { actualVersion: raw }),
        })
        return false
    }

    private exceedsDeclaredBodyLimit(request: IncomingMessage): boolean {
        const raw = headerValue(request.headers, 'content-length')
        if (raw === undefined) return false
        const parsed = Number.parseInt(raw, 10)
        if (!Number.isSafeInteger(parsed) || parsed < 0) return false
        return parsed > this.bodyLimitBytes
    }

    private authenticate(
        request: IncomingMessage
    ):
        | { readonly kind: 'ok'; readonly principal: Principal }
        | { readonly kind: 'reject'; readonly reason?: string } {
        const header = headerValue(request.headers, 'authorization')
        if (header === undefined || header.trim() === '') {
            return { kind: 'reject' }
        }
        const match = BEARER_PATTERN.exec(header.trim())
        if (match === null) {
            return { kind: 'reject' }
        }
        const token = match[1] ?? ''
        const entry = BUILTIN_TOKENS[token]
        if (entry === undefined) {
            return { kind: 'reject', reason: 'WORKLOAD_CREDENTIAL_UNKNOWN' }
        }
        if (entry.kind === 'reject') {
            return { kind: 'reject', reason: entry.reason }
        }
        return { kind: 'ok', principal: entry.principal }
    }

    private requireFeature(
        response: ServerResponse,
        requestId: string,
        feature: RuntimeFeature
    ): boolean {
        if (this.features.includes(feature)) return true
        this.sendError(response, requestId, {
            status: 412,
            code: 'FAILED_PRECONDITION',
            message: `The runtime does not advertise the required feature '${feature}'`,
            details: {
                feature,
                supportedFeatures: [...this.features],
            },
        })
        return false
    }

    private requireScope(
        response: ServerResponse,
        requestId: string,
        principal: Principal,
        scope: string
    ): boolean {
        if (principal.scopes.includes(scope)) return true
        this.sendError(response, requestId, {
            status: 403,
            code: 'PERMISSION_DENIED',
            message: `Workload token lacks required scope: ${scope}`,
        })
        return false
    }

    private async readBody(request: IncomingMessage): Promise<BodyReadResult> {
        const declared = headerValue(request.headers, 'content-length')
        if (declared !== undefined) {
            const parsed = Number.parseInt(declared, 10)
            if (Number.isSafeInteger(parsed) && parsed > this.bodyLimitBytes) {
                return { ok: false, kind: 'too_large' }
            }
        }
        return new Promise<BodyReadResult>((resolve) => {
            const chunks: Buffer[] = []
            let total = 0
            let settled = false
            const finish = (result: BodyReadResult): void => {
                if (settled) return
                settled = true
                resolve(result)
            }
            request.on('data', (chunk: Buffer | string) => {
                if (settled) return
                const buffer = Buffer.isBuffer(chunk)
                    ? chunk
                    : Buffer.from(chunk)
                total += buffer.byteLength
                if (total > this.bodyLimitBytes) {
                    finish({ ok: false, kind: 'too_large' })
                    return
                }
                chunks.push(buffer)
            })
            request.on('end', () => {
                finish({ ok: true, body: Buffer.concat(chunks) })
            })
            request.on('error', () => {
                finish({ ok: false, kind: 'aborted' })
            })
            request.on('aborted', () => {
                finish({ ok: false, kind: 'aborted' })
            })
        })
    }

    private async sendBodyReadFailure(
        requestId: string,
        response: ServerResponse,
        result: Extract<BodyReadResult, { ok: false }>
    ): Promise<void> {
        await Promise.resolve()
        if (result.kind === 'too_large') {
            this.sendError(response, requestId, {
                status: 413,
                code: 'RESOURCE_EXHAUSTED',
                message: `The request body must be at most ${String(this.bodyLimitBytes)} bytes`,
                reason: 'body_too_large',
                retryable: false,
                headers: { connection: 'close' },
            })
            response.shouldKeepAlive = false
            return
        }
        if (!response.headersSent) {
            this.sendError(response, requestId, {
                status: 408,
                code: 'ABORTED',
                message: 'The request was aborted',
                reason: 'request_aborted',
                retryable: false,
            })
        } else if (!response.writableEnded) {
            response.end()
        }
    }

    private async handleConformance(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        method: string,
        url: URL
    ): Promise<void> {
        const path = url.pathname
        if (path === '/api/v1/conformance/unary' && method === 'GET') {
            this.sendJson(response, 200, {
                ok: true,
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                message: 'conformance',
            })
            return
        }
        if (path === '/api/v1/conformance/empty-body' && method === 'GET') {
            response.writeHead(200, { 'content-length': '0' })
            response.end()
            return
        }
        if (path === '/api/v1/conformance/no-content' && method === 'GET') {
            response.writeHead(204)
            response.end()
            return
        }
        if (
            path === '/api/v1/conformance/socket/close-early' &&
            method === 'GET'
        ) {
            // Deliberately close without a response so clients exercise EPIPE /
            // peer-closed mapping; never reaches sendError.
            request.socket.destroy()
            return
        }
        if (path === '/api/v1/conformance/length' && method === 'POST') {
            const result = await this.readBody(request)
            if (!result.ok) {
                await this.sendBodyReadFailure(requestId, response, result)
                return
            }
            this.sendJson(response, 200, { bytes: result.body.byteLength })
            return
        }
        if (path === '/api/v1/conformance/echo' && method === 'POST') {
            const result = await this.readBody(request)
            if (!result.ok) {
                await this.sendBodyReadFailure(requestId, response, result)
                return
            }
            const contentType =
                headerValue(request.headers, 'content-type') ?? ''
            if (!contentType.toLowerCase().includes('application/json')) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Content-Type application/json is required',
                    reason: 'invalid_content_type',
                })
                return
            }
            let parsed: unknown
            try {
                parsed = JSON.parse(result.body.toString('utf8')) as unknown
            } catch {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Request body must be valid JSON',
                    reason: 'invalid_json',
                })
                return
            }
            this.sendJson(response, 200, { echo: parsed })
            return
        }
        if (path === '/api/v1/conformance/items' && method === 'GET') {
            this.handlePagination(response, requestId, url)
            return
        }
        if (path === '/api/v1/conformance/idempotent' && method === 'POST') {
            await this.handleIdempotent(request, response, requestId)
            return
        }
        if (path === '/api/v1/conformance/rate-limit' && method === 'GET') {
            this.sendError(response, requestId, {
                status: 429,
                code: 'RESOURCE_EXHAUSTED',
                message: 'Rate limit exceeded',
                reason: 'rate_limited',
                retryable: true,
                retryAfterMs: 1500,
                headers: { 'retry-after': '2' },
            })
            return
        }
        if (path === '/api/v1/conformance/slow' && method === 'GET') {
            await this.handleSlow(request, response, requestId, url)
            return
        }
        if (
            path.startsWith('/api/v1/conformance/errors/') &&
            method === 'GET'
        ) {
            const code = path.slice('/api/v1/conformance/errors/'.length)
            if (!(code in RUNTIME_ERROR_TAXONOMY)) {
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: 'Unknown conformance error code',
                })
                return
            }
            const taxonomy = RUNTIME_ERROR_TAXONOMY[code as RuntimeErrorCode]
            this.sendError(response, requestId, {
                status: taxonomy.status,
                code: code as RuntimeErrorCode,
                message: `Conformance ${code}`,
                retryable: taxonomy.retryable,
                ...(code === 'RESOURCE_EXHAUSTED'
                    ? { retryAfterMs: 1000 }
                    : {}),
            })
            return
        }
        if (path.startsWith('/api/v1/conformance/sse/') && method === 'GET') {
            await this.handleSseFixture(request, response, requestId, url)
            return
        }
        this.sendError(response, requestId, {
            status: 404,
            code: 'NOT_FOUND',
            message: 'Not found',
        })
    }

    private handlePagination(
        response: ServerResponse,
        requestId: string,
        url: URL
    ): void {
        const limitRaw = url.searchParams.get('limit')
        let limit = 2
        if (limitRaw !== null) {
            if (!/^[0-9]+$/.test(limitRaw)) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'limit must be an integer between 1 and 100',
                    reason: 'invalid_limit',
                })
                return
            }
            limit = Number.parseInt(limitRaw, 10)
            if (limit < 1 || limit > 100) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'limit must be an integer between 1 and 100',
                    reason: 'invalid_limit',
                })
                return
            }
        }
        const cursorRaw = url.searchParams.get('cursor')
        let offset = 0
        if (cursorRaw !== null) {
            const match = /^cpage_([0-9]+)$/.exec(cursorRaw)
            if (match === null) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid pagination cursor',
                    reason: 'invalid_cursor',
                })
                return
            }
            offset = Number.parseInt(match[1] ?? '', 10)
            if (offset > PAGE_ITEMS.length) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'Invalid pagination cursor',
                    reason: 'invalid_cursor',
                })
                return
            }
        }
        const items = PAGE_ITEMS.slice(offset, offset + limit)
        const nextOffset = offset + limit
        const nextCursor =
            nextOffset < PAGE_ITEMS.length
                ? `cpage_${String(nextOffset)}`
                : null
        this.sendJson(response, 200, { items, nextCursor })
    }

    private async handleIdempotent(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string
    ): Promise<void> {
        const key = headerValue(request.headers, 'idempotency-key')?.trim()
        if (key === undefined || key === '') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Idempotency-Key header is required',
                reason: 'idempotency_key_required',
            })
            return
        }
        const result = await this.readBody(request)
        if (!result.ok) {
            await this.sendBodyReadFailure(requestId, response, result)
            return
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(result.body.toString('utf8')) as unknown
        } catch {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Request body must be valid JSON',
                reason: 'invalid_json',
            })
            return
        }
        const existing = this.idempotency.get(key)
        if (existing !== undefined) {
            if (!existing.body.equals(result.body)) {
                this.sendError(response, requestId, {
                    status: 409,
                    code: 'CONFLICT',
                    message:
                        'Idempotency-Key was already used with a different request body',
                    reason: 'idempotency_key_conflict',
                    retryable: false,
                })
                return
            }
            this.sendJson(response, 200, existing.response)
            return
        }
        const value =
            typeof parsed === 'object' && parsed !== null && 'value' in parsed
                ? ((parsed as { value?: unknown }).value ?? null)
                : null
        const original = { ok: true, value, idempotencyKey: key }
        this.idempotency.set(key, { body: result.body, response: original })
        while (this.idempotency.size > 128) {
            const oldest = this.idempotency.keys().next().value
            if (oldest === undefined) break
            this.idempotency.delete(oldest)
        }
        this.sendJson(response, 200, original)
    }

    private async handleSlow(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        const delayRaw = url.searchParams.get('delayMs') ?? '0'
        if (!/^[0-9]+$/.test(delayRaw)) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'delayMs must be a non-negative integer',
                reason: 'invalid_delay',
            })
            return
        }
        const delayMs = Number.parseInt(delayRaw, 10)
        if (delayMs > 60_000) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'delayMs must be at most 60000',
                reason: 'invalid_delay',
            })
            return
        }
        const timeoutHeader = headerValue(
            request.headers,
            'x-deployer-timeout-ms'
        )?.trim()
        let timeoutMs = this.maxTimeoutMs
        if (timeoutHeader !== undefined) {
            const parsed = /^\d+$/.test(timeoutHeader)
                ? Number(timeoutHeader)
                : Number.NaN
            if (!Number.isSafeInteger(parsed) || parsed < 1) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message:
                        'The x-deployer-timeout-ms header must be a positive integer',
                })
                return
            }
            timeoutMs = Math.min(parsed, this.maxTimeoutMs)
        }
        if (delayMs > timeoutMs) {
            await sleep(timeoutMs)
            if (!response.writableEnded) {
                this.sendError(response, requestId, {
                    status: 504,
                    code: 'DEADLINE_EXCEEDED',
                    message: 'The request deadline was exceeded',
                    reason: 'deadline_exceeded',
                    retryable: false,
                })
            }
            return
        }
        await sleep(delayMs)
        if (!response.writableEnded) {
            this.sendJson(response, 200, { ok: true, delayedMs: delayMs })
        }
    }

    private async handleSseFixture(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        const name = url.pathname.slice('/api/v1/conformance/sse/'.length)
        const lineFor = (index: number): (typeof LOG_LINES)[number] => {
            const line = LOG_LINES[index - 1]
            if (line === undefined) {
                throw new Error(`Missing fixture log line ${String(index)}`)
            }
            return line
        }
        switch (name) {
            case 'basic': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_2',
                    data: lineFor(2),
                })
                writeSseClose(response, 'end')
                return
            }
            case 'split-chunks': {
                startSse(response)
                const frameText = [
                    `event: message`,
                    `id: cur_1`,
                    `data: ${JSON.stringify(lineFor(1))}`,
                    '',
                    `event: close`,
                    `data: ${JSON.stringify({ reason: 'end' })}`,
                    '',
                    '',
                ].join('\n')
                const bytes = Buffer.from(frameText, 'utf8')
                const sizes = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233]
                let offset = 0
                let sizeIndex = 0
                while (offset < bytes.length) {
                    const size = sizes[sizeIndex % sizes.length] ?? 64
                    response.write(bytes.subarray(offset, offset + size))
                    offset += size
                    sizeIndex += 1
                    await sleep(1)
                }
                response.end()
                return
            }
            case 'crlf': {
                startSse(response)
                writeSseFrame(
                    response,
                    { event: 'message', id: 'cur_1', data: lineFor(1) },
                    '\r\n'
                )
                writeSseClose(response, 'end', '\r\n')
                return
            }
            case 'multiline-data': {
                startSse(response)
                const json = JSON.stringify(lineFor(1))
                const split = json.indexOf(',') + 1
                response.write(
                    [
                        'event: message',
                        'id: cur_1',
                        `data: ${json.slice(0, split)}`,
                        `data: ${json.slice(split)}`,
                        '',
                        '',
                    ].join('\n')
                )
                response.end()
                return
            }
            case 'comments': {
                startSse(response)
                writeSseComment(response, 'keepalive')
                writeSseComment(response, 'second')
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseClose(response, 'end')
                return
            }
            case 'retry': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                    retry: 1500,
                })
                response.end()
                return
            }
            case 'heartbeat': {
                startSse(response)
                writeSseComment(response, 'heartbeat')
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseComment(response, 'heartbeat')
                writeSseClose(response, 'end')
                return
            }
            case 'resume': {
                const afterQuery = url.searchParams.has('after')
                    ? (url.searchParams.get('after') ?? '')
                    : undefined
                const header = headerValue(request.headers, 'last-event-id')
                const rawCursor = afterQuery ?? header
                const cursor = parseCursor(rawCursor)
                if (cursor.kind === 'invalid') {
                    this.sendError(response, requestId, {
                        status: 400,
                        code: 'INVALID_ARGUMENT',
                        message: 'Invalid log stream cursor',
                        reason: 'invalid_cursor',
                    })
                    return
                }
                if (cursor.kind === 'expired') {
                    this.sendError(response, requestId, {
                        status: 412,
                        code: 'FAILED_PRECONDITION',
                        message: 'Log stream cursor is beyond retention',
                        reason: 'cursor_expired',
                        retryable: false,
                        details: { retainedAfter: 'cur_1' },
                    })
                    return
                }
                startSse(response)
                const index = cursor.kind === 'ok' ? cursor.index : 0
                for (const line of logLinesAfter(index)) {
                    writeSseFrame(response, {
                        event: 'message',
                        id: line.id,
                        data: line,
                    })
                }
                writeSseClose(response, 'end')
                return
            }
            case 'slow-consumer': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'message',
                    id: 'cur_1',
                    data: lineFor(1),
                })
                writeSseClose(response, 'slow_consumer')
                return
            }
            case 'error': {
                startSse(response)
                writeSseFrame(response, {
                    event: 'error',
                    data: {
                        code: 'UNAVAILABLE',
                        message: 'Temporary stream failure',
                        requestId,
                        reason: 'stream_unavailable',
                        retryable: true,
                    },
                })
                response.end()
                return
            }
            default:
                this.sendError(response, requestId, {
                    status: 404,
                    code: 'NOT_FOUND',
                    message: 'Not found',
                })
                return
        }
    }

    private async handleLogsStream(
        request: IncomingMessage,
        response: ServerResponse,
        requestId: string,
        url: URL
    ): Promise<void> {
        await Promise.resolve()
        const level = url.searchParams.get('level')
        if (
            level !== null &&
            level !== 'info' &&
            level !== 'warn' &&
            level !== 'error'
        ) {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'level must be info, warn or error',
                reason: 'invalid_level',
            })
            return
        }
        const stream = url.searchParams.get('stream')
        if (stream !== null && stream !== 'stdout' && stream !== 'stderr') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'stream must be stdout or stderr',
                reason: 'invalid_stream',
            })
            return
        }
        const tailRaw = url.searchParams.get('tail')
        let tail: number | undefined
        if (tailRaw !== null) {
            if (!/^[0-9]+$/.test(tailRaw)) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'tail must be a non-negative integer',
                    reason: 'invalid_tail',
                })
                return
            }
            tail = Number.parseInt(tailRaw, 10)
            if (tail > 5000) {
                this.sendError(response, requestId, {
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    message: 'tail must be at most 5000',
                    reason: 'invalid_tail',
                })
                return
            }
        }
        const follow = url.searchParams.get('follow')
        if (follow !== null && follow !== 'true' && follow !== 'false') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'follow must be true or false',
                reason: 'invalid_follow',
            })
            return
        }

        const afterQuery = url.searchParams.has('after')
            ? (url.searchParams.get('after') ?? '')
            : undefined
        const rawCursor =
            afterQuery ?? headerValue(request.headers, 'last-event-id')
        const cursor = parseCursor(rawCursor)
        if (cursor.kind === 'invalid') {
            this.sendError(response, requestId, {
                status: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Invalid log stream cursor',
                reason: 'invalid_cursor',
            })
            return
        }
        if (cursor.kind === 'expired') {
            this.sendError(response, requestId, {
                status: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Log stream cursor is beyond retention',
                reason: 'cursor_expired',
                retryable: false,
                details: { retainedAfter: 'cur_1' },
            })
            return
        }

        let lines = logLinesAfter(
            cursor.kind === 'ok' ? cursor.index : undefined
        )
        if (level !== null) lines = lines.filter((line) => line.level === level)
        if (stream !== null)
            lines = lines.filter((line) => line.stream === stream)
        if (tail !== undefined) lines = lines.slice(-tail)

        startSse(response)
        // The reference fixture ends after replaying retained lines even when
        // follow=true; a production server would keep the stream open.
        for (const line of lines) {
            writeSseFrame(response, {
                event: 'message',
                id: line.id,
                data: line,
            })
        }
        writeSseClose(response, 'end')
    }

    private sendJson(
        response: ServerResponse,
        status: number,
        body: unknown
    ): void {
        if (response.headersSent) return
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
    }

    private sendError(
        response: ServerResponse,
        requestId: string,
        error: ErrorPayload
    ): void {
        if (response.headersSent) {
            if (!response.writableEnded) response.end()
            return
        }
        if (error.headers !== undefined) {
            for (const [name, value] of Object.entries(error.headers)) {
                response.setHeader(name, value)
            }
            if (error.headers.connection?.toLowerCase() === 'close') {
                response.shouldKeepAlive = false
            }
        }
        const body: Record<string, unknown> = {
            code: error.code,
            message: error.message,
            requestId,
        }
        if (error.reason !== undefined) body.reason = error.reason
        if (error.retryable !== undefined) body.retryable = error.retryable
        if (error.retryAfterMs !== undefined)
            body.retryAfterMs = error.retryAfterMs
        if (error.minVersion !== undefined) body.minVersion = error.minVersion
        if (error.maxVersion !== undefined) body.maxVersion = error.maxVersion
        if (error.actualVersion !== undefined)
            body.actualVersion = error.actualVersion
        if (error.details !== undefined) body.details = error.details
        this.sendJson(response, error.status, body)
    }
}

export { LOG_LINES, PAGE_ITEMS, SERVICES }
