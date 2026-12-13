import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'

import { OpenAPIHandler } from '@orpc/openapi/node'
import { COMMON_ERROR_STATUS_MAP, ORPCError } from '@orpc/server'
import { BodyLimitPlugin } from '@orpc/server/node'
import { Cause, Clock, Context, Deferred, Effect, Exit, Layer } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { UnixAuthError } from './auth/auth.errors'
import {
    UnixAuthProvider,
    type UnixAuthProviderShape,
} from './auth/unix-auth.provider'
import {
    UnixContextBuilder,
    type UnixContextBuilderShape,
} from './context/unix-context-builder'
import { readBearerToken } from './http/bearer-token'
import { exceedsBodyLimit } from './http/body-limit'
import { toErrorResponse, unixErrorBody } from './http/error-response'
import { healthSnapshot } from './http/health-response'
import { writeJson, writeJsonText } from './http/json-response'
import { REQUEST_ID_HEADER, resolveRequestId } from './http/request-id'
import { requestSignal } from './http/request-signal'
import { SocketFiles, type SocketFilesShape } from './lifecycle/socket-files'
import { assertSocketPath } from './lifecycle/socket-path'
import { SocketProbe, type SocketProbeShape } from './lifecycle/socket-probe'
import { UnixTransportError } from './unix-transport.errors'
import { resolveUnixTransportOptions } from './unix-transport.options'

import type {
    ResolvedUnixTransportOptions,
    UnixContext,
    UnixTransportOptions,
    UnixTransportState,
} from './unix-transport.options'

export { UnixTransportError }

/** The path the liveness probe answers on; auth-free and never a procedure. */
const HEALTH_PATH = '/health'

/**
 * The protocol major this transport advertises in
 * `x-deployer-runtime-version`; the contract owns the rest.
 */
export const UNIX_TRANSPORT_PROTOCOL_VERSION = 1

/**
 * The `node:http` callback bridge: run one Effect from a plain callback and
 * get its Promise back.
 *
 * This is the only host-supplied runner the transport uses, and only where
 * `node:http` hands it a callback: the request listener below and the server
 * `error` listener. Lifecycle programs (`bind`, `close`) and the pipeline
 * programs the collaborators return are Effects the host runs itself; they
 * are never executed through this bridge. The bridge the host passes decides
 * the environment (services, clock) the request pipeline runs in.
 */
export type RunBridge = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>

/**
 * Everything the impl class needs: tunables plus host capabilities.
 *
 * `auth`, `contextBuilder`, `probe` and `files` are the service shapes other
 * tags hand out; a host may pass the live implementations directly (as tests
 * do) or resolve the tags in a `Layer` (see `UnixTransport.layer`). They are
 * yielded inside the pipeline and lifecycle programs that use them, so they
 * may `yield*` the host's own services themselves. `run` is only the
 * callback bridge documented on `RunBridge`.
 */
export type UnixTransportDeps = {
    readonly options: UnixTransportOptions
    readonly ports: {
        readonly run: RunBridge
        readonly auth: UnixAuthProviderShape
        readonly contextBuilder: UnixContextBuilderShape
        readonly probe: SocketProbeShape
        readonly files: SocketFilesShape
    }
}

/** What resolving the `UnixTransport` tag hands a caller. */
export type UnixTransportShape = {
    /** The socket this instance binds; available before bootstrap. */
    readonly socketPath: string
    readonly state: () => UnixTransportState
    readonly isListening: () => boolean
    readonly inFlight: () => number
    /**
     * Bind the socket and publish the ready marker. Only valid from `idle`;
     * a failure is a `UnixTransportError` carrying the original message.
     */
    readonly bind: () => Effect.Effect<void, UnixTransportError>
    /**
     * Stop accepting, drain what is in flight, then unlink. Idempotent and
     * never fails: a close failure is logged and swallowed.
     */
    readonly close: () => Effect.Effect<void>
    /** Lifecycle alias for `bind()`, for hosts that drive bootstrap hooks. */
    readonly onApplicationBootstrap: () => Effect.Effect<void, unknown>
    /** Lifecycle alias for `close()`, for hosts that drive destroy hooks. */
    readonly onModuleDestroy: () => Effect.Effect<void, unknown>
}

