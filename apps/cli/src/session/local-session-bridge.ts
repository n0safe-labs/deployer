import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { Readable } from 'node:stream'

import { Context, Effect } from 'effect'

import { CliError } from '../runtime/output-errors/errors'

/**
 * The local browser bridge.
 *
 * The setup artifact is a static SPA; locally it talks to the same
 * `setupSessionContract` over oRPC HTTP. This server is a typed-contract-aware
 * byte pipe to the orchestrator's internal setup engine (`3100`). It holds no
 * run state, no event buffer and no validation: it adds the engine auth header
 * (when configured), CORS for the local setup origin, and streams SSE bodies
 * through without buffering.
 *
 * It is loopback-only. It never proxies `/orchestrator/*` or any non-setup
 * path.
 */
export type LocalSessionBridgeOptions = {
    readonly bind: string
    readonly orchestratorUrl: string
    readonly engineToken?: string
    readonly allowedOrigins?: readonly string[]
}

export type LocalSessionBridgeShape = {
    readonly start: () => Effect.Effect<{ readonly url: string }, CliError>
    readonly stop: () => Effect.Effect<void>
    readonly url: string
}

type BridgeHandle = {
    readonly close: (callback: () => void) => void
}

class LocalSessionBridgeImpl implements LocalSessionBridgeShape {
    readonly url: string
    private server: BridgeHandle | null = null

    constructor(private readonly options: LocalSessionBridgeOptions) {
        this.url = `http://${options.bind}`
    }

    start(): Effect.Effect<{ readonly url: string }, CliError> {
        return Effect.tryPromise({
            try: () =>
                new Promise<{ url: string }>((resolvePromise, reject) => {
                    const [host, rawPort] = splitBind(this.options.bind)
                    const port = Number(rawPort)
                    if (!Number.isInteger(port) || port <= 0) {
                        reject(
                            new Error(
                                `invalid DEPLOYER_SESSION_BIND: ${this.options.bind}`
                            )
                        )
                        return
                    }
                    const server = createServer((request, response) => {
                        void this.handle(request, response)
                    })
                    server.on('error', reject)
                    server.listen(port, host, () => {
                        this.server = server
                        resolvePromise({ url: this.url })
                    })
                }),
            catch: (cause) =>
                new CliError({
                    code: 'SESSION_BRIDGE_UNAVAILABLE',
                    exitCode: 5,
                    reason:
                        cause instanceof Error
                            ? `The local setup bridge could not bind ${this.options.bind}: ${cause.message}`
                            : `The local setup bridge could not bind ${this.options.bind}.`,
                    cause,
                }),
        })
    }

    stop(): Effect.Effect<void> {
        return Effect.sync(() => {
            this.server?.close(() => undefined)
            this.server = null
        })
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        const origin = request.headers.origin
        if (origin !== undefined && this.originAllowed(origin)) {
            response.setHeader('access-control-allow-origin', origin)
            response.setHeader('vary', 'origin')
            response.setHeader('access-control-allow-credentials', 'true')
        }
        if (request.method === 'OPTIONS') {
            response.setHeader(
                'access-control-allow-headers',
                'content-type, authorization, x-setup-claim, last-event-id'
            )
            response.setHeader(
                'access-control-allow-methods',
                'GET,POST,PUT,PATCH,DELETE,OPTIONS'
            )
            response.statusCode = 204
            response.end()
            return
        }

        const url = new URL(request.url ?? '/', this.url)
        if (
            !url.pathname.startsWith('/setup/session/') &&
            url.pathname !== '/health'
        ) {
            response.statusCode = 404
            response.end('not found')
            return
        }

        const upstream = new URL(
            url.pathname + url.search,
            this.options.orchestratorUrl
        )
        const headers = new Headers()
        for (const [name, value] of Object.entries(request.headers)) {
            if (value === undefined) continue
            if (
                name === 'host' ||
                name === 'connection' ||
                name === 'content-length'
            ) {
                continue
            }
            headers.set(name, Array.isArray(value) ? value.join(', ') : value)
        }
        if (this.options.engineToken !== undefined) {
            headers.set('x-deployer-control', this.options.engineToken)
        }

        try {
            const hasBody =
                request.method !== 'GET' && request.method !== 'HEAD'
            const upstreamResponse = await fetch(upstream, {
                method: request.method,
                headers,
                ...(hasBody
                    ? {
                          body: Readable.toWeb(
                              request
                          ) as unknown as ReadableStream,
                          duplex: 'half',
                      }
                    : {}),
                redirect: 'manual',
                signal: AbortSignal.timeout(120_000),
            })

            response.statusCode = upstreamResponse.status
            upstreamResponse.headers.forEach((value, name) => {
                if (name === 'content-encoding' || name === 'content-length')
                    return
                if (name === 'set-cookie') return
                response.setHeader(name, value)
            })
            for (const cookie of upstreamResponse.headers.getSetCookie()) {
                response.appendHeader('set-cookie', cookie)
            }

            if (upstreamResponse.body === null) {
                response.end()
                return
            }
            Readable.fromWeb(upstreamResponse.body as never).pipe(response)
        } catch (cause) {
            if (response.headersSent) {
                response.destroy()
                return
            }
            response.statusCode = 503
            response.setHeader('content-type', 'application/json')
            response.end(
                JSON.stringify({
                    message:
                        cause instanceof Error
                            ? `The orchestrator setup engine did not answer: ${cause.message}`
                            : 'The orchestrator setup engine did not answer.',
                })
            )
        }
    }

    private originAllowed(origin: string): boolean {
        const allowed = this.options.allowedOrigins ?? [
            'http://setup.deployer.localhost',
            'http://localhost:3016',
            'http://127.0.0.1:3016',
        ]
        return allowed.includes(origin)
    }
}

function splitBind(bind: string): [string, string] {
    const index = bind.lastIndexOf(':')
    if (index === -1) return ['127.0.0.1', bind]
    return [bind.slice(0, index), bind.slice(index + 1)]
}

export class LocalSessionBridge extends Context.Service<
    LocalSessionBridge,
    LocalSessionBridgeShape
>()('cli/LocalSessionBridge') {
    static readonly live = LocalSessionBridgeImpl
}
