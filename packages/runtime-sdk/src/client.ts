import { statSync } from 'node:fs'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'

import { runtimeAppContract } from './contract'
import {
    PlatformAbsentError,
    RuntimeAbortError,
    RuntimeProtocolError,
    normalizeRuntimeError,
} from './errors'
import {
    RUNTIME_PROTOCOL_VERSION,
    readTokenFile,
    resolveRuntimeOptions,
} from './options'
import {
    combineSignals,
    timeoutSignal,
} from '@deployer/orpc-utils/client/fetch-with-timeout'

import { unixSocketFetch } from './transport/unix-fetch'

import type { RuntimeLogsPage } from '@deployer/runtime-app-contracts'

import type { RuntimeAppClient } from './contract'
import type { FetchLike } from './fetch'
import type { ResolvedRuntimeOptions, RuntimeClientOptions } from './options'

export type { RuntimeClientOptions } from './options'
// `index.ts` publishes the contract client under this name; it is the same
// type the class is built from, not a second hand-written surface.
export type { RuntimeAppClient as RuntimeContractClient } from './contract'

export type RuntimeWhoami = Awaited<
    ReturnType<RuntimeAppClient['meta']['whoami']>
>
export type RuntimeInfo = Awaited<ReturnType<RuntimeAppClient['meta']['info']>>

/** The resolved configuration snapshot returned by `config.get`. */
export type RuntimeConfigSnapshot = Awaited<
    ReturnType<RuntimeAppClient['config']['get']>
>

/** The evaluated flags returned by `flags.evaluate`. */
export type RuntimeFlagsEvaluations = Awaited<
    ReturnType<RuntimeAppClient['flags']['evaluate']>
>

/** One job schedule row returned by `jobs.list`. */
export type RuntimeJobSchedule = Awaited<
    ReturnType<RuntimeAppClient['jobs']['list']>
>['jobs'][number]

/** One job execution row returned by `jobs.listRuns`. */
export type RuntimeJobRun = Awaited<
    ReturnType<RuntimeAppClient['jobs']['listRuns']>
>['runs'][number]

/** One durable app job returned by `jobs.enqueue` and `jobs.get`. */
export type RuntimeAppJob = Awaited<
    ReturnType<RuntimeAppClient['jobs']['enqueue']>
>

/** The enqueue body accepted by `jobs.enqueue`. */
export type RuntimeJobEnqueueInput = Parameters<
    RuntimeAppClient['jobs']['enqueue']
>[0]

/** One followed log line: the same shape a `logs.query` page carries. */
export type RuntimeLogLine = RuntimeLogsPage['lines'][number]

/** The input a followed log read accepts (tail is required at the wire, defaulted by the contract). */
export type RuntimeLogStreamInput = Parameters<
    RuntimeAppClient['logs']['stream']
>[0]

/** Per-call options of a followed read; `signal` cancels the stream. */
export type RuntimeLogStreamOptions = Exclude<
    Parameters<RuntimeAppClient['logs']['stream']>[1],
    undefined
>

/** The one transport shape with a lifetime the SDK can end. */
type ClosableFetch = FetchLike & { readonly close: () => void }

/**
 * Only an SDK-created transport has `close()`; a caller's fetch may not, and
 * it belongs to the caller either way.
 */
function hasClose(value: FetchLike): value is ClosableFetch {
    return 'close' in value && typeof value.close === 'function'
}

function isUnixSocket(path: string): boolean {
    try {
        return statSync(path).isSocket()
    } catch {
        // ENOENT (not deployed here), EACCES (someone else's directory) and
        // ENOTDIR all answer the same question the same way: not usable now.
        return false
    }
}

/**
 * The iterator an SSE call resolves to: opening the response happens on the
 * call, then `next()` pulls one line. Spelled directly instead of derived from
 * `ContractRouterClient`, whose event-iterator return type resolves to an
 * error type under the type-aware linter.
 */
type RuntimeLogStreamIterator = AsyncIterator<RuntimeLogLine>

/**
 * An `eventIterator` procedure answers a promise of an iterator (the SSE
 * response is opened by the call), while a caller wants an iterable it can
 * `for await`. Deferring the call to the first `next()` keeps an unused stream
 * from opening a socket, and `return()` closes the SSE body when the consumer
 * stops early.
 */
async function* linesOf(
    open: () => Promise<RuntimeLogStreamIterator>
): AsyncGenerator<RuntimeLogLine> {
    const iterator = await open()
    try {
        for (;;) {
            const step = await iterator.next()
            if (step.done === true) return
            yield step.value
        }
    } finally {
        await iterator.return?.()
    }
}