/**
 * One Unix socket, one OpenAPI handler, one explicit lifecycle.
 *
 * The service owns the server: bind, permissions, the request pipeline, drain
 * and unlink. Feature code provides a router and the `UnixAuthProvider` and
 * `UnixContextBuilder` services; it never touches `node:http` or the socket
 * file.
 *
 * The pipeline is ordered on purpose:
 *
 *   request id -> health/spec -> prefix -> body limit -> bearer -> auth ->
 *   context -> OpenAPIHandler
 *
 * Auth runs before the handler, so an unauthenticated request cannot reach a
 * procedure. `/health` and a pre-generated spec are auth-free: liveness and
 * document shape are not secrets. The handler owns contract errors; this
 * service owns only the transport errors it can name (401/403/404/413/500).
 *
 * `OpenAPIHandler` takes the mount `prefix` per `handle` call, not in its
 * constructor (installed oRPC 2.0.0-beta.46); the handler is still built once.
 *
 * Time is read from Effect's `Clock` (`Clock.currentTimeMillis`): a
 * `Context.Reference` whose default is the live clock, so it needs no
 * provisioning and adds nothing to any `R` channel. A host or test that runs
 * `bind` may override it with `Effect.provideService(..., Clock.Clock, ...)`;
 * for requests, the clock in scope is whatever the host's `run` bridge runs
 * the pipeline with.
 *
 * There is deliberately no `run` member on the shape: the bound server is not
 * a forked loop, and service lifecycle (nest-effect) interrupts a `run`-shaped
 * loop first, so lifecycle goes through the explicit `bind`/`close` and their
 * `onApplicationBootstrap`/`onModuleDestroy` aliases. `layer` construction
 * does not bind; the scope finalizer closes idempotently.
 */
export class UnixTransportImpl implements UnixTransportShape {
    /** The socket this instance binds; available before bootstrap. */
    readonly socketPath: string

    private readonly options: ResolvedUnixTransportOptions
    private readonly ports: UnixTransportDeps['ports']
    private readonly handler: OpenAPIHandler<UnixContext>
    /** Serialised once: a spec is served verbatim and never re-encoded. */
    private readonly specBody: string | undefined
    private readonly specPath: `/${string}` | undefined
    private readonly constructedAtMillis = Date.now()
    private readonly server: Server

    private currentState: UnixTransportState = 'idle'
    private inFlightRequests = 0
    private idleDeferred: Deferred.Deferred<undefined> | null = null
    /** True only while this process listens on `socketPath`. */
    private bound = false
    private startedAtMillis: number | null = null
    private bindingDeferred: Deferred.Deferred<
        undefined,
        UnixTransportError
    > | null = null
    private closeDeferred: Deferred.Deferred<undefined> | null = null

    constructor(deps: UnixTransportDeps) {
        assertSocketPath(deps.options.path)
        this.options = resolveUnixTransportOptions(deps.options)
        this.ports = deps.ports
        this.socketPath = this.options.path
        this.handler = new OpenAPIHandler<UnixContext>(
            this.options.openapi.router,
            {
                ...this.options.openapi.handlerOptions,
                plugins: [
                    new BodyLimitPlugin<UnixContext>({
                        maxBodySize: this.options.bodyLimitBytes,
                    }),
                    ...this.options.plugins,
                ],
            }
        )

        const spec = this.options.openapi.spec
        this.specBody = spec === undefined ? undefined : JSON.stringify(spec)
        this.specPath =
            this.specBody === undefined
                ? undefined
                : (this.options.openapi.specPath ??
                  defaultSpecPath(this.options.openapi.prefix))

        this.server = createServer((request, response) => {
            void this.ports
                .run(this.handleEffect(request, response))
                .catch(() => undefined)
        })
    }

