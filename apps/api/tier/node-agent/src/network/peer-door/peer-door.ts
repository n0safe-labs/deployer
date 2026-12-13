import { isIP } from 'node:net'

import { SWARM_CIDR, inSwarmCidr } from '@deployer/mesh-client'

import type { AgentDataplane } from '../../config/node-agent.env'

/**
 * Where the peer door may bind, and what that says about the transport (F-04).
 *
 * The door speaks plaintext `ws://` with the swarm credential in the upgrade header: a stranger that reaches it costs a
 * refused upgrade, and a peer that passes carries its caller's cookies. So the interface it is on IS the exposure, and
 * "every interface" (`0.0.0.0`) is the one answer that is never right: it puts the door on the public NIC of a node whose
 * operator never asked for it, and it is what made an absent firewall rule either break the mesh or expose it.
 *
 * The rule, in order:
 *
 * 1. nothing configured, no plaintext opt-in → loopback. A hand-started agent serves its own node and nothing else.
 * 2. nothing configured, plaintext opt-in → this host's LAN address (never the wildcard): the door is pinned to the one
 *    interface peers reach, which is exactly what the deployment container used to get by accident.
 * 3. the overlay address (`10.88.0.0/16`) → accepted only when this agent converges the WireGuard interface that holds
 *    it; with `observe` the address does not exist, so binding would fail at listen time with an errno nobody can read.
 * 4. loopback in any form → accepted, it is not reachable from another host.
 * 5. anything else (LAN address, hostname, wildcard) → refused unless the deployment says
 *    `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true`. That is the explicit allow: a plaintext peer door outside the overlay
 *    is a decision, not a default.
 *
 * The refusal is at boot, with the address, the reason and the fix in the message: an operator who was about to put the
 * door on a public interface reads why instead of discovering it in an incident review.
 */

/** A node's own loopback: the door serves the services on this host and no peer. */
export const LOOPBACK_HOST = '127.0.0.1'

/** The spellings that mean "every interface". A hostname is the same in disguise, so it is handled with these. */
const WILDCARDS: ReadonlySet<string> = new Set(['0.0.0.0', '::', '[::]', '*'])

/** `loopback`, `overlay` (the WireGuard address) or `plaintext` (a pinned address the deployment explicitly allowed). */
export type PeerDoorExposure = 'loopback' | 'overlay' | 'plaintext'

export type PeerDoorPlan = {
    /** The interface `app.listen` binds. Always a concrete address, never `undefined` (which means every interface). */
    readonly host: string
    readonly exposure: PeerDoorExposure
}

export type PeerDoorRefusal =
    /** `0.0.0.0`, `::`, `*`: every interface. */
    | 'wildcard'
    /** A hostname resolves to whatever the host happens to have, which is the wildcard case one DNS record away. */
    | 'hostname'
    /** A concrete non-loopback, non-overlay address: the door is plaintext on that interface. */
    | 'plaintext'
    /** An overlay address with no interface to hold it (`MESH_AGENT_DATAPLANE=observe`). */
    | 'overlay-absent'

export type PeerDoorInput = {
    /** `NODE_AGENT_BIND_ADDRESS`. Unset is not the same as empty: both mean "the deployment pinned nothing". */
    readonly bindAddress?: string | undefined
    /** The dataplane this agent converges: only `wireguard` creates the interface an overlay address lives on. */
    readonly dataplane: AgentDataplane
    /** `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT`: the deployment accepts a plaintext peer door. Never defaulted to true. */
    readonly allowPlaintext: boolean
    /** This host's own LAN address, used only when the deployment pinned nothing and allowed plaintext. */
    readonly lanAddress?: string | null | undefined
}

export class PeerDoorRefusedError extends Error {
    constructor(
        readonly address: string,
        readonly refusal: PeerDoorRefusal
    ) {
        super(peerDoorRefusalMessage(address, refusal))
        this.name = 'PeerDoorRefusedError'
    }
}

/** The operator-facing refusal: the address, what it would have done, and the two ways out. */
export function peerDoorRefusalMessage(
    address: string,
    refusal: PeerDoorRefusal
): string {
    const allow =
        'or set NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true to accept a plaintext peer door on one pinned interface'
    switch (refusal) {
        case 'wildcard':
            return `NODE_AGENT_BIND_ADDRESS=${address} would serve the peer door on EVERY interface, where the swarm credential and relayed caller cookies travel unencrypted. Bind this node's overlay address (NODE_AGENT_BIND_ADDRESS=10.88.x.y with MESH_AGENT_DATAPLANE=wireguard), ${allow}.`
        case 'hostname':
            return `NODE_AGENT_BIND_ADDRESS=${address} is a hostname: it resolves to whatever interfaces this host has, so the peer door would answer on all of them in plaintext. Bind an explicit address, ${allow}.`
        case 'overlay-absent':
            return `NODE_AGENT_BIND_ADDRESS=${address} is inside the overlay (${SWARM_CIDR}) but MESH_AGENT_DATAPLANE=observe converges no WireGuard interface, so the address does not exist and the peer door would fail to bind. Set MESH_AGENT_DATAPLANE=wireguard, ${allow}.`
        case 'plaintext':
            return `NODE_AGENT_BIND_ADDRESS=${address} would serve the peer door in plaintext outside the WireGuard overlay (${SWARM_CIDR}). Bind this node's overlay address so only tunneled peers reach the door, ${allow}.`
    }
}

/** `true` and `1` only: a typo must not turn a refusal into an exposure. */
export function plaintextPeerDoorAllowed(env: {
    readonly NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT?: string | undefined
}): boolean {
    return (
        env.NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT === 'true' ||
        env.NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT === '1'
    )
}

export function isLoopbackHost(host: string): boolean {
    const bare = host.replace(/^\[|\]$/g, '')
    return (
        bare === '::1' ||
        (isIP(bare) === 4 && /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare))
    )
}

/**
 * The interface the peer door binds and the exposure that follows from it.
 *
 * Pure: the environment is an argument, so the spec covers every branch without a host, a socket or an app.
 */
export function resolvePeerDoorBind(input: PeerDoorInput): PeerDoorPlan {
    const configured = input.bindAddress?.trim() ?? ''

    if (configured === '') {
        if (!input.allowPlaintext)
            return { host: LOOPBACK_HOST, exposure: 'loopback' }
        const lan = input.lanAddress?.trim() ?? ''
        return lan === '' || WILDCARDS.has(lan)
            ? { host: LOOPBACK_HOST, exposure: 'loopback' }
            : { host: lan, exposure: 'plaintext' }
    }

    if (WILDCARDS.has(configured)) {
        if (!input.allowPlaintext)
            throw new PeerDoorRefusedError(configured, 'wildcard')
        return { host: configured, exposure: 'plaintext' }
    }

    if (isLoopbackHost(configured))
        return { host: configured, exposure: 'loopback' }

    if (inSwarmCidr(configured, SWARM_CIDR)) {
        if (input.dataplane === 'observe')
            throw new PeerDoorRefusedError(configured, 'overlay-absent')
        return { host: configured, exposure: 'overlay' }
    }

    if (isIP(configured) === 0) {
        if (!input.allowPlaintext)
            throw new PeerDoorRefusedError(configured, 'hostname')
        return { host: configured, exposure: 'plaintext' }
    }

    if (!input.allowPlaintext)
        throw new PeerDoorRefusedError(configured, 'plaintext')
    return { host: configured, exposure: 'plaintext' }
}
