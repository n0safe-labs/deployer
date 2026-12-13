import { Agent, request } from 'node:http'
import { Readable } from 'node:stream'

import {
    RuntimeAbortError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
    isRuntimeError,
} from '../errors'
import { DEFAULT_TIMEOUT_MS, RUNTIME_PROTOCOL_VERSION } from '../options'
import { redactSecret } from '../redaction'

import type { RuntimeError } from '../errors'
import type { FetchLike } from '../fetch'
import type { ClientRequest, IncomingMessage } from 'node:http'

/**
 * A `fetch` implementation for a Unix domain socket.
 *
 * The runtime API is reachable only through a socket path, while oRPC's
 * `OpenAPILink` wants a `FetchLike`. This adapter bridges the two: it takes the
 * `(url, init)` pair a fetch receives, keeps only the URL's path and query (the
 * origin is a placeholder — there is no TCP host), and speaks HTTP/1.1 over
 * the socket with Node's own client.
 *
 * What it deliberately does not do: follow redirects, consult an HTTP proxy,
 * buffer a response body, write the token into a request, or log headers.
 */
export type UnixSocketFetchOptions = {
    /** The UDS path the runtime API listens on. */
    readonly socketPath: string
    /**
     * The credential, used only to redact an error message. The transport never
     * adds it to a URL, a header the caller did not send, or a log.
     */
    readonly token?: string
    /** Deadline for a response, in milliseconds; `0` disables it. */
    readonly timeoutMs?: number
}

export type UnixSocketFetch = FetchLike & { readonly close: () => void }

type PreparedRequest = {
    readonly path: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: Uint8Array | undefined
}

type AbortPlan = {
    readonly signal: AbortSignal | undefined
    readonly timedOut: () => boolean
    readonly cleanup: () => void
}

type AbortSignalStatics = {
    readonly timeout?: (milliseconds: number) => AbortSignal
    readonly any?: (signals: AbortSignal[]) => AbortSignal
}

type ErrorContext = {
    readonly socketPath: string
    readonly token: string | undefined
    readonly timeoutMs: number
    readonly timedOut: boolean
    readonly closed: boolean
}

const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u

/**
 * Create the transport. One instance owns one keep-alive agent for one socket;
 * `close()` is final, and a fetch afterwards is rejected instead of silently
 * opening a new connection.
 */
export function unixSocketFetch(
    options: UnixSocketFetchOptions
): UnixSocketFetch {
    if (options.socketPath === '') {
        throw new TypeError('unixSocketFetch: socketPath must not be empty.')
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        throw new TypeError(
            'unixSocketFetch: timeoutMs must be a non-negative number.'
        )
    }

    const socketPath = options.socketPath
    const token = options.token
    const agent = new Agent({ keepAlive: true })
    const inFlight = new Set<ClientRequest | IncomingMessage>()
    // `close()` mutates this while a fetch is suspended. A property read
    // through a call cannot be narrowed away by the compiler the way a
    // captured `let` was, so the post-response race check stays meaningful.
    const state = { closed: false }
    const isClosed = (): boolean => state.closed

    const fetchImpl = async (
        input: string,
        init: RequestInit
    ): Promise<Response> => {
        if (isClosed()) throw transportClosedError()

        const prepared = prepareRequest(input, init, token)
        const abort = createAbortPlan(timeoutMs, init.signal ?? undefined)

        let outgoing: ClientRequest
        try {
            outgoing = request({
                socketPath,
                path: prepared.path,
                method: prepared.method,
                headers: prepared.headers,
                agent,
                ...(abort.signal === undefined ? {} : { signal: abort.signal }),
                // No `maxRedirects` and no proxy option exist here: Node's HTTP
                // client never follows a redirect and never reads HTTP_PROXY.
                // Keeping that default is part of the transport's contract.
            })
        } catch (error) {
            abort.cleanup()
            throw mapRequestError(error, {
                socketPath,
                token,
                timeoutMs,
                timedOut: abort.timedOut(),
                closed: state.closed,
            })
        }

        inFlight.add(outgoing)
        outgoing.once('close', () => {
            inFlight.delete(outgoing)
        })

        try {
            const incoming = await receiveResponse(outgoing, prepared.body)
            inFlight.add(incoming)
            incoming.once('close', () => {
                inFlight.delete(incoming)
            })
            // The caller's abort link must stay live while the body streams;
            // it is released when the response ends or is destroyed.
            incoming.once('close', abort.cleanup)
            if (isClosed()) {
                // `close()` won the race with the response headers: do not hand
                // back a body whose socket the caller just asked us to destroy.
                incoming.destroy()
                throw transportClosedError()
            }
            return toResponse(incoming, prepared.method)
        } catch (error) {
            abort.cleanup()
            throw mapRequestError(error, {
                socketPath,
                token,
                timeoutMs,
                timedOut: abort.timedOut(),
                closed: state.closed,
            })
        }
    }

    const close = (): void => {
        if (state.closed) return
        state.closed = true
        // Destroying a response also aborts a body that is still being read;
        // destroying a request that has not answered yet rejects its fetch.
        // Draining is not enough: the caller asked to stop.
        for (const active of inFlight) active.destroy()
        inFlight.clear()
        agent.destroy()
    }

    return Object.assign(fetchImpl, { close })
}

