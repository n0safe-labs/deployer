import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
    createServer as createHttpServer,
    request as httpRequest,
    type IncomingMessage,
    type OutgoingHttpHeaders,
    type Server as HttpServer,
    type ServerResponse,
} from 'node:http'
import { createServer as createHttpsServer } from 'node:https'

import { Effect } from 'effect'

import type { UnixAuditEntry } from '@deployer/effect-unix'
import {
    runtimeGatewayRevokeInputSchema,
    runtimeGatewayTokenExchangeInputSchema,
    type RuntimeGatewayTokenExchangeInput,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeGatewayError,
    gatewayAuthFailed,
    gatewayWorkloadPrincipalRequired,
} from './runtime-gateway.errors'
import {
    GATEWAY_TLS_MANUAL_PATH,
    HOP_BY_HOP_HEADERS,
    SSE_HEARTBEAT_FRAME,
    createSilenceTimer,
    parseBearerToken,
    resolveGatewayListenerSecurity,
    resolveRuntimeGatewayConfig,
    sanitizeProxyHeaders,
    shouldStream,
    type GatewayListenerSecurity,
    type RuntimeGatewayConfig,
} from './runtime-gateway.rules'
import {
    RuntimeGatewayService,
    auditAuthFailure,
    buildGatewayAuditEntry,
    type RuntimeGatewayServiceShape,
    type RuntimeGatewaySessionContext,
} from './runtime-gateway.service'

import type { AddressInfo } from 'node:net'

export type RuntimeGatewayServerState =
    'disabled' | 'refused' | 'listening' | 'stopped'

export type RuntimeGatewayListenRefusal = {
    readonly ok: false
    readonly code: 'gateway_tls_unavailable' | 'gateway_listen_failed'
    readonly dependency?: string
    readonly manualPath?: string
    readonly message: string
    readonly missing?: readonly string[]
}

export type RuntimeGatewayStartResult =
    | {
          readonly ok: true
          readonly url: string
          readonly host: string
          readonly port: number
          readonly mode: 'tls' | 'insecure_loopback_dev'
      }
    | {
          readonly ok: false
          readonly refusal: RuntimeGatewayListenRefusal | null
      }

export type RuntimeGatewayTlsFiles =
    | { readonly ok: true; readonly cert: Buffer; readonly key: Buffer }
    | {
          readonly ok: false
          readonly missing: readonly string[]
          readonly message: string
      }

export type RuntimeGatewayEffectRunner = <A, E, R>(
    effect: Effect.Effect<A, E, R>
) => Promise<A>

export type RuntimeGatewayServerOptions = {
    readonly config?: RuntimeGatewayConfig
    readonly service?: RuntimeGatewayServiceShape
    readonly run?: RuntimeGatewayEffectRunner
    readonly upstreamSocketPath?: string
    readonly readTlsFiles?: (
        certFile: string,
        keyFile: string
    ) => RuntimeGatewayTlsFiles
    readonly now?: () => number
    readonly nodeId?: string
    readonly logger?: { readonly warn: (message: string) => void }
    /** Test seam: observe upstream connections/closing. */
    readonly onUpstreamClosed?: () => void
}

type JsonErrorBody = {
    readonly code: string
    readonly message: string
    readonly reason?: string
    readonly details?: Record<string, unknown>
    readonly retryAfterMs?: number
    readonly dependency?: string
    readonly manualPath?: string
}

const MAX_REQUEST_ID_LENGTH = 200
const REQUEST_ID_PATTERN = /^[\x21-\x7e]{1,200}$/

function requestIdOf(req: IncomingMessage): string {
    const raw = req.headers['x-request-id']
    const value = typeof raw === 'string' ? raw.trim() : undefined
    if (
        value !== undefined &&
        value.length <= MAX_REQUEST_ID_LENGTH &&
        REQUEST_ID_PATTERN.test(value)
    ) {
        return value
    }
    return randomUUID()
}

function traceparentOf(req: IncomingMessage): string | null {
    const raw = req.headers.traceparent
    const value = typeof raw === 'string' ? raw.trim() : undefined
    if (value === undefined || value.length === 0 || value.length > 200) {
        return null
    }
    return value
}

function writeJson(
    res: ServerResponse,
    status: number,
    body: unknown,
    extraHeaders: Record<string, string | string[]> = {}
): void {
    if (res.destroyed) return
    if (res.headersSent) {
        res.end()
        return
    }
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    res.statusCode = status
    res.setHeader('content-type', 'application/json')
    res.setHeader('content-length', String(payload.length))
    for (const [name, value] of Object.entries(extraHeaders)) {
        res.setHeader(name, value)
    }
    res.end(payload)
}

