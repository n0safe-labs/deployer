import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import {
    UNIX_TRANSPORT_MAX_TIMEOUT_MS,
    UNIX_TRANSPORT_MAX_VERSION,
    UNIX_TRANSPORT_MIN_VERSION,
    UNIX_TRANSPORT_PROTOCOL_VERSION,
} from './unix-protocol'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type { OpenAPIHandlerOptions } from '@orpc/openapi/node'
import type { AnyRouter } from '@orpc/server'
import type { StandardHandlerPlugin } from '@orpc/server/standard'
import type { IncomingHttpHeaders } from 'node:http'

/** Where the socket is in its lifecycle, in the order it moves through them. */
export type UnixTransportState =
    'idle' | 'binding' | 'listening' | 'draining' | 'closed'

/**
 * The input to the context builder. It never carries the body: the handler
 * reads that straight from the socket.
 */
export type UnixRequest = {
    /** The HTTP method as received. */
    readonly method: string
    /** The URL pathname only; the query string is not part of it. */
    readonly path: string
    readonly headers: IncomingHttpHeaders
    /** Assigned by the transport, echoed in logs and error bodies. */
    readonly requestId: string
    /** The caller the auth provider vouched for. */
    readonly workload: WorkloadPrincipal
    /** Aborted on client disconnect and when the transport drains. */
    readonly signal: AbortSignal
}

/**
 * The oRPC context every procedure receives.
 *
 * `'effect/context'` is deliberately `unknown`: this package must not import
 * `@deployer/nest-effect`; it depends only on `effect` itself, which owns no
 * app services. An app that wants a typed Effect context intersects this
 * type (`type AppContext = UnixContext &
 * { 'effect/context': AppServices }`) and then types its router with
 * `os.$context<AppContext>()`.
 */
export type UnixContext = {
    readonly workload: WorkloadPrincipal
    readonly request: { readonly headers: IncomingHttpHeaders }
    readonly requestId: string
    readonly 'effect/context': unknown
}

/** Everything the one `OpenAPIHandler` on this socket needs. */
export type UnixTransportOpenAPIOptions = {
    /** The router the handler serves. */
    readonly router: AnyRouter
    /** The mount point for every procedure, e.g. `/api`; normalised on resolve. */
    readonly prefix: `/${string}`
    /** Where `spec` is served; omit both and no spec route exists. */
    readonly specPath?: `/${string}`
    /**
     * A pre-generated, shape-only OpenAPI document served verbatim. Omitted,
     * the transport exposes no spec route: it never generates one at runtime.
     */
    readonly spec?: unknown
    /**
     * Knobs passed to the handler, minus `plugins`: the transport owns that
     * chain, so the body limit always runs first.
     */
    readonly handlerOptions?: Omit<
        OpenAPIHandlerOptions<UnixContext>,
        'plugins'
    >
}

/** Runtime protocol negotiation and deadline tunables. */
export type UnixTransportProtocolOptions = {
    /** Version advertised in the response header; defaults to 1. */
    readonly version?: number
    /** Oldest request version accepted; defaults to 1. */
    readonly minVersion?: number
    /** Newest request version accepted; defaults to 1. */
    readonly maxVersion?: number
    /** When true (default), `/api/...` requires `X-Deployer-Runtime-Version`. */
    readonly enforce?: boolean
    /** Maximum server deadline and default for `X-Deployer-Timeout-Ms`; default 30 000 ms. */
    readonly maxTimeoutMs?: number
}

export type ResolvedUnixTransportProtocolOptions = {
    readonly version: number
    readonly minVersion: number
    readonly maxVersion: number
    readonly enforce: boolean
    readonly maxTimeoutMs: number
}

/**
 * Everything needed to bind one socket and serve one handler on it.
 *
 * Auth and context building are not options: they are the
 * `UnixAuthProvider` and `UnixContextBuilder` services supplied through the
 * transport deps/layer (see `UnixTransportDeps` in
 * `unix-transport.service.ts`), and there is no logger option — lifecycle
 * lines go through Effect logging.
 */
