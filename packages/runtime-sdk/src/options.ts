import { readFileSync } from 'node:fs'

import type { FetchLike } from './fetch'

/** The socket the node agent mounts into the workload. */
export const DEFAULT_SOCKET_PATH = '/run/deployer-runtime/runtime.sock'

/**
 * Fallback token file when neither an explicit `tokenFile` option nor
 * `DEPLOYER_RUNTIME_TOKEN_FILE` is set. Workloads mount the same directory at
 * `/run/deployer-runtime-token`.
 */
export const DEFAULT_TOKEN_FILE = '/run/deployer-runtime-token/token'

/** The deadline for one unary call; `0` disables it. */
export const DEFAULT_TIMEOUT_MS = 30_000

/** The protocol major this SDK speaks. */
export const RUNTIME_PROTOCOL_VERSION = 1

/** Stream defaults: bounded reconnect, silence detection and buffering. */
export const DEFAULT_MAX_RECONNECT_ATTEMPTS = 3
export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000
export const DEFAULT_MAX_BUFFER_EVENTS = 256
export const DEFAULT_MAX_BUFFER_BYTES = 1024 * 1024
export const DEFAULT_BACKOFF_BASE_MS = 250
export const DEFAULT_BACKOFF_MAX_MS = 2_000

/** Per-call controls accepted by every typed unary wrapper. */
export type RuntimeCallOptions = {
    /** Cancels the call (and its lazy negotiation) with `RuntimeAbortError`. */
    readonly signal?: AbortSignal | undefined
    /** Per-call deadline in milliseconds; `0` disables the local deadline. */
    readonly timeoutMs?: number | undefined
    /** Adds an `Idempotency-Key` header; required to retry mutations. */
    readonly idempotencyKey?: string | undefined
    /** Adds an `x-deployer-subject-id` header for subject-scoped reads. */
    readonly subjectId?: string | undefined
    /** Adds a W3C `traceparent` header for request trace propagation. */
    readonly traceparent?: string | undefined
    /** Adds an HTTP `If-None-Match` conditional header. */
    readonly ifNoneMatch?: string | undefined
    /** Adds an HTTP `If-Modified-Since` conditional header. */
    readonly ifModifiedSince?: string | undefined
    /** Extra request headers; never overrides auth, version or SDK headers. */
    readonly headers?: Readonly<Record<string, string>> | undefined
}

export type RuntimeStreamOptions = RuntimeCallOptions & {
    /** Resume from this opaque cursor; also sent as `Last-Event-ID`. */
    readonly lastEventId?: string | undefined
    /** Called with every received event id, before the event is delivered. */
    readonly onEventId?: ((eventId: string) => void) | undefined
    /** Reconnect attempts after the first connection fails (default 3). */
    readonly maxReconnectAttempts?: number | undefined
    /** Reconnect after this much silence (default 45_000ms; `0` disables). */
    readonly heartbeatTimeoutMs?: number | undefined
    /** Maximum events queued for a slow consumer (default 256). */
    readonly maxBufferEvents?: number | undefined
    /** Maximum queued event bytes for a slow consumer (default 1 MiB). */
    readonly maxBufferBytes?: number | undefined
    /** First reconnect backoff bound in milliseconds (default 250). */
    readonly backoffBaseMs?: number | undefined
    /** Maximum reconnect backoff bound in milliseconds (default 2_000). */
    readonly backoffMaxMs?: number | undefined
}

export type RuntimeClientOptions = {
    /** Overrides `DEPLOYER_RUNTIME_SOCKET`. */
    readonly socketPath?: string
    /** Explicit workload token; wins over the token file and `DEPLOYER_RUNTIME_TOKEN`. */
    readonly token?: string
    /** Overrides `DEPLOYER_RUNTIME_TOKEN_FILE`; falls back to `DEFAULT_TOKEN_FILE`. */
    readonly tokenFile?: string
    /** Deadline for one unary call in milliseconds; `0` disables it. */
    readonly timeoutMs?: number
    /** A custom fetch for tests or instrumentation; the client defaults it. */
    readonly fetch?: FetchLike
    /** Call `meta.info` lazily before the first non-info procedure (default true). */
    readonly autoNegotiate?: boolean
    /** Default resume cursor for `logs.stream`. */
    readonly lastEventId?: string
    readonly maxReconnectAttempts?: number
    readonly heartbeatTimeoutMs?: number
    readonly maxBufferEvents?: number
    readonly maxBufferBytes?: number
    readonly backoffBaseMs?: number
    readonly backoffMaxMs?: number
}