/**
 * The typed client for the Runtime API: oRPC `OpenAPILink` over a Unix socket.
 *
 * The constructor never touches the platform. A process may import this module
 * and build a client before the runtime is present (a config module evaluated
 * at boot, a test harness), so absence is reported by `isAvailable()` and by a
 * precise `PlatformAbsentError` on the first call — never by a throw here and
 * never by a silent no-op.
 */
export class RuntimeClient {
    /** The socket this client targets (the configured path, or the default). */
    readonly socketPath: string
    /** The response-headers deadline in milliseconds; `0` means none. */
    readonly timeoutMs: number
    /** The contract's meta procedures, typed from the shared contract. */
    readonly meta: RuntimeAppClient['meta']
    /** The contract's discovery procedures, typed from the shared contract. */
    readonly discovery: RuntimeAppClient['discovery']
    /** The contract's config procedures, typed from the shared contract. */
    readonly config: RuntimeAppClient['config']
    /** The contract's flags procedures, typed from the shared contract. */
    readonly flags: RuntimeAppClient['flags']
    /** The contract's jobs procedures (schedules, runs, durable enqueue/get). */
    readonly jobs: RuntimeAppClient['jobs']
    /** `query` is one bounded page; `stream` follows the same line shape as an iterable. */
    readonly logs: Omit<RuntimeAppClient['logs'], 'stream'> & {
        readonly stream: (
            input: RuntimeLogStreamInput,
            options?: RuntimeLogStreamOptions
        ) => AsyncIterable<RuntimeLogLine>
    }
    /** The contract's metrics procedures, typed from the shared contract. */
    readonly metrics: RuntimeAppClient['metrics']

    private readonly resolved: ResolvedRuntimeOptions
    private readonly transport: FetchLike
    private readonly ownsTransport: boolean
    private readonly closeTransport: (() => void) | undefined
    /**
     * One controller for the client's lifetime. `close()` aborts it, which
     * cancels every in-flight call through the signal combined per request.
     */
    private readonly lifecycle = new AbortController()
    private closed = false
    private closePromise: Promise<void> | undefined

    constructor(options: RuntimeClientOptions = {}) {
        const resolved = resolveRuntimeOptions(options)
        this.resolved = resolved
        this.socketPath = resolved.socketPath
        this.timeoutMs = resolved.timeoutMs

        // A custom fetch belongs to the caller: `close()` must not destroy a
        // transport the SDK did not create, and that fetch may have no close().
        this.ownsTransport = options.fetch === undefined
        const transport =
            options.fetch ??
            unixSocketFetch({
                socketPath: resolved.socketPath,
                token: resolved.token,
                timeoutMs: resolved.timeoutMs,
            })
        this.transport = transport
        this.closeTransport =
            this.ownsTransport && hasClose(transport)
                ? transport.close.bind(transport)
                : undefined

        const link = new OpenAPILink(runtimeAppContract, {
            // A fetch URL must be absolute. The transport keeps only the path
            // and query, so this origin is a placeholder with no TCP meaning.
            origin: 'http://deployer',
            // The node agent mounts the handler at `/api`; every procedure
            // already carries `/v1/...`. Nothing here duplicates either.
            url: '/api',
            fetch: (url, init, _options, path) => this.request(url, init, path),
            headers: () => ({
                'x-deployer-runtime-version': String(RUNTIME_PROTOCOL_VERSION),
            }),
            // The link decodes an error response AFTER `fetch` resolves, so an
            // HTTP refusal (an `ORPCError`) is raised outside `request`. This
            // interceptor wraps the whole call — encode, transport, decode —
            // and is the one seam that sees that error. `request` normalizes
            // the transport failures it does see; normalization is idempotent
            // for the errors that cross both layers.
            interceptors: [
                async (interceptorOptions) => {
                    try {
                        return await interceptorOptions.next()
                    } catch (error) {
                        throw normalizeRuntimeError(error, {
                            token: this.currentToken(),
                            timeoutMs: this.timeoutMs,
                            procedure: interceptorOptions.path,
                            socketPath: this.socketPath,
                            callerSignal: interceptorOptions.signal,
                        })
                    }
                },
            ],
        })

        const api = createORPCClient<RuntimeAppClient>(link)
        this.meta = api.meta
        this.discovery = api.discovery
        this.config = api.config
        this.flags = api.flags
        this.jobs = api.jobs
        const logs = api.logs
        this.logs = {
            query: logs.query,
            stream: (input, options) =>
                linesOf(() => logs.stream(input, options)),
        }
        this.metrics = api.metrics
    }

    /** Who the runtime is serving; the only call that returns scopes. */
    whoami(): Promise<RuntimeWhoami> {
        return this.meta.whoami({})
    }

    /** The protocol range and features this runtime supports. */
    info(): Promise<RuntimeInfo> {
        return this.meta.info({})
    }

