import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'

/* eslint-disable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging --
 * The contract namespaces cannot be declared statically (they are a mapped type
 * over `bffContract`), so they reach the class through declaration merging and
 * are supplied at runtime by the proxy in the constructor. Removing the merge
 * would require copying hundreds of signatures, which is exactly the drift the
 * SDK exists to prevent.
 */
import { bffContract } from '@deployer/bff-contracts'

import {
    combineSignals,
    isAsyncIterable,
} from '@deployer/orpc-utils/client/fetch-with-timeout'

import { normalizeError } from '../transport/errors'
import {
    defaultFetch,
    normalizeBaseUrl,
    requestHeaders,
} from '../transport/http'
import { paginationHelpers } from '../pagination/pagination'
import { createDeployerStreams } from '../streams'
import { waitForRelease as waitForReleaseProcedure } from '../transport/wait'

import type { FetchLike } from '../transport/http'
import type { PaginationHelpers } from '../pagination/pagination'
import type { DeployerStreams } from '../streams'
import type { DeployerApi, ReleaseDetail, ReleaseHandle } from '../types/types'
import type { WaitForReleaseOptions } from '../transport/wait'

/** The default deadline for one unary call. A stream owns its own lifetime. */
export const DEFAULT_TIMEOUT_MS = 30_000

export type DeployerClientOptions = {
    /**
     * Absolute `http(s)` URL of the BFF, optionally with a path prefix. In a
     * browser a path such as `/api` is also accepted; Node's fetch requires an
     * absolute URL.
     */
    readonly baseUrl: string
    /**
     * The credential. A Better Auth session token or an API key (`dk_…`).
     * Sent as `Authorization: Bearer …`; an API key is also sent as
     * `x-api-key`, which is the spelling the API-key plugin reads.
     */
    readonly token: string
    /** A custom fetch (tests, a proxy, an instrumented global fetch). */
    readonly fetch?: FetchLike
    /** Extra request headers. `accept`, `authorization` and `x-api-key` are owned by the SDK. */
    readonly headers?: Readonly<Record<string, string>>
    /**
     * Deadline for one unary call, in milliseconds. `0` disables the deadline.
     * Streams are not bounded by this: their lifetime is controlled by the
     * `signal` passed to the stream helper.
     *
     * @default 30_000
     */
    readonly timeoutMs?: number
}

/**
 * The SDK's public client surface.
 *
 * The namespace members (`projects`, `services`, `releases`, …) are merged
 * from `ContractRouterClient<BffContract>` and exposed at runtime through a
 * proxy; the helpers below are the SDK's own additions. There is no second
 * list of procedure types to keep in sync.
 */
export interface DeployerClient extends DeployerApi {}

/** `then`/`toString`/… must stay the function's own, not a procedure lookup. */
const RESERVED_CLIENT_KEYS = new Set([
    'then',
    'bind',
    'call',
    'apply',
    'valueOf',
    'toString',
    'toJSON',
])

const CLIENT_STATE: unique symbol = Symbol('deployer.sdk.client')

type CallOptions = {
    readonly signal?: AbortSignal
    readonly lastEventId?: string
    readonly context?: Record<string, unknown>
}

type Runtime = {
    readonly token: string
    readonly timeoutMs: number
    readonly fetch: FetchLike
}

/**
 * Wrap the oRPC proxy once, at its root.
 *
 * Every procedure call gets the deadline, the caller's abort signal and the
 * error normalization; every nested namespace is wrapped lazily with its own
 * path (used only for error labels). Streaming procedures are identified by
 * the contract's own naming rule (`…Stream`) and skip the unary deadline, so
 * a long-lived log tail is not killed at 30 seconds.
 */
function wrapClient<T extends object>(
    node: T,
    path: readonly string[],
    runtime: Runtime
): T {
    const cache = new Map<string, unknown>()

    return new Proxy(node, {
        apply(target, _thisArg, args: unknown[]) {
            return invokeProcedure(
                target as (...args: unknown[]) => unknown,
                args,
                path,
                runtime
            )
        },
        get(target, property, receiver) {
            if (
                typeof property !== 'string' ||
                RESERVED_CLIENT_KEYS.has(property)
            ) {
                return Reflect.get(target, property, receiver)
            }
            if (cache.has(property)) return cache.get(property)

            const value: unknown = Reflect.get(target, property, receiver)
            if (typeof value !== 'function') {
                cache.set(property, value)
                return value
            }

            const wrapped = wrapClient(value, [...path, property], runtime)
            cache.set(property, wrapped)
            return wrapped
        },
    })
}

