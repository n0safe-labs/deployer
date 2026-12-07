import { createORPCClient, type ClientContext } from '@orpc/client'
import { RPCLink as FetchRPCLink } from '@orpc/client/fetch'
import { RPCLink as WebSocketRPCLink } from '@orpc/client/websocket'

import type { SetupRuntimeConfig } from '@/runtime-config'

import { toAsyncIterable } from './event-source'

import type {
    SetupSessionChannel,
    SetupSessionClient,
    SetupStreamEvent,
    SetupStreamOptions,
} from './session-channel'

const REQUEST_DEADLINE_MS = 20_000

/**
 * Bounded, because an ingress swap leaves sockets open. A call in flight while
 * the entry port changes owner is neither answered nor closed; without a
 * deadline TanStack-free UI would simply stay on "checking" forever.
 */
function fetchWithDeadline(
    input: string | URL | Request,
    init?: RequestInit
): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, REQUEST_DEADLINE_MS)
    const outer =
        init?.signal ?? (input instanceof Request ? input.signal : null)
    outer?.addEventListener(
        'abort',
        () => {
            controller.abort()
        },
        { once: true }
    )
    return fetch(input, {
        ...init,
        credentials: 'include',
        signal: controller.signal,
    }).finally(() => {
        clearTimeout(timer)
    })
}

function createHttpLink(baseUrl: string) {
    return new FetchRPCLink<ClientContext>({
        origin: baseUrl,
        fetch: (input, init) => fetchWithDeadline(input, init),
    })
}

function createWebSocketLink(url: string) {
    return new WebSocketRPCLink<ClientContext>({
        connect: () => new WebSocket(url),
        // The CLI bridge is loopback and the link owns transport reconnect. A
        // browser refresh still re-reads the snapshot, which is the authority.
        reconnect: {
            enabled: true,
            maxAttempt: 5,
            delay: ({ attempt }) => (attempt <= 1 ? 0 : 1_500),
        },
    })
}

function createLocalTransportConfig(config: SetupRuntimeConfig): {
    link: FetchRPCLink<ClientContext> | WebSocketRPCLink<ClientContext>
    label: string
} {
    switch (config.transport.kind) {
        case 'orpc-http':
            return {
                link: createHttpLink(config.transport.baseUrl),
                label: `local oRPC HTTP ${config.transport.baseUrl}`,
            }
        case 'orpc-ws':
            return {
                link: createWebSocketLink(config.transport.url),
                label: `local oRPC WebSocket ${config.transport.url}`,
            }
    }
}

function channelFromClient(
    client: SetupSessionClient,
    link: FetchRPCLink<ClientContext> | WebSocketRPCLink<ClientContext>,
    label: string,
    mesh: SetupSessionChannel['mesh']
): SetupSessionChannel {
    // oRPC's recursive client deliberately unwraps `apply` (and `call`/`bind`)
    // to `Function.prototype.*` so libraries can bind it. A procedure named
    // `session.apply` therefore has to be addressed as a scoped client whose
    // whole path is fixed, not through `client.session.apply`.
    const applyProcedure = createORPCClient(link, {
        path: ['session', 'apply'],
    }) as unknown as SetupSessionChannel['apply']

    return {
        mode: 'local',
        transportLabel: label,

        snapshot: () => client.session.snapshot({}),
        draft: () => client.session.draft({}),

        async *events(
            options: SetupStreamOptions
        ): AsyncIterable<SetupStreamEvent> {
            const iterator = await client.session.events(
                {
                    ...(options.afterSequence === undefined
                        ? {}
                        : { afterSequence: options.afterSequence }),
                },
                { signal: options.signal }
            )
            for await (const event of toAsyncIterable<SetupStreamEvent>(
                iterator
            )) {
                yield event
            }
        },

        update: (input) => client.session.update(input),
        validate: (input) => client.session.validate(input),
        apply: applyProcedure,
        cancel: (input) => client.session.cancel(input),
        retry: (input) => client.session.retry(input),

        preflight: () => client.session.preflight({}),
        probeDatabase: (input) => client.session.probeDatabase(input),
        destination: () => client.session.destination({}),
        health: () => client.session.health({}),
        mesh,
        unpair: () => Promise.resolve(),
        close: () => Promise.resolve(),
    }
}

/**
 * Local adapter: the browser talks to the CLI bridge (or the optional local
 * relay) using the same inner `setupSessionContract`. The link carries no run
 * state and no event buffer; the bridge is a typed pass-through to the
 * orchestrator's engine.
 */
export function createLocalChannel(
    config: SetupRuntimeConfig
): SetupSessionChannel {
    const { link, label } = createLocalTransportConfig(config)
    const client: SetupSessionClient = createORPCClient(link)
    return channelFromClient(client, link, label, {
        status: () => client.session.mesh.status({}),
        join: (input) => client.session.mesh.join(input),
        token: (input) => client.session.mesh.token(input),
    })
}