    state(): UnixTransportState {
        return this.currentState
    }

    isListening(): boolean {
        return this.currentState === 'listening'
    }

    inFlight(): number {
        return this.inFlightRequests
    }

    /**
     * Bind the socket and publish the ready marker, as an Effect.
     *
     * A failure here is a boot failure: serving without the socket would
     * leave the app running with no API and no signal that it is missing.
     * The socket this process did not bind is never removed — a live one
     * at the path is another agent's.
     *
     * One caller owns the attempt; concurrent callers await its outcome
     * through a `Deferred`, and a call while already listening succeeds as a
     * no-op.
     */
    bind(): Effect.Effect<void, UnixTransportError> {
        return Effect.gen({ self: this }, function* () {
            const decision = yield* Effect.sync(() => {
                if (this.currentState === 'listening') {
                    return { role: 'done' } as const
                }
                if (
                    this.currentState === 'binding' &&
                    this.bindingDeferred !== null
                ) {
                    return {
                        role: 'wait',
                        deferred: this.bindingDeferred,
                    } as const
                }
                if (this.currentState !== 'idle') {
                    return {
                        role: 'invalid',
                        state: this.currentState,
                    } as const
                }
                this.currentState = 'binding'
                this.bindingDeferred = Deferred.makeUnsafe<
                    undefined,
                    UnixTransportError
                >()
                return {
                    role: 'owner',
                    deferred: this.bindingDeferred,
                } as const
            })
            if (decision.role === 'done') return
            if (decision.role === 'wait') {
                yield* Deferred.await(decision.deferred)
                return
            }
            if (decision.role === 'invalid') {
                return yield* Effect.fail(
                    new UnixTransportError({
                        reason: `UnixTransport: cannot bind ${this.socketPath} from state "${decision.state}".`,
                    })
                )
            }
            const program = Effect.gen({ self: this }, function* () {
                yield* this.ports.files.ensureDirectory(
                    this.socketPath,
                    this.options.directoryMode
                )
                yield* this.ports.probe.clearStale(this.socketPath)
                yield* fromAbortable(
                    async (signal) => {
                        signal.throwIfAborted()
                        await listen(this.server, this.socketPath)
                        signal.throwIfAborted()
                    },
                    (error) => toUnixTransportError(error)
                )
                yield* Effect.sync(() => {
                    this.bound = true
                })
                yield* this.ports.files.applyPermissions(
                    this.socketPath,
                    this.options.mode,
                    this.options.owner
                )
                const millis = yield* Clock.currentTimeMillis
                yield* Effect.sync(() => {
                    this.startedAtMillis = millis
                })
                if (this.options.readyFile) {
                    yield* this.ports.files.writeReady(
                        this.socketPath,
                        new Date(millis)
                    )
                }
                const socketPath = this.socketPath
                yield* Effect.sync(() => {
                    this.server.on('error', (error) => {
                        void this.ports
                            .run(
                                Effect.logError(
                                    `UnixTransport: the server at ${socketPath} failed: ${messageOf(error)}`
                                )
                            )
                            .catch(() => undefined)
                    })
                })
                yield* Effect.sync(() => {
                    this.currentState = 'listening'
                })
                yield* Effect.logInfo(
                    `UnixTransport: listening at ${this.socketPath} (mode 0${this.options.mode.toString(8)})`
                )
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.gen({ self: this }, function* () {
                        yield* this.discardServer().pipe(
                            Effect.catchCause(() => Effect.void)
                        )
                        yield* this.discardSocketFiles().pipe(
                            Effect.catchCause(() => Effect.void)
                        )
                        yield* Effect.sync(() => {
                            this.currentState = 'closed'
                        })
                        return yield* Effect.fail(
                            toUnixTransportError(Cause.squash(cause))
                        )
                    })
                )
            )
            const exit = yield* Effect.exit(program)
            if (Exit.isSuccess(exit)) {
                yield* Deferred.succeed(decision.deferred, undefined)
                return
            }
            const error = toUnixTransportError(Cause.squash(exit.cause))
            yield* Deferred.fail(decision.deferred, error)
            return yield* Effect.fail(error)
        })
    }