export type UnixTransportOptions = {
    /** Absolute socket path. The parent directory is created on bind. */
    readonly path: string
    /**
     * Socket file mode after bind; defaults to
     * `UNIX_TRANSPORT_DEFAULTS.mode`.
     */
    readonly mode?: number
    /**
     * Owner applied after bind. A failure is fatal: the transport fails closed
     * instead of serving a socket it cannot vouch for.
     */
    readonly owner?: { readonly uid: number; readonly gid: number }
    /** Mode of the parent directory when the transport creates it. */
    readonly directoryMode?: number
    /** Largest request body accepted, in bytes; the body limit runs first. */
    readonly bodyLimitBytes?: number
    /** How long a drain waits for in-flight requests before closing them. */
    readonly drainTimeoutMs?: number
    /** Write a `<path>.ready` marker next to the socket once it is listening. */
    readonly readyFile?: boolean
    /** Protocol version negotiation and request deadline defaults. */
    readonly protocol?: UnixTransportProtocolOptions
    readonly openapi: UnixTransportOpenAPIOptions
    /** Handler plugins that run after the transport's body-limit plugin. */
    readonly plugins?: readonly StandardHandlerPlugin<UnixContext>[]
}

/**
 * Defaults for the tunables: a private socket, a directory others can enter,
 * a 16 MiB body, a ten-second drain and a ready file.
 */
export const UNIX_TRANSPORT_DEFAULTS = {
    mode: 0o660,
    directoryMode: 0o755,
    bodyLimitBytes: 16 * 1024 * 1024,
    drainTimeoutMs: 10_000,
    readyFile: true,
} as const

/**
 * `UnixTransportOptions` with every default applied.
 *
 * Resolving once at the module boundary means the service and its lifecycle
 * helpers never re-check a default or guess whether a tunable was set.
 */
export type ResolvedUnixTransportOptions = {
    /** Absolute socket path; `assertSocketPath` validates it, not this type. */
    readonly path: string
    readonly mode: number
    readonly owner?: { readonly uid: number; readonly gid: number }
    readonly directoryMode: number
    readonly bodyLimitBytes: number
    readonly drainTimeoutMs: number
    readonly readyFile: boolean
    readonly protocol: ResolvedUnixTransportProtocolOptions
    readonly openapi: UnixTransportOpenAPIOptions
    /** Always present: `[]` when the app declared none. */
    readonly plugins: readonly StandardHandlerPlugin<UnixContext>[]
}

/**
 * Apply the defaults and reject what would otherwise fail at bind time.
 *
 * Pure: it reads no filesystem and never mutates `options`, so it is cheap to
 * call in a test. Socket-path rules are not decided here; `assertSocketPath`
 * owns those because they depend on the running platform.
 */
export function resolveUnixTransportOptions(
    options: UnixTransportOptions
): ResolvedUnixTransportOptions {
    const mode = options.mode ?? UNIX_TRANSPORT_DEFAULTS.mode
    assertFileMode('mode', mode)

    const directoryMode =
        options.directoryMode ?? UNIX_TRANSPORT_DEFAULTS.directoryMode
    assertFileMode('directoryMode', directoryMode)

    const bodyLimitBytes =
        options.bodyLimitBytes ?? UNIX_TRANSPORT_DEFAULTS.bodyLimitBytes
    if (!Number.isSafeInteger(bodyLimitBytes) || bodyLimitBytes < 1) {
        throw new RangeError(
            `UnixTransport: bodyLimitBytes must be a positive safe integer, got ${String(bodyLimitBytes)}.`
        )
    }

    const drainTimeoutMs =
        options.drainTimeoutMs ?? UNIX_TRANSPORT_DEFAULTS.drainTimeoutMs
    if (!Number.isInteger(drainTimeoutMs) || drainTimeoutMs < 0) {
        throw new RangeError(
            `UnixTransport: drainTimeoutMs must be a non-negative integer, got ${String(drainTimeoutMs)}.`
        )
    }

    const protocol = resolveProtocol(options.protocol)

    assertOpenAPIRouter(options.openapi.router)
    const prefix = normalisePrefix(options.openapi.prefix)
    const { specPath } = options.openapi
    if (specPath !== undefined) assertSpecPath(specPath)

    return {
        path: options.path,
        mode,
        owner: options.owner,
        directoryMode,
        bodyLimitBytes,
        drainTimeoutMs,
        readyFile: options.readyFile ?? UNIX_TRANSPORT_DEFAULTS.readyFile,
        protocol,
        openapi: { ...options.openapi, prefix },
        plugins: options.plugins ?? [],
    }
}

