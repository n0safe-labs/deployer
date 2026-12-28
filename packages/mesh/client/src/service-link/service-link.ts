import { existsSync } from 'node:fs'

import {
    MESH_ADMIN_SOCKET_NAME,
    MESH_LOCAL_SOCKET_NAME,
    MESH_WEBSOCKET_PATH,
} from '@deployer/node-agent-contracts'

import { contractId } from '../contract-id/contract-id'
import { grantFollowingLink } from '../grant-link/grant-link'
import { type PooledLink, pooledLink } from '../pooled-link/pooled-link'
import { relayLink } from '../relay-link/relay-link'
import { SWARM_CIDR } from '../swarm-cidr/swarm-cidr'
import { openWebSocketConnection } from '../websocket-link'

import type { ClientContext, ClientLink, ClientOptions } from '@orpc/client'

/**
 * Where the agent of a node keeps its socket: its data directory is a mount point of the deployment, and the socket is a
 * fixed name inside it. Not node configuration: nothing here says what the node is or which swarm it is in.
 */
export const DEFAULT_AGENT_SOCKET = `/var/lib/deployer/node-agent/run/${MESH_LOCAL_SOCKET_NAME}`

/** Where the admin door is mounted in the processes allowed to use it (its own volume, mode 0600). */
export const DEFAULT_AGENT_ADMIN_SOCKET = `/var/lib/deployer/node-agent/run/${MESH_ADMIN_SOCKET_NAME}`

/** The persistent, pooled link to this node's agent over its unix socket. Lazy: nothing connects until the first call. */
export function agentLink(socketPath: string): PooledLink<ClientContext> {
    return pooledLink<ClientContext>({
        target: socketPath,
        maxConnections: 2,
        multiplex: 64,
        idleMs: 60_000,
        open: () =>
            Promise.resolve(
                openWebSocketConnection({
                    url: `ws://agent${MESH_WEBSOCKET_PATH}`,
                    socketPath,
                    reconnectDelayMs: 250,
                })
            ),
    })
}

/**
 * The link to the agent of the node this process runs on, or `undefined` when the node has none.
 *
 * `NODE_AGENT_SOCKET` is where the deployment mounted the agent's socket, not a node setting. Without an agent a process
 * reaches its peers directly, which is how a node works alone before it is part of anything.
 */
export function nodeAgentLink(
    env: Readonly<Record<string, string | undefined>> = process.env
): PooledLink<ClientContext> | undefined {
    const socketPath = env.NODE_AGENT_SOCKET ?? DEFAULT_AGENT_SOCKET
    return existsSync(socketPath) ? agentLink(socketPath) : undefined
}

/**
 * The link to this node's agent ADMIN door, or `undefined` when this process cannot reach it.
 *
 * `NODE_AGENT_ADMIN_SOCKET` is a deployment mount, not a node setting: a process that does not mount the admin volume
 * has no admin door, and the operator actions that need one report it as absent instead of widening the service door.
 */
export function nodeAgentAdminLink(
    env: Readonly<Record<string, string | undefined>> = process.env
): PooledLink<ClientContext> | undefined {
    const socketPath = env.NODE_AGENT_ADMIN_SOCKET ?? DEFAULT_AGENT_ADMIN_SOCKET
    return existsSync(socketPath) ? agentLink(socketPath) : undefined
}

export type ServiceLinkOptions = {
    /** The link to this node's agent. */
    readonly agent: ClientLink<ClientContext>
    /** The service the calls are for. The caller never names a replica. */
    readonly service: string
    /** The contract the client is bound to: its id prefixes every path, so the service knows which of its contracts a call is for. */
    readonly contract: unknown
    /** The caller's credentials, read at every call. */
    readonly headers?: () => Readonly<Record<string, string>>
    /**
     * The prefix a granted replica address must be in before this link dials it. Defaults to the swarm overlay; a test
     * serving replicas on loopback narrows it.
     */
    readonly swarmCidr?: string
    /**
     * Transforms applied to every call, in order.
     *
     * A bare `ClientLink` has no interceptor chain of its own — it is only `{ call }` — so this is the seam
     * a streaming plugin needs to turn the decoded `AsyncIterable` into a `Stream` (or an `Observable`)
     * before the caller sees it. A plugin that does not recognise a procedure returns its input
     * unchanged, so passing a whole list here is safe.
     *
     * Typed STRUCTURALLY rather than by importing the interface: `orpc-utils` is the package that owns
     * contracts and transforms, and making it depend on the mesh client for a one-line type would point the
     * dependency the wrong way.
     */
    readonly plugins?: readonly ServiceLinkPlugin[]
}

