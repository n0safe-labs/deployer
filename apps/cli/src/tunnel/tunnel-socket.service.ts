import { ClientRequest, IncomingMessage } from 'node:http'

import { RPCHandler } from '@orpc/server/websocket'
import {
    Cause,
    Context,
    Data,
    Deferred,
    Duration,
    Effect,
    Exit,
    Fiber,
    Option,
    Redacted,
} from 'effect'
import { WebSocket } from 'ws'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { SetupSessionClient } from '../local/clients/setup-session-client'

import {
    buildTunnelRouter,
    type TunnelCallContext,
    type TunnelSessionState,
} from './tunnel-router'

import type { SetupSessionClientShape } from '../local/clients/setup-session-client'
import type { Router } from '@orpc/server'

/** A tunnel failure is local to the socket; the setup run is unaffected. */
export class TunnelError extends Data.TaggedError('TunnelError')<{
    readonly code: string
    readonly reason: string
    readonly terminal: boolean
    readonly httpStatus?: number
    readonly closeCode?: number
}> {
    override get message(): string {
        return this.reason
    }
}

export type TunnelClose = {
    readonly code: number
    readonly reason: string
    readonly terminal: boolean
}

export type TunnelSocketInput = {
    readonly session: TunnelSessionState
    /** Injected by a caller that already yielded the service; otherwise DI supplies it. */
    readonly setup?: SetupSessionClientShape
    readonly host?: EffectHostShape
}

export type TunnelConnection = {
    readonly sessionId: string
    /** Completes on the first authenticated socket that serves the router. */
    readonly ready: Deferred.Deferred<undefined, TunnelError>
    /** Resolves once the supervisor stops, for any reason. */
    readonly closed: Deferred.Deferred<TunnelClose>
    readonly close: Effect.Effect<void>
}

export type TunnelSocketOptions = {
    readonly connectTimeoutMs?: number
    readonly backoffMaxMs?: number
    readonly baseBackoffMs?: number
    /** Injectable randomness keeps the backoff test deterministic. */
    readonly jitter?: () => number
}

export type TunnelSocketShape = {
    readonly connect: (
        input: TunnelSocketInput
    ) => Effect.Effect<TunnelConnection, TunnelError>
    /** Alias used by the command layer's `open` vocabulary. */
    readonly open: (
        input: TunnelSocketInput
    ) => Effect.Effect<TunnelConnection, TunnelError>
}

type RunInput = {
    readonly session: TunnelSessionState
    readonly router: Router<TunnelCallContext>
    readonly ready: Deferred.Deferred<undefined, TunnelError>
    readonly closed: Deferred.Deferred<TunnelClose>
}