function prepareRequest(
    input: string,
    init: RequestInit,
    token: string | undefined
): PreparedRequest {
    const path = requestTarget(input, token)
    const method = requestMethod(init.method, token)
    const headers = requestHeaders(init.headers)
    const body = requestBody(init.body, token)

    if (
        body !== undefined &&
        headers['content-length'] === undefined &&
        headers['transfer-encoding'] === undefined
    ) {
        headers['content-length'] = String(body.byteLength)
    }
    return { path, method, headers, body }
}

/**
 * Keep the request target, not the placeholder authority. An absolute URL is
 * what oRPC builds; a leading `/` is accepted for a hand-written call. Anything
 * else (a bare host, a relative path without a slash, another scheme) would be
 * guessed at, so it is rejected with a protocol error.
 */
function requestTarget(input: string, token: string | undefined): string {
    if (input === '') {
        throw protocolError(
            'unixSocketFetch: the request URL must not be empty.',
            token
        )
    }
    if (input.startsWith('/')) return input

    let url: URL
    try {
        url = new URL(input)
    } catch {
        throw protocolError(
            `unixSocketFetch: expected an absolute URL or a path beginning with "/"; received "${preview(input, token)}".`,
            token
        )
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw protocolError(
            `unixSocketFetch: unsupported URL protocol "${url.protocol}"; the transport speaks HTTP over a Unix socket.`,
            token
        )
    }
    // The host is a placeholder: there is no TCP connection to it. The query is
    // kept because oRPC puts procedure input there.
    return `${url.pathname}${url.search}`
}

function requestMethod(
    method: string | undefined,
    token: string | undefined
): string {
    const value = method ?? 'GET'
    if (!HTTP_TOKEN.test(value)) {
        throw protocolError(
            `unixSocketFetch: "${preview(value, token)}" is not a valid HTTP method.`,
            token
        )
    }
    return value.toUpperCase()
}

/**
 * Node wants a mutable record of strings. `Headers` has already combined
 * duplicate names; an array of pairs is folded the same way. Nothing here is
 * logged, and no cookie jar or default header is added.
 */
function requestHeaders(
    headers: HeadersInit | undefined
): Record<string, string> {
    const result: Record<string, string> = {}
    if (headers === undefined) return result

    if (headers instanceof Headers) {
        headers.forEach((value, name) => {
            result[name.toLowerCase()] = value
        })
        return result
    }
    if (Array.isArray(headers)) {
        for (const [name, value] of headers) {
            result[name.toLowerCase()] = value
        }
        return result
    }
    for (const [name, value] of Object.entries(headers)) {
        result[name.toLowerCase()] = value
    }
    return result
}

/**
 * Encode the body kinds the runtime API uses. Streams, blobs and multipart
 * forms are refused up front: they would either require `duplex` machinery
 * this transport does not have or hang waiting for data that never arrives.
 */
function requestBody(
    body: unknown,
    token: string | undefined
): Uint8Array | undefined {
    if (body === null || body === undefined) return undefined
    if (typeof body === 'string') return Buffer.from(body, 'utf8')
    if (body instanceof URLSearchParams) {
        return Buffer.from(body.toString(), 'utf8')
    }
    if (body instanceof ArrayBuffer) return new Uint8Array(body)
    if (ArrayBuffer.isView(body)) {
        return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
    }
    if (
        body instanceof Blob ||
        body instanceof FormData ||
        body instanceof ReadableStream
    ) {
        const kind =
            body instanceof Blob
                ? 'Blob'
                : body instanceof FormData
                  ? 'FormData'
                  : 'ReadableStream'
        throw protocolError(
            `unixSocketFetch: a ${kind} request body is not supported; the runtime API is JSON. Serialize it to a string, Uint8Array or URLSearchParams first.`,
            token
        )
    }
    throw protocolError(
        `unixSocketFetch: unsupported request body of type "${typeof body}".`,
        token
    )
}