    /**
     * Stop accepting, drain what is in flight, then unlink.
     *
     * Idempotent: a host destroy hook and a signal handler can both call
     * it, so the first caller owns the close and concurrent callers await
     * its outcome through a `Deferred`. The Effect never fails: a close
     * failure is logged and swallowed, because shutdown has no caller left
     * to report to.
     */
    close(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const decision = yield* Effect.sync(() => {
                if (this.currentState === 'closed') {
                    return { role: 'done' } as const
                }
                if (this.closeDeferred !== null) {
                    return {
                        role: 'wait',
                        deferred: this.closeDeferred,
                    } as const
                }
                this.closeDeferred = Deferred.makeUnsafe<undefined>()
                return { role: 'owner', deferred: this.closeDeferred } as const
            })
            if (decision.role === 'done') return
            if (decision.role === 'wait') {
                yield* Deferred.await(decision.deferred)
                return
            }
            const program = Effect.gen({ self: this }, function* () {
                // A host signal can arrive while bootstrap is still binding.
                // Waiting for that attempt keeps the state machine honest:
                // the socket either ends up bound and then drained, or never
                // exists.
                if (this.bindingDeferred !== null) {
                    yield* Deferred.await(this.bindingDeferred).pipe(
                        Effect.catch(() => Effect.void)
                    )
                }
                if (this.currentState === 'closed') {
                    yield* this.discardSocketFiles()
                    return
                }
                if (this.currentState === 'idle') {
                    yield* Effect.sync(() => {
                        this.currentState = 'closed'
                    })
                    return
                }

                yield* Effect.sync(() => {
                    this.currentState = 'draining'
                })
                const closedPromise = new Promise<void>((resolve) => {
                    this.server.close(() => {
                        resolve()
                    })
                })
                yield* Effect.sync(() => {
                    this.server.closeIdleConnections()
                })

                if (this.inFlightRequests > 0) {
                    const idle = Deferred.makeUnsafe<undefined>()
                    this.idleDeferred = idle
                    const outcome = yield* Effect.race(
                        Deferred.await(idle).pipe(Effect.as('idle' as const)),
                        Effect.sleep(this.options.drainTimeoutMs).pipe(
                            Effect.as('timeout' as const)
                        )
                    )
                    if (outcome === 'timeout') {
                        yield* Effect.logWarning(
                            `UnixTransport: drain timed out after ${String(this.options.drainTimeoutMs)}ms with ${String(this.inFlightRequests)} request(s) in flight`
                        )
                    }
                }
                yield* Effect.sync(() => {
                    this.server.closeAllConnections()
                })
                yield* fromAbortable(
                    async (signal) => {
                        signal.throwIfAborted()
                        await closedPromise
                        signal.throwIfAborted()
                    },
                    (error) => error
                )
                yield* this.discardSocketFiles()
                yield* Effect.sync(() => {
                    this.currentState = 'closed'
                })
                yield* Effect.logInfo(
                    `UnixTransport: closed ${this.socketPath}`
                )
            })
            const exit = yield* Effect.exit(program)
            if (Exit.isFailure(exit)) {
                yield* Effect.logError(
                    `UnixTransport: close failed: ${describeFailure(Cause.squash(exit.cause))}`
                )
            }
            yield* Deferred.succeed(decision.deferred, undefined)
        })
    }

    /**
     * Resolve nothing, then bind.
     *
     * Binding is a boot step: a socket the host expects must fail the
     * boot when it cannot be bound. There is no auth resolution here —
     * `auth` and `contextBuilder` are services the host wired before this
     * call.
     */
    onApplicationBootstrap(): Effect.Effect<void, unknown> {
        return this.bind()
    }

    onModuleDestroy(): Effect.Effect<void, unknown> {
        return this.close()
    }

    /**
     * The request pipeline as one Effect, run by the `node:http` listener
     * through the `run` bridge. It never fails: every collaborator outcome is
     * inspected as an `Exit` and answered in-band, and a backstop
     * `catchCause` writes the mapped error for anything escaping the body.
     * The `ensuring` finalizer ends the request exactly once, when this
     * fiber completes — which is after the handler has written its response,
     * so a drain never waits on socket teardown alone.
     */
    private handleEffect(
        request: IncomingMessage,
        response: ServerResponse
    ): Effect.Effect<void> {
        const requestId = resolveRequestId(request.headers)
        const program = Effect.gen({ self: this }, function* () {
            yield* Effect.sync(() => {
                this.inFlightRequests += 1
                response.setHeader(REQUEST_ID_HEADER, requestId)
                response.setHeader(
                    'x-deployer-runtime-version',
                    String(UNIX_TRANSPORT_PROTOCOL_VERSION)
                )
            })
            const path = pathnameOf(request)

            if (path === HEALTH_PATH) {
                yield* Effect.sync(() => {
                    writeJson(
                        response,
                        200,
                        healthSnapshot({
                            state: this.currentState,
                            startedAt: new Date(
                                this.startedAtMillis ?? this.constructedAtMillis
                            ).toISOString(),
                            inFlight: this.inFlightRequests,
                        })
                    )
                })
                return
            }

            const specBody = this.specBody
            if (
                this.specPath !== undefined &&
                specBody !== undefined &&
                path === this.specPath
            ) {
                yield* Effect.sync(() => {
                    writeJsonText(response, 200, specBody)
                })
                return
            }

            const prefix = this.options.openapi.prefix
            if (!matchesPrefix(path, prefix)) {
                yield* Effect.sync(() => {
                    this.writeNotFound(response, requestId)
                })
                return
            }

            if (
                exceedsBodyLimit(request.headers, this.options.bodyLimitBytes)
            ) {
                // The declared body is not read; the connection cannot be
                // reused with unread bytes still on the wire.
                yield* Effect.sync(() => {
                    response.setHeader('connection', 'close')
                    writeJson(
                        response,
                        413,
                        unixErrorBody(
                            'RESOURCE_EXHAUSTED',
                            `The request body must be at most ${String(this.options.bodyLimitBytes)} bytes`,
                            requestId
                        )
                    )
                })
                return
            }

            const token = readBearerToken(request.headers)
            if (token === undefined) {
                yield* Effect.sync(() => {
                    writeJson(
                        response,
                        401,
                        unixErrorBody(
                            'UNAUTHENTICATED',
                            'Missing or malformed bearer token',
                            requestId
                        )
                    )
                })
                return
            }

            const signal = requestSignal(request, response)
            const authExit = yield* Effect.exit(
                this.ports.auth.verify({
                    token,
                    headers: request.headers,
                    signal,
                })
            )
            if (Exit.isFailure(authExit)) {
                yield* this.sendError(
                    requestId,
                    response,
                    Cause.squash(authExit.cause)
                )
                return
            }
            const workload = authExit.value

            const contextExit = yield* Effect.exit(
                this.ports.contextBuilder.build({
                    method: request.method ?? 'GET',
                    path,
                    headers: request.headers,
                    requestId,
                    workload,
                    signal,
                })
            )
            if (Exit.isFailure(contextExit)) {
                yield* this.sendError(
                    requestId,
                    response,
                    Cause.squash(contextExit.cause)
                )
                return
            }
            const context = contextExit.value

            const handlerExit = yield* Effect.exit(
                fromAbortable(
                    async (signal) => {
                        signal.throwIfAborted()
                        const handled = await this.handler.handle(
                            request,
                            response,
                            {
                                prefix,
                                context: {
                                    ...context,
                                    workload,
                                    request: { headers: request.headers },
                                    requestId,
                                },
                            }
                        )
                        signal.throwIfAborted()
                        return handled
                    },
                    (error) => error
                )
            )
            if (Exit.isFailure(handlerExit)) {
                yield* this.sendError(
                    requestId,
                    response,
                    Cause.squash(handlerExit.cause)
                )
                return
            }
            if (!handlerExit.value.matched) {
                yield* Effect.sync(() => {
                    this.writeNotFound(response, requestId)
                })
            }
        })
        return program.pipe(
            Effect.catchCause((cause) =>
                this.sendError(requestId, response, Cause.squash(cause))
            ),
            Effect.ensuring(this.endRequest())
        )
    }

    /**
     * Write whatever a handler or the pipeline threw, without leaking it.
     *
     * An escaping `ORPCError` is deliberate and caller-safe, so its code and
     * message survive (a `PAYLOAD_TOO_LARGE` from the body-limit plugin, for
     * example, keeps its 413). Everything else goes through the mapper, which
     * keeps a `UnixAuthError` and turns the rest into a generic 500. A mapped
     * 5xx is logged here, in the pipeline, before the response is written.
     */
    private sendError(
        requestId: string,
        response: ServerResponse,
        error: unknown
    ): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            if (response.headersSent) {
                yield* Effect.sync(() => {
                    response.destroy()
                })
                return
            }
            if (error instanceof ORPCError) {
                const rawCode = String(error.code)
                const code =
                    rawCode === 'PAYLOAD_TOO_LARGE'
                        ? 'RESOURCE_EXHAUSTED'
                        : rawCode === 'UNAUTHORIZED'
                          ? 'UNAUTHENTICATED'
                          : rawCode
                // The status is looked up from the oRPC code, not from the
                // renamed wire code: `RESOURCE_EXHAUSTED` is this package's
                // vocabulary, not a key in `COMMON_ERROR_STATUS_MAP`.
                yield* Effect.sync(() => {
                    writeJson(response, orpcStatus(rawCode), {
                        code,
                        message: error.message,
                        requestId,
                    })
                })
                return
            }
            const mapped = toErrorResponse(error, requestId)
            if (mapped.status >= 500) {
                yield* Effect.logError(
                    `UnixTransport: request ${requestId} failed: ${describeFailure(error)}`
                )
            }
            yield* Effect.sync(() => {
                writeJson(response, mapped.status, mapped.body)
            })
        })
    }

    private writeNotFound(response: ServerResponse, requestId: string): void {
        writeJson(
            response,
            404,
            unixErrorBody(
                'NOT_FOUND',
                'The requested route does not exist',
                requestId
            )
        )
    }

    private discardServer(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            if (!this.server.listening) return
            const closed = new Promise<void>((resolve) => {
                this.server.close(() => {
                    resolve()
                })
            })
            this.server.closeAllConnections()
            yield* fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    await closed
                    signal.throwIfAborted()
                },
                (error) => error
            ).pipe(Effect.catch(() => Effect.void))
        })
    }

    /**
     * Remove the files this process created, and only those.
     *
     * `bound` is the licence to unlink: a failed stale probe means the socket
     * belongs to someone else, and removing it here would delete it.
     */
    private discardSocketFiles(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            if (!this.bound) return
            this.bound = false
            yield* this.ports.files
                .removeReady(this.socketPath)
                .pipe(Effect.catch(() => Effect.void))
            yield* this.ports.files
                .removeSocket(this.socketPath)
                .pipe(Effect.catch(() => Effect.void))
        })
    }

    private endRequest(): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.inFlightRequests > 0) this.inFlightRequests -= 1
            if (this.inFlightRequests !== 0) return
            const idle = this.idleDeferred
            if (idle === null) return
            this.idleDeferred = null
            Deferred.doneUnsafe(idle, Effect.succeed(undefined))
        })
    }
}