type AttemptResult = {
    readonly close: TunnelClose
    readonly openedAt: number
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000
const DEFAULT_BASE_BACKOFF_MS = 500
const DEFAULT_BACKOFF_MAX_MS = 30_000
const RETRY_WINDOW_MS = 60_000
const STABLE_CONNECTION_MS = 30_000

class TunnelSocketServiceImpl implements TunnelSocketShape {
    private readonly connectTimeoutMs: number
    private readonly backoffMaxMs: number
    private readonly baseBackoffMs: number
    private readonly jitter: () => number

    constructor(options: TunnelSocketOptions = {}) {
        this.connectTimeoutMs =
            options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
        this.backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS
        this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
        this.jitter = options.jitter ?? Math.random
    }

    connect(
        input: TunnelSocketInput
    ): Effect.Effect<TunnelConnection, TunnelError> {
        return Effect.gen({ self: this }, function* () {
            const setup =
                input.setup ??
                Option.getOrUndefined(
                    yield* Effect.serviceOption(SetupSessionClient)
                )
            if (setup === undefined) {
                return yield* Effect.fail(
                    new TunnelError({
                        code: 'SETUP_ENGINE_UNAVAILABLE',
                        reason: 'The setup session client is not available.',
                        terminal: true,
                    })
                )
            }
            const host =
                input.host ??
                Option.getOrUndefined(yield* Effect.serviceOption(EffectHost))
            if (host === undefined) {
                return yield* Effect.fail(
                    new TunnelError({
                        code: 'EFFECT_HOST_UNAVAILABLE',
                        reason: 'The Effect host is not available.',
                        terminal: true,
                    })
                )
            }

            const router = buildTunnelRouter({
                session: input.session,
                setup,
                host,
            })
            const ready = yield* Deferred.make<undefined, TunnelError>()
            const closed = yield* Deferred.make<TunnelClose>()
            const run: RunInput = {
                session: input.session,
                router,
                ready,
                closed,
            }
            const fiber = yield* Effect.forkChild(this.run(run))
            const close = Effect.gen(function* () {
                yield* Deferred.succeed(closed, {
                    code: 1000,
                    reason: 'client_closed',
                    terminal: true,
                }).pipe(Effect.ignore)
                yield* Fiber.interrupt(fiber)
            }).pipe(Effect.asVoid)
            return {
                sessionId: input.session.sessionId,
                ready,
                closed,
                close,
            }
        })
    }

    open(
        input: TunnelSocketInput
    ): Effect.Effect<TunnelConnection, TunnelError> {
        return this.connect(input)
    }

    private run(input: RunInput): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            let attempt = 0
            while (!(yield* Deferred.isDone(input.closed))) {
                if (Date.now() >= input.session.expiresAt - RETRY_WINDOW_MS) {
                    yield* this.stop(
                        input,
                        new TunnelError({
                            code: 'SETUP_SESSION_EXPIRED',
                            reason: 'The setup session expired.',
                            terminal: true,
                            closeCode: 4001,
                        }),
                        {
                            code: 4001,
                            reason: 'session_expired',
                            terminal: true,
                        }
                    )
                    return
                }

                const outcome = yield* Effect.exit(this.attempt(input))
                if (Exit.isFailure(outcome)) {
                    if (Cause.hasInterruptsOnly(outcome.cause)) return
                    const failure = Cause.findErrorOption(outcome.cause)
                    const error =
                        failure._tag === 'Some'
                            ? failure.value
                            : new TunnelError({
                                  code: 'SETUP_RELAY_UNAVAILABLE',
                                  reason: 'The relay connection failed without an error value.',
                                  terminal: false,
                              })
                    if (error.terminal) {
                        yield* this.stop(input, error, {
                            code: error.closeCode ?? 4002,
                            reason: error.code,
                            terminal: true,
                        })
                        return
                    }
                    attempt += 1
                } else {
                    const result = outcome.value
                    if (result.close.terminal) {
                        yield* this.stop(input, null, result.close)
                        return
                    }
                    attempt =
                        Date.now() - result.openedAt >= STABLE_CONNECTION_MS
                            ? 0
                            : attempt + 1
                }

                if (yield* Deferred.isDone(input.closed)) return
                yield* Effect.sleep(
                    Duration.millis(
                        backoffDelayMs(attempt, {
                            baseMs: this.baseBackoffMs,
                            maxMs: this.backoffMaxMs,
                            random: this.jitter,
                        })
                    )
                )
            }
        })
    }

    private attempt(
        input: RunInput
    ): Effect.Effect<AttemptResult, TunnelError> {
        let socket: WebSocket | null = null
        let handler: RPCHandler<TunnelCallContext> | null = null
        const closeResources = Effect.gen(function* () {
            yield* Effect.sync(() => {
                if (socket !== null && socket.readyState === WebSocket.OPEN) {
                    socket.close(1000, 'client_closed')
                }
            })
            if (handler !== null) {
                yield* Effect.tryPromise({
                    try: () =>
                        handler?.close(socket as never) ?? Promise.resolve(),
                    catch: () => undefined,
                }).pipe(Effect.ignore)
            }
        })
        return Effect.gen({ self: this }, function* () {
            const currentSocket = yield* this.dial(input.session)
            socket = currentSocket
            const currentHandler = new RPCHandler<TunnelCallContext>(
                input.router
            )
            handler = currentHandler
            yield* Effect.try({
                try: () => {
                    currentHandler.upgrade(currentSocket, {
                        context: () => ({
                            sessionId: input.session.sessionId,
                        }),
                    })
                },
                catch: (cause) =>
                    new TunnelError({
                        code: 'TUNNEL_SERVE_FAILED',
                        reason:
                            cause instanceof Error
                                ? `The tunnel RPC server failed: ${cause.message}`
                                : 'The tunnel RPC server failed.',
                        terminal: false,
                    }),
            })
            const openedAt = Date.now()
            yield* Deferred.succeed(input.ready, undefined).pipe(Effect.ignore)
            const close = yield* this.waitForClose(currentSocket)
            return {
                close,
                openedAt,
            }
        }).pipe(Effect.ensuring(closeResources))
    }

    private dial(
        session: TunnelSessionState
    ): Effect.Effect<WebSocket, TunnelError> {
        return Effect.gen({ self: this }, function* () {
            const credential = Redacted.value(session.tunnelCredential)
            const socket = yield* Effect.try({
                try: () =>
                    new WebSocket(session.tunnelUrl, {
                        headers: {
                            authorization: `Bearer ${credential}`,
                        },
                        handshakeTimeout: this.connectTimeoutMs,
                        perMessageDeflate: false,
                    }),
                catch: (cause) =>
                    new TunnelError({
                        code: 'SETUP_RELAY_UNAVAILABLE',
                        reason:
                            cause instanceof Error
                                ? `The relay socket could not be created: ${cause.message}`
                                : 'The relay socket could not be created.',
                        terminal: false,
                    }),
            })
            socket.binaryType = 'arraybuffer'
            yield* this.waitForOpen(socket)
            return socket
        })
    }

    private waitForOpen(socket: WebSocket): Effect.Effect<void, TunnelError> {
        return Effect.callback<undefined, TunnelError>((resume) => {
            const cleanup = (): void => {
                socket.off('open', onOpen)
                socket.off('error', onError)
                socket.off('unexpected-response', onUnexpected)
                socket.off('close', onClose)
            }
            const onOpen = (): void => {
                cleanup()
                resume(Effect.succeed(undefined))
            }
            const onError = (cause: Error): void => {
                cleanup()
                socket.terminate()
                resume(
                    Effect.fail(
                        new TunnelError({
                            code: 'SETUP_RELAY_UNAVAILABLE',
                            reason:
                                cause.message.length > 0
                                    ? cause.message
                                    : 'The relay socket failed before opening.',
                            terminal: false,
                        })
                    )
                )
            }
            const onUnexpected = (
                _request: ClientRequest,
                response: IncomingMessage
            ): void => {
                cleanup()
                const status = response.statusCode ?? 0
                socket.terminate()
                resume(
                    Effect.fail(
                        new TunnelError({
                            code:
                                status === 401
                                    ? 'SETUP_SESSION_UNAUTHORIZED'
                                    : 'SETUP_RELAY_UNAVAILABLE',
                            reason:
                                status === 401
                                    ? 'The relay refused the tunnel credential.'
                                    : `The relay refused the tunnel upgrade (${String(status)}).`,
                            terminal: status === 401,
                            httpStatus: status,
                        })
                    )
                )
            }
            const onClose = (code: number, reason: Buffer): void => {
                cleanup()
                resume(
                    Effect.fail(
                        new TunnelError({
                            code: 'SETUP_RELAY_UNAVAILABLE',
                            reason:
                                reason.toString().length > 0
                                    ? reason.toString()
                                    : 'The relay closed the socket before it opened.',
                            terminal: isTerminalClose(code),
                            closeCode: code,
                        })
                    )
                )
            }

            socket.once('open', onOpen)
            socket.once('error', onError)
            socket.once('unexpected-response', onUnexpected)
            socket.once('close', onClose)
            return Effect.sync(cleanup)
        })
    }

    private waitForClose(socket: WebSocket): Effect.Effect<TunnelClose> {
        return Effect.callback<TunnelClose>((resume) => {
            const onClose = (code: number, reason: Buffer): void => {
                resume(
                    Effect.succeed({
                        code,
                        reason: reason.toString(),
                        terminal: isTerminalClose(code),
                    })
                )
            }
            if (socket.readyState === WebSocket.CLOSED) {
                resume(
                    Effect.succeed({
                        code: 1006,
                        reason: 'socket already closed',
                        terminal: false,
                    })
                )
                return Effect.void
            }
            socket.once('close', onClose)
            return Effect.sync(() => {
                socket.off('close', onClose)
            })
        })
    }

    private stop(
        input: RunInput,
        error: TunnelError | null,
        close: TunnelClose
    ): Effect.Effect<void> {
        return Effect.gen(function* () {
            if (error !== null) {
                yield* Deferred.fail(input.ready, error).pipe(Effect.ignore)
            }
            yield* Deferred.succeed(input.closed, close).pipe(Effect.ignore)
        })
    }
}