function createAbortPlan(
    timeoutMs: number,
    caller: AbortSignal | undefined
): AbortPlan {
    let timedOut = false
    const cleanups: (() => void)[] = []
    let timeout: AbortSignal | undefined

    if (timeoutMs > 0) {
        const statics = AbortSignal as unknown as AbortSignalStatics
        const timeoutFactory = statics.timeout
        if (typeof timeoutFactory === 'function') {
            timeout = timeoutFactory(timeoutMs)
            if (timeout.aborted) {
                if (isTimeoutReason(timeout.reason)) timedOut = true
            } else {
                const markTimedOut = (): void => {
                    timedOut = true
                }
                timeout.addEventListener('abort', markTimedOut, { once: true })
                const signal = timeout
                cleanups.push(() => {
                    signal.removeEventListener('abort', markTimedOut)
                })
            }
        } else {
            // Older runtimes without `AbortSignal.timeout`: a controller and a
            // timer give the same observable behavior.
            const controller = new AbortController()
            const timer = setTimeout(() => {
                timedOut = true
                controller.abort(
                    new DOMException(
                        `The runtime API did not answer within ${String(timeoutMs)}ms.`,
                        'TimeoutError'
                    )
                )
            }, timeoutMs)
            cleanups.push(() => {
                clearTimeout(timer)
            })
            timeout = controller.signal
        }
    }

    const signal = combineSignals(timeout, caller, cleanups)
    let cleaned = false
    return {
        signal,
        timedOut: () => timedOut,
        cleanup: () => {
            if (cleaned) return
            cleaned = true
            for (const cleanup of cleanups) cleanup()
        },
    }
}

/**
 * `AbortSignal.any` is the required combination when the runtime has it. The
 * fallback forwards either abort reason to one controller and registers its
 * listeners for removal when the response closes.
 */
function combineSignals(
    timeout: AbortSignal | undefined,
    caller: AbortSignal | undefined,
    cleanups: (() => void)[]
): AbortSignal | undefined {
    if (timeout === undefined) return caller
    if (caller === undefined) return timeout

    const any = (AbortSignal as unknown as AbortSignalStatics).any
    if (typeof any === 'function') return any([caller, timeout])

    const controller = new AbortController()
    const forwardCaller = (): void => {
        controller.abort(caller.reason)
    }
    const forwardTimeout = (): void => {
        controller.abort(timeout.reason)
    }
    if (caller.aborted) {
        forwardCaller()
        return controller.signal
    }
    if (timeout.aborted) {
        forwardTimeout()
        return controller.signal
    }
    caller.addEventListener('abort', forwardCaller, { once: true })
    timeout.addEventListener('abort', forwardTimeout, { once: true })
    cleanups.push(() => {
        caller.removeEventListener('abort', forwardCaller)
        timeout.removeEventListener('abort', forwardTimeout)
    })
    return controller.signal
}

function receiveResponse(
    outgoing: ClientRequest,
    body: Uint8Array | undefined
): Promise<IncomingMessage> {
    return new Promise<IncomingMessage>((resolve, reject) => {
        let settled = false
        const fail = (error: unknown): void => {
            if (settled) return
            settled = true
            reject(error instanceof Error ? error : new Error(String(error)))
        }

        outgoing.once('response', (incoming) => {
            if (settled) return
            settled = true
            resolve(incoming)
        })
        outgoing.once('error', fail)
        outgoing.once('close', () => {
            fail(
                new Error(
                    'The Unix socket request closed before a response arrived.'
                )
            )
        })

        try {
            if (body !== undefined) outgoing.write(body)
            outgoing.end()
        } catch (error) {
            outgoing.destroy()
            fail(error)
        }
    })
}

