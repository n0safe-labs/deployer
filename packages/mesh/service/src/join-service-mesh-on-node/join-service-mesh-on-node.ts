import { existsSync } from 'node:fs'
import { hostname as machineHostname } from 'node:os'

import { DEFAULT_AGENT_SOCKET } from '@deployer/mesh-client'
import {
    SWARM_CIDR,
    inSwarmCidr,
    isDockerGeneratedHostname,
    isIPv4Literal,
    isValidSwarmCidr,
} from '@deployer/mesh-client/swarm-cidr/swarm-cidr'
import { MESH_WEBSOCKET_PATH } from '@deployer/node-agent-contracts'

import {
    type JoinServiceMeshOptions,
    joinServiceMesh,
} from '../join-service-mesh/join-service-mesh'
import { peerInfoRouter } from '../peer-router/peer-router'

import type { MeshMembership } from '../join-mesh/join-mesh'
import type { LoopbackContext } from '../loopback-router'
import type { RouterContract } from '@orpc/contract'
import type { Router } from '@orpc/server'
import type { Server } from 'node:http'

export type JoinOnNodeOptions = {
    readonly service: string
    /** The port the service's HTTP surface answers on: the mesh websocket shares it, and the loopback calls it. */
    readonly port: number
    readonly server: Server
    readonly contracts: readonly RouterContract[]
    readonly extraRouter?: JoinServiceMeshOptions['extraRouter']
    /** The service's Effect context, handed to every mesh call so an `.effect()` procedure can yield its services. */
    readonly effectContext?: JoinServiceMeshOptions['effectContext']
    /**
     * Procedures served beside the contracts, by visibility class, each at its own keys: `{ peer: { peers: { ask } } }`
     * serves `peers.ask`. `peers.info` is the join's own fact and is always served, from what it knows, so a service
     * cannot report a replica id it never registered.
     *
     * A class is a visibility label on this one socket, not a second socket: the credential the transport checks is the
     * same for both, and splitting the listeners per class is a later change.
     */
    readonly routers?: { readonly peer?: Router<LoopbackContext> }
    readonly keys?: JoinServiceMeshOptions['keys']
    readonly load?: JoinServiceMeshOptions['load']
    readonly heartbeatMs?: JoinServiceMeshOptions['heartbeatMs']
    /** The environment the service runs in, for the deployment's own facts. Defaults to `process.env`. */
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly log?: (message: string) => void
}

/** Where a service tells its peers to reach it, or why it cannot join the mesh at all. */
export type AdvertiseUrlResolution =
    | { readonly ok: true; readonly url: string }
    | { readonly ok: false; readonly reason: string }

export type ResolveAdvertiseUrlOptions = {
    readonly env: Readonly<Record<string, string | undefined>>
    readonly port: number
    /** The machine's own hostname, used only when neither `MESH_ADVERTISE_URL` nor `MESH_ADVERTISE_HOST` is set. */
    readonly hostname?: string
}

/**
 * The address peers will dial for this service, or the reason there is none.
 *
 * `MESH_ADVERTISE_URL` is authoritative when set: it must be a websocket URL with a host and a port or a path, it must
 * not name a container id Docker generated (no peer can resolve that), and an IPv4 literal must sit in
 * `MESH_SWARM_CIDR` when that prefix is configured. `MESH_ADVERTISE_HOST` is the explicit host without the rest of the
 * URL, so the service port and `<MESH_WEBSOCKET_PATH>` still apply.
 *
 * With neither set, the machine hostname is used. That fallback is refused when it is a Docker-generated container id,
 * loopback, or an IPv6 loopback: that is exactly the address peers cannot reach, and the operator is told which
 * variable to set instead.
 */