function writeErrorBody(
    res: ServerResponse,
    status: number,
    body: JsonErrorBody,
    requestId: string
): void {
    const retryAfterSeconds =
        body.retryAfterMs === undefined
            ? undefined
            : Math.max(1, Math.ceil(body.retryAfterMs / 1000))
    writeJson(
        res,
        status,
        {
            code: body.code,
            message: body.message,
            ...(body.reason === undefined ? {} : { reason: body.reason }),
            requestId,
            ...(body.details === undefined ? {} : { details: body.details }),
            ...(body.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: body.retryAfterMs }),
            ...(body.dependency === undefined
                ? {}
                : { dependency: body.dependency }),
            ...(body.manualPath === undefined
                ? {}
                : { manualPath: body.manualPath }),
        },
        retryAfterSeconds === undefined
            ? {}
            : { 'retry-after': String(retryAfterSeconds) }
    )
}

function writeGatewayError(
    res: ServerResponse,
    error: RuntimeGatewayError,
    requestId: string
): void {
    writeErrorBody(
        res,
        error.status,
        {
            code: error.code,
            message: error.message,
            reason: error.reason,
            ...(Object.keys(error.details).length > 0
                ? { details: error.details }
                : {}),
            ...(error.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: error.retryAfterMs }),
            ...(error.dependency === undefined
                ? {}
                : { dependency: error.dependency }),
            ...(error.manualPath === undefined
                ? {}
                : { manualPath: error.manualPath }),
        },
        requestId
    )
}

type BodyReadResult =
    | { readonly ok: true; readonly value: unknown }
    | {
          readonly ok: false
          readonly status: 400 | 413
          readonly code: string
          readonly reason: string
          readonly message: string
      }

function readJsonBody(
    req: IncomingMessage,
    limitBytes: number
): Promise<BodyReadResult> {
    const contentLengthRaw = req.headers['content-length']
    const contentLength =
        typeof contentLengthRaw === 'string' ? Number(contentLengthRaw) : NaN
    if (Number.isFinite(contentLength) && contentLength > limitBytes) {
        req.resume()
        return Promise.resolve({
            ok: false,
            status: 413,
            code: 'PAYLOAD_TOO_LARGE',
            reason: 'payload_too_large',
            message: 'The request body exceeds the gateway body limit.',
        })
    }
    return new Promise((resolve) => {
        const chunks: Buffer[] = []
        let total = 0
        let settled = false
        const settle = (result: BodyReadResult) => {
            if (settled) return
            settled = true
            req.off('data', onData)
            req.off('end', onEnd)
            req.off('error', onError)
            req.off('aborted', onAborted)
            resolve(result)
        }
        const onData = (chunk: Buffer | string) => {
            const buffer =
                typeof chunk === 'string' ? Buffer.from(chunk) : chunk
            total += buffer.length
            if (total > limitBytes) {
                settle({
                    ok: false,
                    status: 413,
                    code: 'PAYLOAD_TOO_LARGE',
                    reason: 'payload_too_large',
                    message: 'The request body exceeds the gateway body limit.',
                })
                req.resume()
                return
            }
            chunks.push(buffer)
        }
        const onEnd = () => {
            const raw = Buffer.concat(chunks).toString('utf8')
            try {
                settle({ ok: true, value: JSON.parse(raw) as unknown })
            } catch {
                settle({
                    ok: false,
                    status: 400,
                    code: 'INVALID_ARGUMENT',
                    reason: 'invalid_argument',
                    message: 'The request body must be valid JSON.',
                })
            }
        }
        const onError = () => {
            settle({
                ok: false,
                status: 400,
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_argument',
                message: 'The request body could not be read.',
            })
        }
        const onAborted = () => {
            settle({
                ok: false,
                status: 400,
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_argument',
                message: 'The request body was aborted.',
            })
        }
        req.on('data', onData)
        req.on('end', onEnd)
        req.on('error', onError)
        req.on('aborted', onAborted)
    })
}

const defaultReadTlsFiles = (
    certFile: string,
    keyFile: string
): RuntimeGatewayTlsFiles => {
    const missing: string[] = []
    let cert: Buffer | null = null
    let key: Buffer | null = null
    try {
        cert = readFileSync(certFile)
    } catch {
        missing.push('RUNTIME_GATEWAY_TLS_CERT_FILE')
    }
    try {
        key = readFileSync(keyFile)
    } catch {
        missing.push('RUNTIME_GATEWAY_TLS_KEY_FILE')
    }
    if (cert === null || key === null) {
        return {
            ok: false,
            missing,
            message:
                'The configured runtime gateway TLS certificate or key file could not be read.',
        }
    }
    return { ok: true, cert, key }
}