function toResponse(incoming: IncomingMessage, method: string): Response {
    const status = incoming.statusCode ?? 500
    const statusText = incoming.statusMessage ?? ''
    const headers = responseHeaders(incoming)

    if (method === 'HEAD' || status === 204 || status === 304) {
        // `Response` throws if one of these carries a body. Drain the message so
        // the connection can return to the agent rather than pile up unread.
        incoming.resume()
        return new Response(null, { status, statusText, headers })
    }

    // `Readable.toWeb` preserves backpressure: it pulls from the socket only as
    // the caller reads. No buffering and no manual pumping happen here.
    return new Response(Readable.toWeb(incoming) as unknown as BodyInit, {
        status,
        statusText,
        headers,
    })
}

function responseHeaders(incoming: IncomingMessage): Headers {
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue
        // `incoming.headers` joins multiple cookies with ", ", which corrupts
        // an Expires date. `headersDistinct` keeps them separate.
        if (name === 'set-cookie') continue
        if (Array.isArray(value)) {
            for (const item of value) headers.append(name, item)
        } else {
            headers.append(name, value)
        }
    }
    for (const cookie of incoming.headersDistinct['set-cookie'] ?? []) {
        headers.append('set-cookie', cookie)
    }
    return headers
}

function transportClosedError(): RuntimeAbortError {
    // A closed transport is permanent, so this is an abort and not a retryable
    // network error: retrying the same fetch cannot succeed without a new
    // `unixSocketFetch()` instance. The caller owns that new instance.
    return new RuntimeAbortError(
        'The Unix socket transport is closed; create a new unixSocketFetch() to make another request.'
    )
}

function mapRequestError(error: unknown, context: ErrorContext): RuntimeError {
    if (isRuntimeError(error)) return error
    if (context.closed) return transportClosedError()
    if (context.timedOut || isTimeoutReason(error)) {
        return new RuntimeTimeoutError(
            redactSecret(
                `The runtime API did not answer within ${String(context.timeoutMs)}ms over the Unix socket at "${context.socketPath}".`,
                context.token
            ),
            context.timeoutMs
        )
    }
    if (isAbortLike(error)) {
        return new RuntimeAbortError(
            `The runtime API request over the Unix socket at "${context.socketPath}" was aborted.`
        )
    }

    const errno = errorCode(error)
    return new RuntimeNetworkError({
        message: networkMessage(errno, error, context),
        ...(errno === undefined ? {} : { errno }),
        socketPath: context.socketPath,
    })
}

function networkMessage(
    errno: string | undefined,
    error: unknown,
    context: ErrorContext
): string {
    let message: string
    if (errno === 'ENOENT') {
        message = `No Unix socket exists at "${context.socketPath}" (ENOENT).`
    } else if (errno === 'ECONNREFUSED') {
        message = `The Unix socket at "${context.socketPath}" refused the connection (ECONNREFUSED).`
    } else if (errno === 'EACCES') {
        message = `Permission denied connecting to the Unix socket at "${context.socketPath}" (EACCES).`
    } else if (errno === 'EPIPE') {
        message = `The Unix socket at "${context.socketPath}" closed while the request was being written (EPIPE).`
    } else {
        const detail = redactSecret(errorMessage(error), context.token)
        message =
            errno === undefined
                ? `Could not reach the runtime API over the Unix socket at "${context.socketPath}": ${detail}`
                : `Could not reach the runtime API over the Unix socket at "${context.socketPath}" (${errno}): ${detail}`
    }
    return redactSecret(message, context.token)
}

function protocolError(
    message: string,
    token: string | undefined
): RuntimeProtocolError {
    // The runtime taxonomy's protocol error carries the version the SDK
    // requires even when this particular failure is about the request shape.
    return new RuntimeProtocolError({
        expectedVersion: String(RUNTIME_PROTOCOL_VERSION),
        message: redactSecret(message, token),
    })
}

function isAbortLike(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const value = error as { readonly code?: unknown; readonly name?: unknown }
    return value.code === 'ABORT_ERR' || value.name === 'AbortError'
}

function isTimeoutReason(reason: unknown): boolean {
    return (
        typeof reason === 'object' &&
        reason !== null &&
        (reason as { readonly name?: unknown }).name === 'TimeoutError'
    )
}

function errorCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null) return undefined
    const code = (error as { readonly code?: unknown }).code
    return typeof code === 'string' ? code : undefined
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    return 'unknown error'
}

function preview(value: string, token: string | undefined): string {
    const redacted = redactSecret(value, token)
    return redacted.length > 120 ? `${redacted.slice(0, 117)}...` : redacted
}