export function resolveAdvertiseUrl(
    options: ResolveAdvertiseUrlOptions
): AdvertiseUrlResolution {
    const env = options.env
    const configuredCidr = env.MESH_SWARM_CIDR
    if (configuredCidr !== undefined && !isValidSwarmCidr(configuredCidr)) {
        return {
            ok: false,
            reason: `MESH_SWARM_CIDR=${configuredCidr} is not an IPv4 CIDR (expected <ipv4>/<0-32>); fix it or unset it to use ${SWARM_CIDR}. Mesh is disabled rather than letting every peer address fail the guard.`,
        }
    }

    const explicitUrl = env.MESH_ADVERTISE_URL?.trim()
    if (explicitUrl !== undefined && explicitUrl !== '') {
        return resolveExplicitUrl(explicitUrl, configuredCidr)
    }

    const explicitHost = env.MESH_ADVERTISE_HOST?.trim()
    const usesExplicitHost = explicitHost !== undefined && explicitHost !== ''
    const host = usesExplicitHost
        ? explicitHost
        : (options.hostname ?? machineHostname())
    // Only the automatic fallback refuses loopback: an explicit host is an operator's decision, while the hostname of
    // a container is loopback often enough that advertising it is a silent, repeatable mistake.
    const problem = hostProblem(host, !usesExplicitHost)
    if (problem !== undefined) {
        return {
            ok: false,
            reason: `${problem}. Set MESH_ADVERTISE_URL (or MESH_ADVERTISE_HOST) to an address peers can reach.`,
        }
    }
    if (
        configuredCidr !== undefined &&
        isIPv4Literal(host) &&
        !inSwarmCidr(host, configuredCidr)
    ) {
        return {
            ok: false,
            reason: `${host} is outside MESH_SWARM_CIDR=${configuredCidr}. Set MESH_ADVERTISE_URL (or MESH_ADVERTISE_HOST) to an address inside it.`,
        }
    }
    return {
        ok: true,
        url: `ws://${urlHost(host)}:${String(options.port)}${MESH_WEBSOCKET_PATH}`,
    }
}

function resolveExplicitUrl(
    value: string,
    configuredCidr: string | undefined
): AdvertiseUrlResolution {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return {
            ok: false,
            reason: `MESH_ADVERTISE_URL=${value} is not a valid URL`,
        }
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        return {
            ok: false,
            reason: `MESH_ADVERTISE_URL must use ws: or wss:, not ${url.protocol}`,
        }
    }
    if (url.hostname === '') {
        return {
            ok: false,
            reason: 'MESH_ADVERTISE_URL has no host for peers to dial',
        }
    }
    if (url.port === '' && url.pathname === '/') {
        return {
            ok: false,
            reason: 'MESH_ADVERTISE_URL must name a port or a path, e.g. ws://host:3103/mesh/ws',
        }
    }
    const problem = hostProblem(url.hostname, false)
    if (problem !== undefined) {
        return {
            ok: false,
            reason: `${problem}. Set MESH_ADVERTISE_URL to an address peers can reach.`,
        }
    }
    if (
        configuredCidr !== undefined &&
        isIPv4Literal(url.hostname) &&
        !inSwarmCidr(url.hostname, configuredCidr)
    ) {
        return {
            ok: false,
            reason: `MESH_ADVERTISE_URL host ${url.hostname} is outside MESH_SWARM_CIDR=${configuredCidr}`,
        }
    }
    return { ok: true, url: url.toString() }
}

/** Why `host` cannot be advertised, or `undefined` when it can. */
function hostProblem(
    host: string,
    refuseLoopback: boolean
): string | undefined {
    if (isDockerGeneratedHostname(host)) {
        return `the docker-generated container id ${host} is not resolvable by peers`
    }
    if (!refuseLoopback) return undefined
    const lower = host.toLowerCase()
    if (lower === 'localhost') {
        return 'the fallback hostname localhost is loopback and unreachable by peers'
    }
    if (lower.startsWith('127.')) {
        return `the fallback hostname ${host} is loopback and unreachable by peers`
    }
    if (lower === '::1' || lower === '[::1]') {
        return `the fallback hostname ${host} is the IPv6 loopback and unreachable by peers`
    }
    return undefined
}