function resolveProtocol(
    options: UnixTransportProtocolOptions | undefined
): ResolvedUnixTransportProtocolOptions {
    const version = options?.version ?? UNIX_TRANSPORT_PROTOCOL_VERSION
    const minVersion = options?.minVersion ?? UNIX_TRANSPORT_MIN_VERSION
    const maxVersion = options?.maxVersion ?? UNIX_TRANSPORT_MAX_VERSION
    const enforce = options?.enforce ?? true
    const maxTimeoutMs = options?.maxTimeoutMs ?? UNIX_TRANSPORT_MAX_TIMEOUT_MS
    for (const [name, value] of [
        ['version', version],
        ['minVersion', minVersion],
        ['maxVersion', maxVersion],
    ] as const) {
        if (!Number.isSafeInteger(value) || value < 1) {
            throw new RangeError(
                `UnixTransport: protocol.${name} must be a positive safe integer, got ${String(value)}.`
            )
        }
    }
    if (minVersion > maxVersion) {
        throw new RangeError(
            `UnixTransport: protocol.minVersion (${String(minVersion)}) must be <= protocol.maxVersion (${String(maxVersion)}).`
        )
    }
    if (version < minVersion || version > maxVersion) {
        throw new RangeError(
            `UnixTransport: protocol.version (${String(version)}) must be within [${String(minVersion)}, ${String(maxVersion)}].`
        )
    }
    if (!Number.isSafeInteger(maxTimeoutMs) || maxTimeoutMs < 1) {
        throw new RangeError(
            `UnixTransport: protocol.maxTimeoutMs must be a positive safe integer, got ${String(maxTimeoutMs)}.`
        )
    }
    return { version, minVersion, maxVersion, enforce, maxTimeoutMs }
}

function assertFileMode(name: string, value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0o777) {
        throw new RangeError(
            `UnixTransport: ${name} must be an integer between 0 and 0o777, got ${String(value)}.`
        )
    }
}

/**
 * `unknown` on purpose: the option is typed as a router, but a JavaScript
 * caller can still pass nothing, and that must fail with this message instead
 * of a property access on `undefined`.
 */
function assertOpenAPIRouter(value: unknown): void {
    if (typeof value !== 'object' || value === null) {
        throw new TypeError('The openapi router is required')
    }
}

function assertSpecPath(value: string): void {
    if (!value.startsWith('/')) {
        throw new TypeError(
            `UnixTransport: openapi.specPath must start with '/', got ${JSON.stringify(value)}.`
        )
    }
    if (value.includes('?') || value.includes('#')) {
        throw new TypeError(
            `UnixTransport: openapi.specPath must not contain '?' or '#', got ${JSON.stringify(value)}.`
        )
    }
    if (value.length > 1 && value.endsWith('/')) {
        throw new TypeError(
            `UnixTransport: openapi.specPath must not end with '/', got ${JSON.stringify(value)}.`
        )
    }
}

/**
 * A mount point: exactly one leading slash and no trailing slash (`/` itself
 * excepted), so the service can join a procedure path onto it with a plain
 * string concatenation.
 */
function normalisePrefix(value: string): `/${string}` {
    if (!value.startsWith('/')) {
        throw new TypeError(
            `UnixTransport: openapi.prefix must start with '/', got ${JSON.stringify(value)}.`
        )
    }
    if (value.startsWith('//')) {
        throw new TypeError(
            `UnixTransport: openapi.prefix must not start with '//', got ${JSON.stringify(value)}.`
        )
    }
    if (/[\s?#]/.test(value)) {
        throw new TypeError(
            `UnixTransport: openapi.prefix must not contain '?', '#' or whitespace, got ${JSON.stringify(value)}.`
        )
    }

    const rest = trimTrailingSlash(value.slice(1))
    return `/${rest}`
}
