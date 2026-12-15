import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Clock, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { UnixAuthError } from '../auth/auth.errors'
import { LiveUnixContextBuilder } from '../context/live-unix-context-builder'
import { LiveSocketFiles } from '../lifecycle/live-socket-files'
import { LiveSocketProbe } from '../lifecycle/live-socket-probe'
import {
    UNIX_TRANSPORT_PROTOCOL_VERSION,
    UNIX_VERSION_HEADER,
} from '../unix-protocol'
import { UnixTransport } from '../unix-transport.service'

import { unixFetch } from './unix-fetch'

import type { UnixFetchInit, UnixFetchResponse } from './unix-fetch'
import type { UnixAuditSinkShape } from '../audit/unix-audit'
import type {
    UnixAuthInput,
    WorkloadPrincipal,
} from '../auth/unix-auth.provider'
import type { SocketFilesShape } from '../lifecycle/socket-files'
import type { SocketProbeShape } from '../lifecycle/socket-probe'
import type { UnixPolicyShape } from '../policy/unix-policy'
import type { UnixRateLimiterShape } from '../rate-limit/unix-rate-limiter'
import type {
    UnixContext,
    UnixRequest,
    UnixTransportOptions,
} from '../unix-transport.options'
import type { RunBridge, UnixTransportImpl } from '../unix-transport.service'
import type { AnyRouter } from '@orpc/server'

/**
 * A framework-free harness: specs construct the transport impl directly (no
 * Nest `TestingModule`), and the plain auth stub a spec passes is adapted
 * here to the Effect auth shape. The `run` bridge is `Effect.runPromise`,
 * optionally providing a caller-supplied `Clock` through it. The socket
 * probe and socket files default to their live implementations; a spec may
 * pass fakes of either shape to observe the bind lifecycle.
 */

/**
 * The plain stub a spec passes as `auth`.
 *
 * The harness adapts it to the transport's Effect auth shape, so a spec
 * keeps writing promise-returning verifiers and never touches Effect.
 */
export type TestUnixAuthProvider = {
    verify(input: UnixAuthInput): Promise<WorkloadPrincipal>
}

/**
 * What a spec may override; everything else is a local default.
 *
 * `auth` is required here for the same reason it is required by the
 * transport: a harness that could be configured to accept every token would
 * let a spec forget to test the rejection path and still pass.
 */
export type TestUnixTransportOptions = {
    /** The router under test. Each procedure needs `openapi({ method, path })`. */
    readonly router: AnyRouter
    /** The provider every request is verified with. */
    readonly auth: TestUnixAuthProvider
    /** Mount prefix, `/api` by default. */
    readonly prefix?: `/${string}`
    /** Overrides the transport-shaped default context. */
    readonly context?: (
        request: UnixRequest
    ) => UnixContext | Promise<UnixContext>
    /**
     * The stale-socket probe shape; defaults to the live probe. Pass a fake
     * to observe or fail the bind-time clear without a second process.
     */
    readonly probe?: SocketProbeShape
    /**
     * The socket-files shape; defaults to the live implementation. Pass a
     * recording fake to assert the bind lifecycle's file steps.
     */
    readonly files?: SocketFilesShape
    /** Optional audit sink port; omitted, reads skip auditing and mutations fail closed. */
    readonly auditSink?: UnixAuditSinkShape
    /** Optional per-workload rate limiter / quota port with optional release hook. */
    readonly rateLimiter?: UnixRateLimiterShape
    /** Optional app-door policy/authorizer port; omitted, existing behaviour is unchanged. */
    readonly policy?: UnixPolicyShape
    /**
     * The `Clock` provided to effects the harness runs: `bind`, `close` and
     * every request the harness runs through the bridge. Omit it for the
     * live clock (the Effect default).
     */
    readonly clock?: Clock.Clock
    /** A pre-generated OpenAPI document served at `specPath`. */
    readonly spec?: unknown
    readonly specPath?: `/${string}`
    /**
     * Bind at this exact path instead of a temp one.
     *
     * The stale/live socket tests need a path they prepared themselves; the
     * harness then only removes what it bound, never the directory.
     */
    readonly socketPath?: string
    /** Any transport option except `path`, `openapi` and `auth`. */
    readonly transport?: Partial<
        Pick<
            UnixTransportOptions,
            | 'mode'
            | 'owner'
            | 'directoryMode'
            | 'bodyLimitBytes'
            | 'drainTimeoutMs'
            | 'readyFile'
            | 'protocol'
            | 'plugins'
        >
    >
}

/**
 * A real transport on a temp socket, for a consumer's spec.
 *
 * It constructs the same `UnixTransport.live` impl a host provides, binds it
 * directly, and adapts the spec's plain auth stub and promise context onto
 * the Effect auth and context-builder shapes, so the wiring under test is
 * the wiring that ships without a Nest testing module in between. The probe
 * and files shapes are the live implementations unless a spec supplies
 * fakes, and an optional fixed `Clock` is provided to every effect the
 * harness runs.
 */