    /**
     * A cheap, synchronous hint: is a call worth attempting right now?
     *
     * Checks the declaration, the protocol, the socket file and the credential
     * — without dialing the socket, which is what makes it usable in a startup
     * branch. A `true` result is not a guarantee (the agent can still refuse
     * or race a close); the call's typed error remains the source of truth.
     */
    isAvailable(): boolean {
        if (this.closed) return false
        if (!this.resolved.socketConfigured) return false
        if (this.resolved.protocolVersion !== RUNTIME_PROTOCOL_VERSION) {
            return false
        }
        if (!isUnixSocket(this.resolved.socketPath)) return false
        // One read per check: a rotation is picked up on the next check.
        return this.currentToken() !== undefined
    }

    /**
     * End the client's lifetime. Idempotent: the first call closes, later calls
     * await the same promise. After it, `ensureReady()` reports a closed client
     * and `isAvailable()` is false.
     */
    close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    [Symbol.asyncDispose](): Promise<void> {
        return this.close()
    }

    private finishClose(): Promise<void> {
        // Set before aborting so a request that starts during `close()` fails
        // as closed instead of racing a transport that is being destroyed.
        this.closed = true
        this.lifecycle.abort()
        this.closeTransport?.()
        return Promise.resolve()
    }

    /**
     * Everything that must be true before a byte reaches the socket.
     *
     * Runs per request, not once in the constructor: the token file can rotate,
     * and a caller may build the client before the platform is ready and call
     * it after. A missing prerequisite never reaches the handler and never
     * silently succeeds — it is the typed error the caller asked about.
     *
     * Token precedence, highest first:
     *   1. `resolved.token` — the explicit `token` option, else
     *      `DEPLOYER_RUNTIME_TOKEN`;
     *   2. `readTokenFile(resolved.tokenFile)` — the explicit `tokenFile`, else
     *      the default `/run/deployer-runtime/token`.
     * The file is read on every request so a rotated credential is picked up
     * without rebuilding the client.
     */
    private ensureReady(): string {
        if (this.closed) {
            throw new RuntimeAbortError('The RuntimeClient is closed.')
        }
        if (!this.resolved.socketConfigured) {
            throw new PlatformAbsentError('DEPLOYER_RUNTIME_SOCKET')
        }
        if (this.resolved.protocolVersion !== RUNTIME_PROTOCOL_VERSION) {
            throw new RuntimeProtocolError({
                expectedVersion: String(RUNTIME_PROTOCOL_VERSION),
                actualVersion:
                    this.resolved.protocolDeclared ??
                    String(this.resolved.protocolVersion),
            })
        }
        const token = this.currentToken()
        if (token === undefined) {
            throw new PlatformAbsentError('DEPLOYER_RUNTIME_TOKEN')
        }
        return token
    }

    private currentToken(): string | undefined {
        return this.resolved.token ?? readTokenFile(this.resolved.tokenFile)
    }

    /**
     * One authenticated round trip.
     *
     * The guard runs first, so absence and protocol mismatch are answered
     * without touching the socket. The credential is resolved per request (not
     * captured in the link) and only ever set as a bearer header: never in the
     * URL, a log, or an error body.
     */
    private async request(
        url: string,
        init: RequestInit,
        path: readonly string[]
    ): Promise<Response> {
        const token = this.ensureReady()

        const headers = new Headers(init.headers)
        headers.set('authorization', `Bearer ${token}`)

        const callerSignal = init.signal ?? undefined
        const signals: AbortSignal[] = [this.lifecycle.signal]
        if (callerSignal !== undefined) signals.push(callerSignal)

        // The SDK's own transport already enforces `timeoutMs`; a second
        // deadline here would race it. A custom fetch gets the same contract
        // applied by the client, otherwise injecting a fetch would silently
        // remove the deadline.
        let deadline: AbortSignal | undefined
        if (!this.ownsTransport && this.timeoutMs > 0) {
            // `timeoutSignal` is `AbortSignal.timeout` where the runtime has
            // it (which keeps the TimeoutError reason) and a guarded
            // controller fallback elsewhere.
            deadline = timeoutSignal(this.timeoutMs)
            signals.push(deadline)
        }

        // The shared combinator forwards the aborting source's reason and
        // removes its fallback listeners on cleanup, so a completed call
        // leaves nothing registered on the long-lived lifecycle signal.
        const { signal, cleanup } = combineSignals(...signals)
        try {
            return await this.transport(url, { ...init, headers, signal })
        } catch (error) {
            throw normalizeRuntimeError(error, {
                token,
                timeoutMs: this.timeoutMs,
                // Only a deadline the client applied can be reported here; the
                // transport reports its own timeout as a RuntimeTimeoutError.
                timedOut: deadline?.aborted === true,
                procedure: path,
                socketPath: this.socketPath,
                callerSignal,
            })
        } finally {
            cleanup()
        }
    }
}