/** Relay close codes that must stop the supervisor instead of reconnecting. */
export function isTerminalClose(code: number): boolean {
    return (
        code === 1000 ||
        code === 4001 ||
        code === 4002 ||
        code === 4003 ||
        code === 4004 ||
        code === 4006
    )
}

/**
 * Report 08's schedule: first retry immediate, then 500 ms, 1 s, 2 s, … capped
 * at 30 s, with a ±20% jitter. A stable connection resets the counter in `run`.
 */
export function backoffDelayMs(
    attempt: number,
    options: {
        readonly baseMs?: number
        readonly maxMs?: number
        readonly random?: () => number
    } = {}
): number {
    const normalized = Math.max(0, Math.trunc(attempt))
    if (normalized <= 1) return 0
    const baseMs = options.baseMs ?? DEFAULT_BASE_BACKOFF_MS
    const maxMs = options.maxMs ?? DEFAULT_BACKOFF_MAX_MS
    const random = options.random ?? Math.random
    const exponential = baseMs * 2 ** (normalized - 2)
    const bounded = Math.min(maxMs, exponential)
    const sample = Math.min(1, Math.max(0, random()))
    return Math.round(bounded * (0.8 + sample * 0.4))
}

export class TunnelSocketService extends Context.Service<
    TunnelSocketService,
    TunnelSocketShape
>()('cli/TunnelSocketService') {
    static readonly live = TunnelSocketServiceImpl
}