/**
 * One transform over a link call: sees the path and input, may rewrite the input, then sees the output.
 *
 * Deliberately smaller than oRPC's `StandardLinkPlugin` (which needs a `StandardLink` to install into):
 * `serviceLink` composes a relay and a grant-following link by hand, so it offers the same idea at the
 * granularity it can actually honour.
 */
export type ServiceLinkPlugin = {
    readonly name: string
    readonly intercept: (
        call: ServiceLinkCall,
        next: (call: ServiceLinkCall) => Promise<unknown>
    ) => Promise<unknown>
}

export type ServiceLinkCall = {
    readonly path: readonly string[]
    readonly input: unknown
}

/**
 * The link a service client uses to reach another service through the mesh.
 *
 * Every call goes to the local agent as a relayed call for the service; the agent picks the replica, answers any redirect
 * itself and carries the answer back. When the agent would rather not carry the bytes it answers with a grant, which this
 * link follows by opening a pooled link straight to the replica. The caller's credentials ride along on each call, so the
 * service authenticates the caller exactly as if it had been called directly.
 */
export function serviceLink<C extends ClientContext>(
    options: ServiceLinkOptions
): ClientLink<C> {
    const id = contractId(options.contract)
    const relayed = relayLink({
        agent: options.agent,
        target: { service: options.service },
        headers: options.headers,
    })
    const prefixed: ClientLink<C> = {
        call: (path, input, callOptions) =>
            relayed.call([id, ...path], input, callOptions),
    }

    const followed = grantFollowingLink<C>({
        agent: prefixed,
        // The deployment's prefix, when it sets one: a swarm whose replicas answer on the LAN names that range instead of
        // the overlay, and every caller of this link honours it without threading an option through the client layer.
        swarmCidr:
            options.swarmCidr ?? process.env.MESH_SWARM_CIDR ?? SWARM_CIDR,
        direct: (grant) => {
            const direct = pooledLink<C>({
                target: grant.replicaId,
                maxConnections: 2,
                multiplex: 64,
                idleMs: 60_000,
                open: () =>
                    Promise.resolve(
                        openWebSocketConnection<C>({
                            url: grant.address,
                            credential: grant.token,
                            reconnectDelayMs: 250,
                        })
                    ),
            })
            // The grant follower replays the call it was handed (the unprefixed path) directly on
            // the replica, so this link must add what the relayed path carried: the contract-id
            // prefix and the caller's per-call credentials (the replica authenticates the call
            // exactly as if the agent had relayed it).
            return {
                call: (
                    path: string[],
                    input: unknown,
                    callOptions: ClientOptions<C>
                ) => {
                    const existing = (
                        callOptions.context as {
                            readonly headers?: Readonly<Record<string, string>>
                        }
                    ).headers
                    const headers = {
                        ...(existing ?? {}),
                        ...(options.headers?.() ?? {}),
                    }
                    const context =
                        Object.keys(headers).length === 0
                            ? callOptions.context
                            : { ...callOptions.context, headers }
                    return direct.call([id, ...path], input, {
                        ...callOptions,
                        context,
                    })
                },
            }
        },
    })
    // The grant follower replays the call it was given on the replica, which serves the same prefixed path.
    return withPlugins(followed, options.plugins)
}

/**
 * Wraps a link's `call` with the plugin chain, innermost last.
 *
 * A plugin sees the PREFIXED path — the contract id is already on the front — because that is what the
 * caller will actually be able to look a procedure up by. No plugins means the link is returned as-is, so
 * a plugin-free call is byte-identical to before this seam existed.
 */
function withPlugins<C extends ClientContext>(
    link: ClientLink<C>,
    plugins: readonly ServiceLinkPlugin[] | undefined
): ClientLink<C> {
    if (plugins === undefined || plugins.length === 0) return link

    const run = (
        call: ServiceLinkCall,
        callOptions: unknown,
        index: number
    ): Promise<unknown> => {
        if (index === plugins.length) {
            return Promise.resolve(
                link.call(
                    call.path as never,
                    call.input as never,
                    callOptions as never
                )
            )
        }

        const plugin = plugins[index]
        if (plugin === undefined) {
            throw new Error(`No service link plugin at index ${String(index)}`)
        }
        return plugin.intercept(call, (next) =>
            run(next, callOptions, index + 1)
        )
    }

    return {
        call: (path, input, callOptions) =>
            run({ path, input }, callOptions, 0),
    }
}