export type RuntimeEnvironment = {
    readonly platform: string | undefined
    readonly socketPath: string | undefined
    readonly token: string | undefined
    readonly tokenFile: string | undefined
    readonly protocol: string | undefined
    readonly serviceId: string | undefined
    readonly projectId: string | undefined
    readonly environment: string | undefined
}

const defined = (value: string | undefined): string | undefined => {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

/**
 * Read the platform-injected environment. Presence of the socket is the
 * contract: absent means the app is not running on Deployer, and callers
 * decide that; this reader never throws.
 */
export function readRuntimeEnvironment(
    env: NodeJS.ProcessEnv = process.env
): RuntimeEnvironment {
    return {
        platform: defined(env.DEPLOYER_PLATFORM),
        socketPath: defined(env.DEPLOYER_RUNTIME_SOCKET),
        token: defined(env.DEPLOYER_RUNTIME_TOKEN),
        tokenFile: defined(env.DEPLOYER_RUNTIME_TOKEN_FILE),
        protocol: defined(env.DEPLOYER_RUNTIME_PROTOCOL),
        serviceId: defined(env.DEPLOYER_SERVICE_ID),
        projectId: defined(env.DEPLOYER_PROJECT_ID),
        environment: defined(env.DEPLOYER_ENVIRONMENT),
    }
}

export type ResolvedRuntimeOptions = {
    /** The configured socket, or `DEFAULT_SOCKET_PATH`. */
    readonly socketPath: string
    /** True only when an option or `DEPLOYER_RUNTIME_SOCKET` supplied it. */
    readonly socketConfigured: boolean
    /**
     * The explicit `token` option. Never read from the environment or
     * `tokenFile` here: the file is per-call, so rotation is picked up.
     */
    readonly token: string | undefined
    /**
     * Legacy `DEPLOYER_RUNTIME_TOKEN` fallback, used only when no token file
     * value can be read.
     */
    readonly environmentToken: string | undefined
    /**
     * The explicit `tokenFile` option, else `DEPLOYER_RUNTIME_TOKEN_FILE`,
     * else `DEFAULT_TOKEN_FILE`.
     */
    readonly tokenFile: string
    readonly timeoutMs: number
    /** The raw declared protocol, kept for the mismatch error. */
    readonly protocolDeclared: string | undefined
    readonly protocolVersion: number
    readonly platform: string | undefined
    readonly serviceId: string | undefined
    readonly projectId: string | undefined
    readonly environment: string | undefined
    readonly autoNegotiate: boolean
    readonly lastEventId: string | undefined
    readonly maxReconnectAttempts: number
    readonly heartbeatTimeoutMs: number
    readonly maxBufferEvents: number
    readonly maxBufferBytes: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
}

function nonNegativeInteger(
    name: string,
    value: number | undefined,
    fallback: number
): number {
    if (value === undefined) return fallback
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(
            `RuntimeClient: ${name} must be a non-negative integer.`
        )
    }
    return value
}

function positiveInteger(
    name: string,
    value: number | undefined,
    fallback: number
): number {
    if (value === undefined) return fallback
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new TypeError(
            `RuntimeClient: ${name} must be a positive integer.`
        )
    }
    return value
}

/**
 * Merge options over the environment. Protocol validation is deliberately
 * left to the client so `isAvailable()` stays a safe synchronous predicate.
 */