/** A host that is itself an IPv6 literal is bracketed in a URL; everything else is used as written. */
function urlHost(host: string): string {
    return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

/**
 * Takes a service onto the mesh of its node, if the node has an agent.
 *
 * Without an agent (a dev run, a node that was not given one) the service runs exactly as it always did and is reached
 * directly: the mesh is how services find each other, not a requirement to start. With one, the service registers with it,
 * serves its contracts over its websocket, and from then on its callers reach it through their own agents.
 *
 * `NODE_AGENT_SOCKET`, `MESH_ADVERTISE_URL` and `MESH_ADVERTISE_HOST` are deployment facts (where the agent's socket is
 * mounted, which address the overlay network knows this host by), not node configuration. An address peers cannot
 * reach is refused before joining instead of being advertised into every directory; the service then runs without the
 * mesh, as it does on a node without an agent.
 */
export function joinServiceMeshOnNode(
    options: JoinOnNodeOptions
): MeshMembership | undefined {
    const env = options.env ?? process.env
    const log = options.log ?? writeJoinLog
    const socketPath = env.NODE_AGENT_SOCKET ?? DEFAULT_AGENT_SOCKET
    if (!existsSync(socketPath)) {
        log(
            `[${options.service}] No mesh agent at ${socketPath}: running without the mesh`
        )
        return undefined
    }

    const resolved = resolveAdvertiseUrl({ env, port: options.port })
    if (!resolved.ok) {
        log(`[${options.service}] Mesh disabled: ${resolved.reason}`)
        return undefined
    }
    const advertiseUrl = resolved.url
    const replicaId = `${options.service}-${machineHostname()}`
    // The peer class is built from the join's own facts (the replica id it registers, the keys it beats with) and the
    // caller's peer procedures are mounted beside `peers.info`, never over it.
    const peer = peerInfoRouter({
        service: options.service,
        replicaId,
        keys: options.keys,
        env,
    })
    const suppliedPeer = options.routers?.peer as
        { peers?: Record<string, unknown> } | undefined
    const membership = joinServiceMesh({
        service: options.service,
        replicaId,
        server: options.server,
        contracts: options.contracts,
        loopbackOrigin: `http://127.0.0.1:${String(options.port)}`,
        agentSocketPath: socketPath,
        advertiseUrl,
        extraRouter: {
            ...options.extraRouter,
            ...suppliedPeer,
            peers: { ...peer.peers, ...suppliedPeer?.peers },
        },
        effectContext: options.effectContext,
        keys: options.keys,
        load: options.load,
        heartbeatMs: options.heartbeatMs,
        // The socket EXISTS, so the mesh is expected to work: a first registration that fails is a real fault, and the
        // service says which socket and which errno instead of running quietly outside the mesh.
        onRegistrationFailure: (error) => {
            log(
                `[${options.service}] The agent socket ${socketPath} exists but the first registration failed (${errnoOf(error)}): the service keeps running outside the mesh until a beat succeeds`
            )
        },
    })
    log(
        `[${options.service}] Joined the mesh through ${socketPath}, advertised at ${advertiseUrl}`
    )
    return membership
}

/** Default structured join line: ISO timestamp, uppercase level and scope, without a logger package dependency. */
function writeJoinLog(message: string): void {
    process.stdout.write(
        `${JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            scope: 'mesh',
            message,
        })}\n`
    )
}

/** The errno of a failed socket call: one code, or the codes of an aggregate (a dual-stack connect reports one per family). */
function errnoOf(error: unknown): string {
    const codes = new Set<string>()
    let current: unknown = error
    // The websocket library wraps the connect failure, sometimes a few times: the code is somewhere in the chain.
    for (
        let depth = 0;
        current !== null && current !== undefined && depth < 5;
        depth += 1
    ) {
        const code = (current as { code?: unknown }).code
        if (typeof code === 'string') codes.add(code)
        for (const nested of (
            current as { errors?: readonly { code?: unknown }[] }
        ).errors ?? []) {
            if (typeof nested.code === 'string') codes.add(nested.code)
        }
        current = (current as { cause?: unknown }).cause
    }
    if (codes.size > 0) return [...codes].join('/')
    // A transport that drops the errno keeps only its own message: report that, rather than inventing a code.
    return error instanceof Error ? error.message : String(error)
}