/**
 * The transport tag.
 *
 * `live` is the implementation class above (a named class, declared first:
 * the static initializer runs at definition time). `layer` constructs without
 * binding; the scope finalizer closes idempotently.
 */
export class UnixTransport extends Context.Service<
    UnixTransport,
    UnixTransportShape
>()('unix/Transport') {
    static readonly live = UnixTransportImpl

    /**
     * Provide the transport as a scoped layer.
     *
     * The four collaborators are required services, resolved from the
     * environment this layer is provided with. Construction does not bind:
     * bind explicitly (`bind()` or `onApplicationBootstrap()`) after
     * resolving the tag. The scope finalizer closes the transport
     * idempotently when the scope ends.
     */
    static readonly layer = (
        options: UnixTransportOptions,
        run: RunBridge
    ): Layer.Layer<
        UnixTransport,
        never,
        UnixAuthProvider | UnixContextBuilder | SocketProbe | SocketFiles
    > =>
        Layer.effect(
            UnixTransport,
            Effect.gen(function* () {
                const auth = yield* UnixAuthProvider
                const contextBuilder = yield* UnixContextBuilder
                const probe = yield* SocketProbe
                const files = yield* SocketFiles
                const impl = new UnixTransport.live({
                    options,
                    ports: { run, auth, contextBuilder, probe, files },
                })
                yield* Effect.addFinalizer(() => impl.close())
                return impl
            })
        )
}