async function invokeProcedure(
    target: (...args: unknown[]) => unknown,
    args: unknown[],
    path: readonly string[],
    runtime: Runtime
): Promise<unknown> {
    const input = args[0]
    const callOptions = (args[1] ?? {}) as CallOptions
    const callerSignal = callOptions.signal
    const isStream = path.at(-1)?.endsWith('Stream') === true

    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new AbortController()
    if (!isStream && runtime.timeoutMs > 0) {
        timer = setTimeout(() => {
            timedOut = true
            deadline.abort()
        }, runtime.timeoutMs)
    }

    const { signal, cleanup } = combineSignals(
        callerSignal,
        timer === undefined ? undefined : deadline.signal
    )
    const nextOptions: CallOptions = {
        ...callOptions,
        ...(signal === undefined ? {} : { signal }),
    }

    let streamOwnsCleanup = false
    try {
        const result = await target(input, nextOptions)
        if (isAsyncIterable(result)) {
            // The combined signal must stay wired for the stream's whole life;
            // its listeners are released when the stream ends, not here.
            streamOwnsCleanup = true
            return normalizeStream(result, path, runtime, callerSignal, cleanup)
        }
        return result
    } catch (error) {
        throw normalizeError(error, {
            token: runtime.token,
            timeoutMs: runtime.timeoutMs,
            timedOut,
            callerSignal,
            procedure: path,
        })
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        if (!streamOwnsCleanup) cleanup()
    }
}

function normalizeStream<T>(
    source: AsyncIterable<T>,
    path: readonly string[],
    runtime: Runtime,
    callerSignal: AbortSignal | undefined,
    cleanup: () => void = () => undefined
): AsyncIterable<T> {
    return (async function* normalized() {
        try {
            yield* source
        } catch (error) {
            throw normalizeError(error, {
                token: runtime.token,
                timeoutMs: runtime.timeoutMs,
                callerSignal,
                procedure: path,
            })
        } finally {
            cleanup()
        }
    })()
}

function acceptForPath(path: readonly string[]): string {
    return path.at(-1)?.endsWith('Stream') === true
        ? 'text/event-stream'
        : 'application/json'
}

/**
 * The typed client. One instance owns one base URL and one credential; unlike
 * a cookie jar, credentials are never persisted or re-derived by the SDK.
 */
export class DeployerClient {
    /** The normalized base URL the client talks to (no token, no trailing slash). */
    readonly baseUrl: string
    /** The unary-call deadline in milliseconds; `0` means none. */
    readonly timeoutMs: number
    /** Offset and cursor pagination helpers. */
    readonly pagination: PaginationHelpers = paginationHelpers
    /** Resumable SSE streams for release logs and service observability. */
    readonly streams: DeployerStreams

    private readonly [CLIENT_STATE]: DeployerApi

    constructor(options: DeployerClientOptions) {
        const base = normalizeBaseUrl(options.baseUrl)
        if (options.token === '') {
            throw new TypeError('DeployerClient: token must not be empty.')
        }
        const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
            throw new TypeError(
                'DeployerClient: timeoutMs must be a non-negative number.'
            )
        }

        const fetchImpl = options.fetch ?? defaultFetch()
        const extraHeaders = options.headers ?? {}
        const runtime: Runtime = {
            token: options.token,
            timeoutMs,
            fetch: fetchImpl,
        }

        const link = new OpenAPILink(bffContract, {
            origin: base.origin,
            url: base.path,
            fetch: fetchImpl,
            headers: (_callOptions, path) =>
                requestHeaders(
                    options.token,
                    extraHeaders,
                    acceptForPath(path)
                ),
        })

        const raw = createORPCClient<DeployerApi>(link)
        this[CLIENT_STATE] = wrapClient(raw, [], runtime)
        this.baseUrl = base.baseUrl
        this.timeoutMs = timeoutMs
        this.streams = createDeployerStreams({
            baseUrl: base.baseUrl,
            token: options.token,
            fetch: fetchImpl,
            headers: extraHeaders,
        })

        // A proxy is what makes the contract's namespace tree available on the
        // class instance without copying hundreds of methods. Own members win;
        // unknown string keys resolve through the wrapped oRPC client.
        return new Proxy(this, {
            get(target, property, receiver) {
                if (typeof property === 'string' && !(property in target)) {
                    return Reflect.get(
                        target[CLIENT_STATE],
                        property
                    ) as unknown
                }
                return Reflect.get(target, property, receiver)
            },
        })
    }

    /**
     * Wait for a release started by trigger/retry/rollback/promote/restart to
     * settle. Polls `releases.get`; use `streams.releaseLogs` for the log tail.
     */
    waitForRelease(
        handle: ReleaseHandle,
        options: WaitForReleaseOptions = {}
    ): Promise<ReleaseDetail> {
        return waitForReleaseProcedure(
            (releaseId, readOptions) =>
                this.releases.get({ params: { id: releaseId } }, readOptions),
            handle,
            options
        )
    }
}

/** Convenience factory for callers that do not want `new`. */
export function createDeployerClient(
    options: DeployerClientOptions
): DeployerClient {
    return new DeployerClient(options)
}