function hostForUrl(host: string): string {
    return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

type UpstreamProxyParams = {
    readonly req: IncomingMessage
    readonly res: ServerResponse
    readonly requestId: string
    readonly socketPath: string
    readonly token: string
    readonly trustProxyHeaders: boolean
    readonly requestTimeoutMs: number
    readonly sseSilenceTimeoutMs: number
    readonly onUpstreamClosed?: () => void
}

function responseHeadersFor(upstreamRes: IncomingMessage): OutgoingHttpHeaders {
    const headers: OutgoingHttpHeaders = {}
    const connectionHeader = upstreamRes.headers.connection
    const connectionTokens = new Set<string>()
    if (typeof connectionHeader === 'string') {
        for (const token of connectionHeader.split(',')) {
            const name = token.trim().toLowerCase()
            if (name.length > 0) connectionTokens.add(name)
        }
    }
    for (const [rawName, value] of Object.entries(upstreamRes.headers)) {
        if (value === undefined) continue
        const name = rawName.toLowerCase()
        if (HOP_BY_HOP_HEADERS.has(name) || connectionTokens.has(name)) continue
        headers[name] = value
    }
    return headers
}

/**
 * Tunnels a client request over the local runtime Unix socket, passing SSE
 * frames through untouched with backpressure, cancellation and silence
 * timeout handling.
 */
function proxyToRuntimeSocket(params: UpstreamProxyParams): void {
    const {
        req,
        res,
        socketPath,
        token,
        trustProxyHeaders,
        requestTimeoutMs,
        sseSilenceTimeoutMs,
    } = params
    const headers = sanitizeProxyHeaders(req.headers, {
        trustProxyHeaders,
        peerAddress: req.socket.remoteAddress,
        sessionToken: token,
    })
    const upstreamReq = httpRequest({
        socketPath,
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        headers,
    })

    let finished = false
    let responseTimer: ReturnType<typeof setTimeout> | null = null
    let silence: ReturnType<typeof createSilenceTimer> | null = null
    let upstreamRes: IncomingMessage | null = null

    const cleanup = () => {
        if (responseTimer !== null) {
            clearTimeout(responseTimer)
            responseTimer = null
        }
        if (silence !== null) {
            silence.clear()
            silence = null
        }
        req.off('aborted', onClientAbort)
        res.off('close', onClientAbort)
    }

    const destroyUpstream = () => {
        try {
            upstreamReq.destroy()
        } catch {
            // ignore
        }
        if (upstreamRes !== null) {
            try {
                upstreamRes.destroy()
            } catch {
                // ignore
            }
        }
    }

    const failUnavailable = (detail: string) => {
        if (finished) return
        finished = true
        cleanup()
        destroyUpstream()
        params.onUpstreamClosed?.()
        if (!res.headersSent && !res.destroyed) {
            writeErrorBody(
                res,
                503,
                {
                    code: 'UNAVAILABLE',
                    reason: 'gateway_upstream_unavailable',
                    message: 'The local runtime socket is unavailable.',
                    details: { cause: detail },
                },
                params.requestId
            )
        } else if (!res.destroyed) {
            res.destroy()
        }
    }

    const failDeadline = () => {
        if (finished) return
        finished = true
        cleanup()
        destroyUpstream()
        params.onUpstreamClosed?.()
        if (!res.headersSent && !res.destroyed) {
            writeErrorBody(
                res,
                504,
                {
                    code: 'DEADLINE_EXCEEDED',
                    reason: 'gateway_upstream_timeout',
                    message: 'The runtime upstream request timed out.',
                },
                params.requestId
            )
        } else if (!res.destroyed) {
            res.destroy()
        }
    }

    const onClientAbort = () => {
        if (finished) return
        if (res.writableEnded) return
        finished = true
        cleanup()
        destroyUpstream()
        params.onUpstreamClosed?.()
    }

    req.on('aborted', onClientAbort)
    res.on('close', () => {
        if (!res.writableEnded) onClientAbort()
    })

    responseTimer = setTimeout(() => {
        failDeadline()
    }, requestTimeoutMs)
    if (
        typeof responseTimer === 'object' &&
        'unref' in responseTimer &&
        typeof (responseTimer as { unref?: () => void }).unref === 'function'
    ) {
        ;(responseTimer as { unref: () => void }).unref()
    }

    upstreamReq.on('error', (error) => {
        if (finished) return
        failUnavailable(
            error instanceof Error ? error.name : 'upstream_request_error'
        )
    })

    upstreamReq.on('response', (upstreamResponse) => {
        if (finished) {
            upstreamResponse.resume()
            return
        }
        upstreamRes = upstreamResponse
        const stream = shouldStream(upstreamResponse.headers['content-type'])
        const statusCode = upstreamResponse.statusCode ?? 502
        const responseHeaders = responseHeadersFor(upstreamResponse)
        if (stream && responseHeaders['x-accel-buffering'] === undefined) {
            responseHeaders['x-accel-buffering'] = 'no'
        }
        if (res.destroyed) {
            finished = true
            cleanup()
            destroyUpstream()
            params.onUpstreamClosed?.()
            return
        }
        res.writeHead(statusCode, responseHeaders)

        if (!stream) {
            upstreamResponse.on('error', () => {
                if (finished) return
                finished = true
                cleanup()
                params.onUpstreamClosed?.()
                if (!res.writableEnded && !res.destroyed) res.destroy()
            })
            upstreamResponse.on('aborted', () => {
                if (finished) return
                finished = true
                cleanup()
                params.onUpstreamClosed?.()
                if (!res.writableEnded && !res.destroyed) res.destroy()
            })
            upstreamResponse.on('end', () => {
                if (finished) return
                finished = true
                cleanup()
                upstreamResponse.off('error', () => {
                    // The response-scoped error listener is registered above.
                })
                params.onUpstreamClosed?.()
                if (responseTimer !== null) {
                    clearTimeout(responseTimer)
                    responseTimer = null
                }
            })
            res.on('close', () => {
                if (!res.writableEnded) {
                    upstreamResponse.destroy()
                }
            })
            upstreamResponse.pipe(res)
            return
        }

        // SSE: clear the request-header timer and enforce a silence timeout
        // from the first byte through each subsequent upstream chunk.
        if (responseTimer !== null) {
            clearTimeout(responseTimer)
            responseTimer = null
        }
        let streamFinished = false
        const finishStream = () => {
            if (streamFinished) return
            streamFinished = true
            finished = true
            cleanup()
            params.onUpstreamClosed?.()
        }
        silence = createSilenceTimer({
            timeoutMs: sseSilenceTimeoutMs,
            onTimeout: () => {
                if (streamFinished) return
                finishStream()
                destroyUpstream()
                if (!res.destroyed) res.end()
            },
        })
        silence.reset()

        const onData = (chunk: Buffer) => {
            if (streamFinished) return
            silence?.reset()
            if (res.destroyed) {
                finishStream()
                destroyUpstream()
                return
            }
            if (!res.write(chunk)) {
                upstreamResponse.pause()
                res.once('drain', () => {
                    if (!streamFinished) upstreamResponse.resume()
                })
            }
        }
        upstreamResponse.on('data', onData)
        upstreamResponse.on('end', () => {
            if (streamFinished) return
            finishStream()
            if (!res.destroyed) res.end()
        })
        upstreamResponse.on('error', () => {
            if (streamFinished) return
            finishStream()
            if (!res.destroyed) res.destroy()
        })
        upstreamResponse.on('aborted', () => {
            if (streamFinished) return
            finishStream()
            if (!res.destroyed) res.destroy()
        })
        res.on('close', () => {
            if (!res.writableEnded && !streamFinished) {
                finishStream()
                destroyUpstream()
            }
        })
    })

    if (typeof req.pipe === 'function') {
        req.pipe(upstreamReq)
    } else {
        upstreamReq.end()
    }
    req.on('error', () => {
        upstreamReq.destroy()
    })
}

/**
 * Remote HTTPS/SSE runtime gateway listener.
 *
 * Binds TLS (`node:https`) only when configured; plaintext `node:http` is
 * allowed only with the explicit dev flag on a loopback host. Refusals are
 * recorded, never silently downgraded.
 */
export class RuntimeGatewayServer {
    private readonly config: RuntimeGatewayConfig
    private readonly options: RuntimeGatewayServerOptions
    private readonly run: RuntimeGatewayEffectRunner
    private readonly upstreamSocketPath: string
    private readonly readTlsFiles: (
        certFile: string,
        keyFile: string
    ) => RuntimeGatewayTlsFiles
    private readonly now: () => number

    private currentState: RuntimeGatewayServerState
    private currentRefusal: RuntimeGatewayListenRefusal | null = null
    private server: HttpServer | null = null
    private listeningInfo: {
        readonly url: string
        readonly host: string
        readonly port: number
        readonly mode: 'tls' | 'insecure_loopback_dev'
    } | null = null

    constructor(options: RuntimeGatewayServerOptions = {}) {
        this.options = options
        this.config = options.config ?? resolveRuntimeGatewayConfig(process.env)
        this.run =
            options.run ??
            (<A, E, R>(effect: Effect.Effect<A, E, R>) =>
                Effect.runPromise(effect as unknown as Effect.Effect<A, E>))
        this.upstreamSocketPath =
            options.upstreamSocketPath ?? this.config.unixSocketPath
        this.readTlsFiles = options.readTlsFiles ?? defaultReadTlsFiles
        this.now = options.now ?? (() => Date.now())
        this.currentState = this.config.enabled ? 'stopped' : 'disabled'
    }

    state(): RuntimeGatewayServerState {
        return this.currentState
    }

    refusal(): RuntimeGatewayListenRefusal | null {
        return this.currentRefusal
    }

    listening(): boolean {
        return this.server !== null
    }

    tls(): boolean {
        return this.listeningInfo?.mode === 'tls'
    }

    async start(): Promise<RuntimeGatewayStartResult> {
        if (!this.config.enabled) {
            this.currentState = 'disabled'
            this.currentRefusal = null
            return { ok: false, refusal: null }
        }
        if (this.server !== null && this.listeningInfo !== null) {
            return { ok: true, ...this.listeningInfo }
        }

        const security: GatewayListenerSecurity =
            resolveGatewayListenerSecurity(this.config)
        if (!security.ok) {
            const refusal: RuntimeGatewayListenRefusal = {
                ok: false,
                code: security.code,
                dependency: security.dependency,
                manualPath: security.manualPath,
                message: security.message,
                missing: security.missing,
            }
            this.currentState = 'refused'
            this.currentRefusal = refusal
            return { ok: false, refusal }
        }

        let tlsMaterial: { cert: Buffer; key: Buffer } | null = null
        if (security.mode === 'tls') {
            if (security.certFile === null || security.keyFile === null) {
                return this.refuseTls(
                    [
                        'RUNTIME_GATEWAY_TLS_CERT_FILE',
                        'RUNTIME_GATEWAY_TLS_KEY_FILE',
                    ],
                    'Runtime gateway TLS certificate/key configuration is incomplete.',
                    GATEWAY_TLS_MANUAL_PATH
                )
            }
            const files = this.readTlsFiles(security.certFile, security.keyFile)
            if (!files.ok) {
                return this.refuseTls(
                    files.missing.length > 0
                        ? files.missing
                        : [
                              'RUNTIME_GATEWAY_TLS_CERT_FILE',
                              'RUNTIME_GATEWAY_TLS_KEY_FILE',
                          ],
                    files.message,
                    GATEWAY_TLS_MANUAL_PATH
                )
            }
            tlsMaterial = { cert: files.cert, key: files.key }
        }

        const handler = (req: IncomingMessage, res: ServerResponse) => {
            void this.handleRequest(req, res).catch(() => {
                if (!res.headersSent && !res.destroyed) {
                    writeErrorBody(
                        res,
                        500,
                        {
                            code: 'INTERNAL',
                            reason: 'gateway_internal_error',
                            message:
                                'The runtime gateway failed to handle the request.',
                        },
                        requestIdOf(req)
                    )
                } else if (!res.destroyed) {
                    res.destroy()
                }
            })
        }

        let server: HttpServer
        try {
            server =
                security.mode === 'tls' && tlsMaterial !== null
                    ? createHttpsServer(
                          {
                              cert: tlsMaterial.cert,
                              key: tlsMaterial.key,
                          },
                          handler
                      )
                    : createHttpServer(handler)
        } catch (error) {
            return this.refuseTls(
                [
                    'RUNTIME_GATEWAY_TLS_CERT_FILE',
                    'RUNTIME_GATEWAY_TLS_KEY_FILE',
                ],
                error instanceof Error && error.name.includes('PEM')
                    ? 'The runtime gateway TLS certificate or key PEM is invalid.'
                    : 'The runtime gateway TLS listener could not be created.',
                GATEWAY_TLS_MANUAL_PATH
            )
        }

        try {
            await new Promise<void>((resolve, reject) => {
                const onError = (error: Error) => {
                    server.off('listening', onListening)
                    reject(error)
                }
                const onListening = () => {
                    server.off('error', onError)
                    resolve()
                }
                server.once('error', onError)
                server.once('listening', onListening)
                server.listen(security.port, security.host)
            })
        } catch (error) {
            try {
                server.close()
            } catch {
                // ignore
            }
            const errorMessage =
                error instanceof Error ? error.message : 'unknown'
            if (/PEM|key|certificate/i.test(errorMessage)) {
                return this.refuseTls(
                    [
                        'RUNTIME_GATEWAY_TLS_CERT_FILE',
                        'RUNTIME_GATEWAY_TLS_KEY_FILE',
                    ],
                    'The runtime gateway TLS certificate or key PEM is invalid.',
                    GATEWAY_TLS_MANUAL_PATH
                )
            }
            const refusal: RuntimeGatewayListenRefusal = {
                ok: false,
                code: 'gateway_listen_failed',
                message: `The runtime gateway listener could not bind ${security.host}:${String(security.port)}.`,
            }
            this.currentState = 'refused'
            this.currentRefusal = refusal
            return { ok: false, refusal }
        }

        const address = server.address() as AddressInfo | null
        const port = address?.port ?? security.port
        const host = security.host
        const url = `${security.mode === 'tls' ? 'https' : 'http'}://${hostForUrl(host)}:${String(port)}`
        this.server = server
        this.listeningInfo = { url, host, port, mode: security.mode }
        this.currentState = 'listening'
        this.currentRefusal = null
        server.on('error', () => {
            // Post-bind listener errors are handled by the caller/logger;
            // never crash the host process from an unhandled event.
        })
        return { ok: true, ...this.listeningInfo }
    }

    private refuseTls(
        missing: readonly string[],
        message: string,
        manualPath: string
    ): RuntimeGatewayStartResult {
        const refusal: RuntimeGatewayListenRefusal = {
            ok: false,
            code: 'gateway_tls_unavailable',
            dependency: 'gateway-tls',
            manualPath,
            message: `${message} Set RUNTIME_GATEWAY_TLS_CERT_FILE and RUNTIME_GATEWAY_TLS_KEY_FILE.`,
            missing,
        }
        this.currentState = 'refused'
        this.currentRefusal = refusal
        return { ok: false, refusal }
    }

    async stop(): Promise<void> {
        const server = this.server
        this.server = null
        this.listeningInfo = null
        if (server !== null) {
            await new Promise<void>((resolve) => {
                try {
                    server.close(() => {
                        resolve()
                    })
                    server.closeAllConnections()
                } catch {
                    resolve()
                }
            })
        }
        this.currentState = this.config.enabled ? 'stopped' : 'disabled'
        this.currentRefusal = null
    }

    private serviceEffect<A, R>(
        fn: (
            service: RuntimeGatewayServiceShape
        ) => Effect.Effect<A, RuntimeGatewayError, R>
    ): Promise<A> {
        if (this.options.service !== undefined) {
            return this.run(fn(this.options.service))
        }
        return this.run(
            Effect.gen(function* () {
                const service = yield* RuntimeGatewayService
                return yield* fn(service)
            })
        )
    }

    private async auditFailure(input: {
        readonly requestId: string
        readonly method: string
        readonly pathname: string
        readonly procedure?: string
        readonly scope?: string | null
        readonly status: number
        readonly errorCode: string
        readonly principal?: {
            readonly kind?: 'workload' | 'app_instance'
            readonly workloadId: string | null
            readonly serviceId: string | null
            readonly deploymentId: string | null
            readonly projectId: string | null
            readonly environment: string | null
            readonly nodeId: string | null
        } | null
    }): Promise<void> {
        const entry: UnixAuditEntry = buildGatewayAuditEntry({
            occurredAt: this.now(),
            principal: input.principal ?? null,
            nodeId: this.options.nodeId ?? input.principal?.nodeId ?? null,
            action: input.procedure ?? input.pathname,
            procedure: input.procedure ?? input.pathname,
            method: input.method,
            pathname: input.pathname,
            scope: input.scope ?? null,
            decision: input.status >= 500 ? 'error' : 'denied',
            status: input.status,
            errorCode: input.errorCode,
            requestId: input.requestId,
        })
        try {
            await this.run(
                Effect.gen(function* () {
                    yield* auditAuthFailure(entry)
                })
            )
        } catch {
            // Best-effort audit only.
        }
    }

    async handleRequest(
        req: IncomingMessage,
        res: ServerResponse
    ): Promise<void> {
        const method = (req.method ?? 'GET').toUpperCase()
        let pathname: string
        try {
            const url = new URL(req.url ?? '/', 'http://localhost')
            pathname = url.pathname
        } catch {
            const requestId = requestIdOf(req)
            writeErrorBody(
                res,
                400,
                {
                    code: 'INVALID_ARGUMENT',
                    reason: 'invalid_argument',
                    message: 'The request URL is invalid.',
                },
                requestId
            )
            return
        }
        const requestId = requestIdOf(req)

        if (pathname === '/health' && method === 'GET') {
            writeJson(res, 200, {
                ok: true,
                service: 'runtime-gateway',
                tls: this.tls(),
            })
            return
        }

        if (pathname === '/api/v1/gateway/token' && method === 'POST') {
            await this.handleTokenExchange(req, res, requestId)
            return
        }
        if (pathname === '/api/v1/gateway/session' && method === 'GET') {
            await this.handleSession(req, res, requestId, pathname)
            return
        }
        if (pathname === '/api/v1/gateway/revoke' && method === 'POST') {
            await this.handleRevoke(req, res, requestId)
            return
        }

        if (pathname.startsWith('/api/')) {
            await this.handleProxy(req, res, requestId, pathname, method)
            return
        }

        writeErrorBody(
            res,
            404,
            {
                code: 'NOT_FOUND',
                reason: 'gateway_route_not_found',
                message: 'The gateway route was not found.',
            },
            requestId
        )
    }

    private async requireSessionToken(
        req: IncomingMessage,
        res: ServerResponse,
        requestId: string,
        pathname: string,
        method: string,
        procedure: string,
        scope: string | null
    ): Promise<{
        context: RuntimeGatewaySessionContext
        token: string
    } | null> {
        const token = parseBearerToken(req.headers.authorization)
        if (token === undefined) {
            const error = new RuntimeGatewayError({
                status: 401,
                code: 'UNAUTHENTICATED',
                reason: 'gateway_session_invalid',
                message: 'A gateway session bearer token is required.',
            })
            writeGatewayError(res, error, requestId)
            await this.auditFailure({
                requestId,
                method,
                pathname,
                procedure,
                scope,
                status: error.status,
                errorCode: error.reason,
            })
            return null
        }
        try {
            const context = await this.serviceEffect((service) =>
                Effect.gen(function* () {
                    const session = yield* service.sessionFromToken(token)
                    return session
                })
            )
            return { context, token }
        } catch (error) {
            if (error instanceof RuntimeGatewayError) {
                writeGatewayError(res, error, requestId)
                await this.auditFailure({
                    requestId,
                    method,
                    pathname,
                    procedure,
                    scope,
                    status: error.status,
                    errorCode: error.reason,
                })
            } else {
                const internal = new RuntimeGatewayError({
                    status: 500,
                    code: 'INTERNAL',
                    reason: 'gateway_internal_error',
                    message:
                        'The runtime gateway could not verify the session.',
                })
                writeGatewayError(res, internal, requestId)
            }
            return null
        }
    }

    private async handleTokenExchange(
        req: IncomingMessage,
        res: ServerResponse,
        requestId: string
    ): Promise<void> {
        const token = parseBearerToken(req.headers.authorization)
        if (token === undefined) {
            const error = gatewayAuthFailed(
                'token_missing',
                'A bearer token is required.'
            )
            writeGatewayError(res, error, requestId)
            await this.auditFailure({
                requestId,
                method: 'POST',
                pathname: '/api/v1/gateway/token',
                procedure: '/v1/gateway/token',
                scope: 'gateway.exchange',
                status: error.status,
                errorCode: error.reason,
            })
            return
        }
        const body = await readJsonBody(req, this.config.bodyLimitBytes)
        if (!body.ok) {
            writeErrorBody(
                res,
                body.status,
                {
                    code: body.code,
                    reason: body.reason,
                    message: body.message,
                },
                requestId
            )
            await this.auditFailure({
                requestId,
                method: 'POST',
                pathname: '/api/v1/gateway/token',
                procedure: '/v1/gateway/token',
                scope: 'gateway.exchange',
                status: body.status,
                errorCode: body.reason,
            })
            return
        }
        const parsed = runtimeGatewayTokenExchangeInputSchema.safeParse(
            body.value
        )
        if (!parsed.success) {
            writeErrorBody(
                res,
                400,
                {
                    code: 'INVALID_ARGUMENT',
                    reason: 'invalid_argument',
                    message: 'The gateway token exchange body is invalid.',
                },
                requestId
            )
            await this.auditFailure({
                requestId,
                method: 'POST',
                pathname: '/api/v1/gateway/token',
                procedure: '/v1/gateway/token',
                scope: 'gateway.exchange',
                status: 400,
                errorCode: 'invalid_argument',
            })
            return
        }
        const input = body.value as RuntimeGatewayTokenExchangeInput
        try {
            const exchanged = await this.serviceEffect((service) =>
                service.exchange({
                    token,
                    input,
                    requestId,
                    traceparent: traceparentOf(req),
                    clientIp: req.socket.remoteAddress,
                })
            )
            writeJson(res, 200, exchanged, { 'cache-control': 'no-store' })
        } catch (error) {
            if (error instanceof RuntimeGatewayError) {
                writeGatewayError(res, error, requestId)
            } else {
                writeErrorBody(
                    res,
                    500,
                    {
                        code: 'INTERNAL',
                        reason: 'gateway_internal_error',
                        message: 'The runtime gateway token exchange failed.',
                    },
                    requestId
                )
            }
        }
    }

    private async handleSession(
        req: IncomingMessage,
        res: ServerResponse,
        requestId: string,
        pathname: string
    ): Promise<void> {
        const session = await this.requireSessionToken(
            req,
            res,
            requestId,
            pathname,
            'GET',
            '/v1/gateway/session',
            'gateway.read'
        )
        if (session === null) return
        try {
            const view = await this.serviceEffect((service) =>
                service.currentSession(session.context.session.sessionId)
            )
            writeJson(res, 200, view, { 'cache-control': 'no-store' })
            await this.auditSuccess(
                requestId,
                session.context,
                'gateway.session',
                '/v1/gateway/session',
                'GET',
                pathname,
                'gateway.read'
            )
        } catch (error) {
            if (error instanceof RuntimeGatewayError) {
                writeGatewayError(res, error, requestId)
                await this.auditFailure({
                    requestId,
                    method: 'GET',
                    pathname,
                    procedure: '/v1/gateway/session',
                    scope: 'gateway.read',
                    status: error.status,
                    errorCode: error.reason,
                    principal: sessionAuditPrincipal(session.context),
                })
            } else {
                writeErrorBody(
                    res,
                    500,
                    {
                        code: 'INTERNAL',
                        reason: 'gateway_internal_error',
                        message: 'The runtime gateway session lookup failed.',
                    },
                    requestId
                )
            }
        }
    }

    private async handleRevoke(
        req: IncomingMessage,
        res: ServerResponse,
        requestId: string
    ): Promise<void> {
        const session = await this.requireSessionToken(
            req,
            res,
            requestId,
            '/api/v1/gateway/revoke',
            'POST',
            '/v1/gateway/revoke',
            'gateway.revoke'
        )
        if (session === null) return
        const body = await readJsonBody(req, this.config.bodyLimitBytes)
        if (!body.ok) {
            writeErrorBody(
                res,
                body.status,
                {
                    code: body.code,
                    reason: body.reason,
                    message: body.message,
                },
                requestId
            )
            return
        }
        const parsed = runtimeGatewayRevokeInputSchema.safeParse(body.value)
        if (!parsed.success) {
            writeErrorBody(
                res,
                400,
                {
                    code: 'INVALID_ARGUMENT',
                    reason: 'invalid_argument',
                    message: 'The gateway revoke body is invalid.',
                },
                requestId
            )
            await this.auditFailure({
                requestId,
                method: 'POST',
                pathname: '/api/v1/gateway/revoke',
                procedure: '/v1/gateway/revoke',
                scope: 'gateway.revoke',
                status: 400,
                errorCode: 'invalid_argument',
                principal: sessionAuditPrincipal(session.context),
            })
            return
        }
        try {
            const result = await this.serviceEffect((service) =>
                service.revoke(parsed.data, session.context, requestId)
            )
            writeJson(res, 200, result, { 'cache-control': 'no-store' })
        } catch (error) {
            if (error instanceof RuntimeGatewayError) {
                writeGatewayError(res, error, requestId)
            } else {
                writeErrorBody(
                    res,
                    500,
                    {
                        code: 'INTERNAL',
                        reason: 'gateway_internal_error',
                        message: 'The runtime gateway revoke failed.',
                    },
                    requestId
                )
            }
        }
    }

    private async handleProxy(
        req: IncomingMessage,
        res: ServerResponse,
        requestId: string,
        pathname: string,
        method: string
    ): Promise<void> {
        const session = await this.requireSessionToken(
            req,
            res,
            requestId,
            pathname,
            method,
            pathname.replace(/^\/api/, ''),
            null
        )
        if (session === null) return
        if (
            session.context.session.principalKind !== 'workload' ||
            session.context.session.workloadId === null ||
            session.context.session.serviceId === null ||
            session.context.session.deploymentId === null ||
            session.context.session.projectId === null ||
            session.context.session.environment === null
        ) {
            const error = gatewayWorkloadPrincipalRequired()
            writeGatewayError(res, error, requestId)
            await this.auditFailure({
                requestId,
                method,
                pathname,
                procedure: pathname.replace(/^\/api/, ''),
                scope: null,
                status: error.status,
                errorCode: error.reason,
                principal: sessionAuditPrincipal(session.context),
            })
            return
        }
        proxyToRuntimeSocket({
            req,
            res,
            requestId,
            socketPath: this.upstreamSocketPath,
            token: session.token,
            trustProxyHeaders: this.config.trustProxyHeaders,
            requestTimeoutMs: this.config.requestTimeoutMs,
            sseSilenceTimeoutMs: this.config.sseSilenceTimeoutMs,
            ...(this.options.onUpstreamClosed === undefined
                ? {}
                : { onUpstreamClosed: this.options.onUpstreamClosed }),
        })
    }

    private async auditSuccess(
        requestId: string,
        context: RuntimeGatewaySessionContext,
        action: string,
        procedure: string,
        method: string,
        pathname: string,
        scope: string | null
    ): Promise<void> {
        const entry = buildGatewayAuditEntry({
            occurredAt: this.now(),
            principal: sessionAuditPrincipal(context),
            nodeId: context.session.nodeId,
            action,
            procedure,
            method,
            pathname,
            scope,
            decision: 'allowed',
            status: 200,
            errorCode: null,
            requestId,
        })
        try {
            await this.run(
                Effect.gen(function* () {
                    yield* auditAuthFailure(entry)
                })
            )
        } catch {
            // Best-effort audit.
        }
    }
}

function sessionAuditPrincipal(context: RuntimeGatewaySessionContext) {
    const session = context.session
    return {
        kind: session.principalKind,
        workloadId: session.workloadId,
        serviceId: session.serviceId,
        deploymentId: session.deploymentId,
        projectId: session.projectId,
        environment: session.environment,
        nodeId: session.nodeId,
    }
}

/**
 * Nest-style lifecycle wrapper: boot starts the listener (recording typed
 * refusals instead of crashing or downgrading to plaintext), destroy stops it.
 */
export class RuntimeGatewayServerLifecycle {
    private readonly logger:
        { readonly warn: (message: string) => void } | undefined

    constructor(
        private readonly server: RuntimeGatewayServer,
        options: {
            readonly logger?: { readonly warn: (message: string) => void }
        } = {}
    ) {
        this.logger = options.logger
    }

    state(): RuntimeGatewayServerState {
        return this.server.state()
    }

    refusal(): RuntimeGatewayListenRefusal | null {
        return this.server.refusal()
    }

    async onApplicationBootstrap(): Promise<void> {
        try {
            const result = await this.server.start()
            if (!result.ok && result.refusal !== null) {
                const refusal = result.refusal
                const missing =
                    refusal.missing === undefined ||
                    refusal.missing.length === 0
                        ? ''
                        : ` Missing: ${refusal.missing.join(', ')}.`
                const manual =
                    refusal.manualPath === undefined
                        ? ''
                        : ` Manual path: ${refusal.manualPath}`
                const line = `Runtime gateway refused (${refusal.code}): ${refusal.message}${missing}${manual}`
                if (this.logger !== undefined) {
                    this.logger.warn(line)
                } else {
                    console.warn(line)
                }
            }
        } catch {
            this.logger?.warn(
                'Runtime gateway failed to start (gateway_listen_failed).'
            )
        }
    }

    async onModuleDestroy(): Promise<void> {
        try {
            await this.server.stop()
        } catch {
            // Destroy must not crash the host.
        }
    }
}

export type { GatewayListenerSecurity }
export { SSE_HEARTBEAT_FRAME, auditAuthFailure }