/**
 * A path is under a prefix on a segment boundary: `/api2` is not `/api`.
 *
 * The handler repeats this check internally; matching it here means a request
 * the transport routes has a chance to match instead of being answered 404 by
 * two different rules.
 */
function matchesPrefix(pathname: string, prefix: `/${string}`): boolean {
    if (prefix === '/') return pathname.startsWith('/')
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** Where a provided document is served when `specPath` is not set. */
function defaultSpecPath(prefix: `/${string}`): `/${string}` {
    return prefix === '/' ? '/openapi.json' : `${prefix}/openapi.json`
}

/** The pathname of a request URL, with a safe answer for a malformed one. */
function pathnameOf(request: IncomingMessage): string {
    const raw = request.url ?? '/'
    try {
        return new URL(raw, 'http://unix').pathname
    } catch {
        return '/'
    }
}

/**
 * Listens on a Unix path and settles on `listening`, not on the callback.
 *
 * `server.listen(path, callback)` does not pass the error to the callback, so
 * an `error` listener is the only way to fail the boot instead of hanging.
 */
function listen(server: Server, path: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        function onListening(): void {
            server.off('error', onError)
            resolve()
        }
        function onError(error: Error): void {
            server.off('listening', onListening)
            reject(error)
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(path)
    })
}

/** The HTTP status a common oRPC code maps to; anything else is a 500. */
function orpcStatus(code: string): number {
    const statuses: Readonly<Record<string, number>> = COMMON_ERROR_STATUS_MAP
    return statuses[code] ?? 500
}

/**
 * The failure line for a log: a name and a code, never a message.
 *
 * A dependency's message can embed the credential it was given, and the log is
 * copied into bug reports; the request id is the correlation key instead.
 */
function describeFailure(error: unknown): string {
    if (error instanceof UnixAuthError || error instanceof ORPCError) {
        return `${error.name}(${String(error.code)})`
    }
    return error instanceof Error ? error.name : typeof error
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/** Wrap any bind failure as the transport error it is reported as. */
function toUnixTransportError(error: unknown): UnixTransportError {
    return error instanceof UnixTransportError
        ? error
        : new UnixTransportError({ reason: messageOf(error) })
}