export function resolveRuntimeOptions(
    options: RuntimeClientOptions = {},
    env?: NodeJS.ProcessEnv
): ResolvedRuntimeOptions {
    const environment = readRuntimeEnvironment(env)

    if (
        options.timeoutMs !== undefined &&
        (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 0)
    ) {
        throw new TypeError(
            'RuntimeClient: timeoutMs must be a non-negative number.'
        )
    }

    if (
        options.socketPath !== undefined &&
        defined(options.socketPath) === undefined
    ) {
        throw new TypeError('RuntimeClient: socketPath must not be empty.')
    }
    if (
        options.tokenFile !== undefined &&
        defined(options.tokenFile) === undefined
    ) {
        throw new TypeError('RuntimeClient: tokenFile must not be empty.')
    }

    const optionSocketPath = defined(options.socketPath)
    const socketPath =
        optionSocketPath ?? environment.socketPath ?? DEFAULT_SOCKET_PATH
    // A default path is not a declaration: only an option or the injected env
    // value proves the app is on Deployer.
    const socketConfigured =
        optionSocketPath !== undefined || environment.socketPath !== undefined

    // An explicit empty token means "no token option" rather than an error: a
    // caller can pass an optional env lookup through without branching first.
    // The env token stays a separate legacy fallback behind the token file.
    const token = defined(options.token)
    const tokenFile =
        defined(options.tokenFile) ??
        environment.tokenFile ??
        DEFAULT_TOKEN_FILE
    const protocolDeclared = environment.protocol
    // An absent declaration means "speaks this SDK's version"; a malformed or
    // different one stays as parsed so the client can reject it.
    const protocolVersion =
        protocolDeclared === undefined
            ? RUNTIME_PROTOCOL_VERSION
            : Number.parseInt(protocolDeclared, 10)
    const autoNegotiate = options.autoNegotiate ?? true

    return {
        socketPath,
        socketConfigured,
        token,
        environmentToken: environment.token,
        tokenFile,
        timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        protocolDeclared,
        protocolVersion,
        platform: environment.platform,
        serviceId: environment.serviceId,
        projectId: environment.projectId,
        environment: environment.environment,
        autoNegotiate,
        lastEventId: defined(options.lastEventId),
        maxReconnectAttempts: nonNegativeInteger(
            'maxReconnectAttempts',
            options.maxReconnectAttempts,
            DEFAULT_MAX_RECONNECT_ATTEMPTS
        ),
        heartbeatTimeoutMs: nonNegativeInteger(
            'heartbeatTimeoutMs',
            options.heartbeatTimeoutMs,
            DEFAULT_HEARTBEAT_TIMEOUT_MS
        ),
        maxBufferEvents: positiveInteger(
            'maxBufferEvents',
            options.maxBufferEvents,
            DEFAULT_MAX_BUFFER_EVENTS
        ),
        maxBufferBytes: positiveInteger(
            'maxBufferBytes',
            options.maxBufferBytes,
            DEFAULT_MAX_BUFFER_BYTES
        ),
        backoffBaseMs: nonNegativeInteger(
            'backoffBaseMs',
            options.backoffBaseMs,
            DEFAULT_BACKOFF_BASE_MS
        ),
        backoffMaxMs: nonNegativeInteger(
            'backoffMaxMs',
            options.backoffMaxMs,
            DEFAULT_BACKOFF_MAX_MS
        ),
    }
}

/**
 * Validate one call's options. Invalid options throw `TypeError` before any
 * I/O; an absent object is the common single-argument call.
 */
export function resolveCallOptions(
    options: RuntimeCallOptions | undefined
): RuntimeCallOptions {
    if (options === undefined) return {}
    if (
        options.timeoutMs !== undefined &&
        (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 0)
    ) {
        throw new TypeError(
            'RuntimeClient: call timeoutMs must be a non-negative number.'
        )
    }
    if (options.idempotencyKey?.trim() === '') {
        throw new TypeError('RuntimeClient: idempotencyKey must not be empty.')
    }
    if (options.subjectId?.trim() === '') {
        throw new TypeError('RuntimeClient: subjectId must not be empty.')
    }
    if (options.traceparent?.trim() === '') {
        throw new TypeError('RuntimeClient: traceparent must not be empty.')
    }
    if (options.ifNoneMatch?.trim() === '') {
        throw new TypeError('RuntimeClient: ifNoneMatch must not be empty.')
    }
    if (options.ifModifiedSince?.trim() === '') {
        throw new TypeError('RuntimeClient: ifModifiedSince must not be empty.')
    }
    for (const [name, value] of Object.entries(options.headers ?? {})) {
        if (name.trim() === '' || /[\r\n]/u.test(name)) {
            throw new TypeError(
                'RuntimeClient: header names must be non-empty tokens.'
            )
        }
        if (/[\r\n]/u.test(value)) {
            throw new TypeError(
                `RuntimeClient: header "${name}" must not contain CR or LF.`
            )
        }
    }
    return options
}

/**
 * Read a token file synchronously because `isAvailable()` is a synchronous
 * predicate. A missing, unreadable or empty file simply means "no token from
 * this source"; the content is never part of an error.
 */
export function readTokenFile(path: string): string | undefined {
    try {
        const token = readFileSync(path, 'utf8').trim()
        return token === '' ? undefined : token
    } catch {
        return undefined
    }
}