export class TestUnixTransport {
    /**
     * Binds a socket and resolves once it listens.
     *
     * Without `socketPath` it uses a fresh temp directory; with one it binds
     * exactly there and leaves the directory to the caller. A boot failure
     * removes only a directory the harness created and rethrows: a rejected
     * harness must not leave a stray socket behind, nor delete a live one.
     */
    static async start(
        options: TestUnixTransportOptions
    ): Promise<TestUnixTransport> {
        let directory: string | undefined
        let socketPath: string
        if (options.socketPath === undefined) {
            directory = mkdtempSync(join(tmpdir(), 'effect-unix-'))
            socketPath = join(directory, 'transport.sock')
        } else {
            socketPath = options.socketPath
        }

        const context = options.context
        const runWithClock = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
            Effect.runPromise(
                options.clock === undefined
                    ? effect
                    : Effect.provideService(effect, Clock.Clock, options.clock)
            )
        const service = new UnixTransport.live({
            options: {
                ...options.transport,
                path: socketPath,
                openapi: {
                    router: options.router,
                    prefix: options.prefix ?? '/api',
                    ...(options.specPath === undefined
                        ? {}
                        : { specPath: options.specPath }),
                    ...(options.spec === undefined
                        ? {}
                        : { spec: options.spec }),
                },
            },
            ports: {
                run: (effect) => runWithClock(effect),
                // Typed failures keep their status/code; any other throw
                // collapses to a generic 500 so a token cannot leak through
                // an error message.
                auth: {
                    verify: (input: UnixAuthInput) =>
                        fromAbortable(
                            async (signal) => {
                                signal.throwIfAborted()
                                const principal =
                                    await options.auth.verify(input)
                                signal.throwIfAborted()
                                return principal
                            },
                            (error) =>
                                error instanceof UnixAuthError
                                    ? error
                                    : new UnixAuthError({
                                          status: 500,
                                          code: 'INTERNAL_SERVER_ERROR',
                                          message: 'Internal server error',
                                      })
                        ),
                },
                contextBuilder:
                    context === undefined
                        ? new LiveUnixContextBuilder()
                        : {
                              build: (request: UnixRequest) =>
                                  Effect.promise(async () => context(request)),
                          },
                probe: options.probe ?? new LiveSocketProbe(),
                files: options.files ?? new LiveSocketFiles(),
                ...(options.auditSink === undefined
                    ? {}
                    : { auditSink: options.auditSink }),
                ...(options.rateLimiter === undefined
                    ? {}
                    : { rateLimiter: options.rateLimiter }),
                ...(options.policy === undefined
                    ? {}
                    : { policy: options.policy }),
            },
        })

        try {
            await runWithClock(service.bind())
        } catch (error) {
            // Only a directory this harness created is safe to remove: a live
            // socket the caller prepared sits under a path we must not touch.
            if (directory !== undefined) {
                rmSync(`${socketPath}.ready`, { force: true })
                rmSync(socketPath, { force: true })
                rmSync(directory, { recursive: true, force: true })
            }
            throw error
        }

        return new TestUnixTransport({
            directory,
            socketPath,
            service,
            runBridge: runWithClock,
            protocolVersion:
                options.transport?.protocol?.version ??
                UNIX_TRANSPORT_PROTOCOL_VERSION,
        })
    }

    /** The socket the transport bound. */
    readonly socketPath: string
    /** The directory holding the socket and its ready marker. */
    readonly directory: string
    /** `<socketPath>.ready`, written only when `readyFile` is enabled. */
    readonly readyFilePath: string
    /** The service the harness created, for `state()`/`inFlight()` assertions. */
    readonly service: UnixTransportImpl
    private readonly ownedDirectory: string | undefined
    private readonly runBridge: RunBridge
    private readonly protocolVersion: number

    private constructor(input: {
        readonly directory: string | undefined
        readonly socketPath: string
        readonly service: UnixTransportImpl
        readonly runBridge: RunBridge
        readonly protocolVersion: number
    }) {
        this.directory = dirname(input.socketPath)
        this.socketPath = input.socketPath
        this.readyFilePath = `${input.socketPath}.ready`
        this.ownedDirectory = input.directory
        this.service = input.service
        this.runBridge = input.runBridge
        this.protocolVersion = input.protocolVersion
    }

    /**
     * One request over the socket; see `unixFetch`. The protocol version
     * header is sent by default so specs written before version negotiation
     * keep exercising the procedure; a caller may override it in `headers`
     * and use `unixFetch` directly for a raw header-less request.
     */
    fetch(path: string, init?: UnixFetchInit): Promise<UnixFetchResponse> {
        return unixFetch(this.socketPath, path, {
            ...init,
            headers: {
                [UNIX_VERSION_HEADER]: String(this.protocolVersion),
                ...init?.headers,
            },
        })
    }

    /** Closes the transport (which drains it) and removes what we own. */
    async stop(): Promise<void> {
        await this.runBridge(this.service.close())
        rmSync(this.readyFilePath, { force: true })
        rmSync(this.socketPath, { force: true })
        if (this.ownedDirectory !== undefined) {
            rmSync(this.ownedDirectory, { recursive: true, force: true })
        }
    }
}
