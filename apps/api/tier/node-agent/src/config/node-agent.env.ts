import { hostname } from 'node:os'

import z from 'zod/v4'

import {
    apiServicePort,
    imagePinProblem,
    PINNED_DOOR_IMAGE,
} from '@deployer/env'
import { SWARM_CIDR } from '@deployer/mesh-client'
import { primaryLanAddress } from '@deployer/node-agent-container'
import {
    MESH_ADMIN_SOCKET_NAME,
    MESH_LOCAL_SOCKET_NAME,
    MESH_WEBSOCKET_PATH,
} from '@deployer/node-agent-contracts'

import { declaredAddresses } from '../network/endpoint-discovery/endpoint-discovery'
import { DEFAULT_WIREGUARD_PORT } from '../network/overlay/overlay'
import {
    plaintextPeerDoorAllowed,
    resolvePeerDoorBind,
} from '../network/peer-door/peer-door'

/**
 * The agent's environment, and it is DEV-ONLY.
 *
 * A node is plug and play: it starts with nothing configured, generates its own identity and credential on first boot,
 * keeps them in its local store, and joins a swarm later with a token. None of that comes from the environment. What
 * is here only lets a developer or a test pin a value, or a deployment choose where the agent keeps its file.
 */
export const nodeAgentEnvSchema = z.object({
    /**
     * The boot mode the dataplane and peer-door rules key on: `production` refuses the observe-only override, and only
     * explicit `development` honors the plaintext peer-door opt-in (unset or any other value fails closed).
     */
    NODE_ENV: z.string().optional(),
    /** Where the agent keeps its local store. A deployment mount point, not node configuration. */
    NODE_AGENT_DATA_DIR: z.string().min(1).optional(),
    /**
     * Where the agent writes the read-only secret projection (`node-secrets.json`) for tier apps. A separate deployment
     * mount point from the data dir: it never carries `agent.db` or the swarm credential.
     */
    NODE_AGENT_SECRETS_DIR: z.string().min(1).optional(),
    /**
     * Where this agent binds its local socket. A deployment mount point, not node configuration: the run volume is shared
     * with setup and the API, which reach the node door here.
     */
    NODE_AGENT_SOCKET: z.string().min(1).optional(),
    /**
     * Where this agent binds its ADMIN socket (mode 0600): credential, rotate, join, token, block and `node.configure`. A
     * deployment mounts it only into the processes that perform operator actions, so a compromised service container
     * cannot join a swarm, rotate the secret or reconfigure the node.
     */
    NODE_AGENT_ADMIN_SOCKET: z.string().min(1).optional(),
    /**
     * DEPLOYMENT: whether the workload runtime door (the Unix socket workloads mount to reach this agent's runtime
     * surface) is served at all. Only `true` and `1` count, and it is off by default: enabling it is a deployment
     * decision stated explicitly, never inherited from a typo.
     */
    NODE_AGENT_RUNTIME_ENABLED: z.string().optional(),
    /**
     * DEPLOYMENT: where the workload runtime door binds. A deployment mount point, not node configuration: the run
     * volume is shared with the workloads that reach the runtime surface here.
     */
    NODE_AGENT_RUNTIME_SOCKET: z.string().min(1).optional(),
    /** DEV: pin this node's id instead of the one generated on first boot. */
    MESH_NODE_ID: z.string().min(1).optional(),
    /** DEV: pin the credential instead of the generated one, so two dev agents can talk without a join. */
    NODE_AGENT_SECRET: z
        .string()
        .min(32, 'NODE_AGENT_SECRET must be at least 32 characters')
        .optional(),
    /** DEV: where the other agents reach this one. Defaults to this host's name on the agent port. */
    MESH_ADVERTISE_URL: z.url().optional(),
    /** DEV: agents to join at boot, comma separated websocket URLs, so a dev stack forms without a token. */
    MESH_SEEDS: z.string().optional(),
    /** DEPLOYMENT: addresses peers may reach this node's WireGuard listener on, comma separated IPv4. */
    MESH_DECLARED_ADDRESSES: z.string().optional(),
    /**
     * Where this node learns its reflexive (NAT) endpoint, comma separated `host:port` (port defaults to 3478). Three
     * valid setups: leave it empty and no STUN is ever asked (a LAN-only node, the default); name a public server; or
     * name a server the operator hosts themselves (`apps/api/tier/node-agent/scripts/nat-stun-server.ts`) so no third
     * party is involved. The query leaves the WireGuard listen port when the interface does not hold it yet, so the
     * port the server reports is the one peers can dial.
     */
    MESH_STUN_SERVERS: z.string().optional(),
    /**
     * DEPLOYMENT: which dataplane this agent converges. `wireguard` writes the host kernel interface; `observe` runs the
     * driver that only reports. REQUIRED in production, where `observe` is refused at boot (NET-044): a node that
     * answers `node.status` but carries no overlay is exactly the silent no-mesh production failure. The deployment's
     * container spec sets `wireguard`; a developer must ask for `observe` explicitly and is warned at boot.
     */
    MESH_AGENT_DATAPLANE: z.enum(['wireguard', 'observe']).optional(),
    /** DEPLOYMENT: the port this node's WireGuard listener answers on. */
    MESH_WIREGUARD_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    /**
     * DEPLOYMENT: how many known agents one gossip round exchanges with. Rotation reaches the rest over the next rounds;
     * `0` exchanges with every known agent, which is what a small mesh wants and what the agent used to do.
     */
    MESH_GOSSIP_FANOUT: z.coerce.number().int().min(0).optional(),
    /**
     * DEPLOYMENT: how long a roster member may go without an exchange before a gossip round drops it (F-26). A member
     * learned second-hand is aged from when it was learned, so the fan-out has the same window to reach it. `0` disables
     * pruning, which is only useful to a test that wants a frozen roster.
     */
    MESH_AGENT_TTL_MS: z.coerce.number().int().min(0).optional(),
    /**
     * DEV: how often the agent gossips, converges its doors, converges the overlay and evicts idle links. Unset uses the
     * transport's defaults (5 s / 5 s / 5 s / 30 s); a test sets them fast instead of passing options to a function.
     */
    MESH_GOSSIP_INTERVAL_MS: z.coerce.number().int().min(1).optional(),
    MESH_DOORS_INTERVAL_MS: z.coerce.number().int().min(1).optional(),
    MESH_WIREGUARD_INTERVAL_MS: z.coerce.number().int().min(1).optional(),
    /** Dev/test override: `false` keeps the WireGuard dataplane off on a host without a tunnel. */
    MESH_WIREGUARD_ENABLED: z.string().optional(),
    MESH_EVICTION_INTERVAL_MS: z.coerce.number().int().min(1).optional(),
    /**
     * DEPLOYMENT: agent hops a forwarded call may take. `0` disables forwarding entirely, so the old two-hop behaviour
     * returns without a redeploy of the mesh.
     */
    MESH_RELAY_MAX_HOPS: z.coerce.number().int().min(0).optional(),
    /** DEPLOYMENT: next hops tried per forwarding decision. The first that answers wins. */
    MESH_RELAY_NEXT_HOP_ATTEMPTS: z.coerce.number().int().min(1).optional(),
    /** DEPLOYMENT: how long a direct link that failed at the transport is remembered as unreachable. */
    MESH_RELAY_UNREACHABLE_MS: z.coerce.number().int().min(0).optional(),
    /**
     * DEV: the prefix a gossiped replica address must be in before this agent dials it. Defaults to the swarm overlay;
     * a spec that serves replicas on loopback narrows it to `127.0.0.0/8` instead of the guard being disabled.
     */
    MESH_SWARM_CIDR: z
        .string()
        .regex(/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/)
        .optional(),
    /** DEV: log every forwarding decision. */
    MESH_DEBUG_RELAY: z.string().optional(),
    /**
     * DEPLOYMENT: whether this member also forwards WireGuard datagrams for two peers that cannot reach each other
     * directly (NET-073). Off by default: a relay is a bandwidth commitment, and a full mesh never needs one.
     */
    MESH_RELAY_FORWARDER: z.string().optional(),
    /**
     * DEPLOYMENT: addresses the mesh DNS stub binds (comma separated IPv4), e.g. loopback and the overlay address. Unset
     * means the stub is off: binding :53 needs the privilege, and a host resolver pointing at it is opt-in.
     */
    MESH_DNS_ADDRESSES: z.string().optional(),
    /** DEPLOYMENT: the port the mesh DNS stub listens on. Defaults to 53. */
    MESH_DNS_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    /**
     * DEPLOYMENT: how long one agent-to-agent call may take before it is treated as a transport failure. It bounds the
     * relay's direct hop, gossip's exchange and the credential fetch during a rotation.
     */
    NODE_AGENT_CALL_TIMEOUT_MS: z.coerce.number().int().min(1).optional(),
    /**
     * DEPLOYMENT: how long shutdown waits for the calls and streams already open before it closes the sockets anyway.
     * A rolling replacement waits on this, so it is a bound, not a target: streams that outlive it are cut.
     */
    NODE_AGENT_DRAIN_TIMEOUT_MS: z.coerce.number().int().min(0).optional(),
    /**
     * DEPLOYMENT: the only image the agent runs a node door with. A `node.doors` setting that names another one is refused,
     * so a written setting cannot make the node run an arbitrary image.
     */
    NODE_AGENT_DOOR_IMAGE: z.string().min(1).max(256).optional(),
    /**
     * DEV: allow a floating image tag (`:dev`, `:latest`, `nginx:alpine`) for the door and for this agent. Off by default
     * and REFUSED in production, so a development convenience cannot weaken a release.
     */
    NODE_AGENT_ALLOW_FLOATING_IMAGES: z.string().optional(),
    /** DEPLOYMENT: the owner of the local socket (default root). Only that user's services reach the agent. */
    NODE_AGENT_SOCKET_UID: z.coerce.number().int().min(0).optional(),
    NODE_AGENT_SOCKET_GID: z.coerce.number().int().min(0).optional(),
    /**
     * DEPLOYMENT: the interface this agent binds its peer door on (F-04). Never the wildcard: unset serves loopback, or
     * this host's LAN address when the deployment allows plaintext. Set it to the node's overlay address
     * (`10.88.x.y`) to put the door behind WireGuard, which needs `MESH_AGENT_DATAPLANE=wireguard` to hold it.
     */
    NODE_AGENT_BIND_ADDRESS: z.string().min(1).optional(),
    /**
     * DEV: the explicit allow for a plaintext peer door outside the overlay (F-04). Only `true` and `1` count, and it
     * is honored only when `NODE_ENV=development`: production, unset or any other environment refuses plaintext even
     * with this set unless the bind is loopback or the WireGuard overlay. The door carries the swarm credential and
     * relayed caller cookies, so a plaintext interface is a dev-only decision, never a production default.
     */
    NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: z.string().optional(),
    /** DEPLOYMENT: the Docker socket the agent converges its doors through. */
    NODE_AGENT_DOCKER_SOCKET: z.string().min(1).default('/var/run/docker.sock'),
    /** DEPLOYMENT: the directory holding the agent's WireGuard config. Defaults to the agent's data dir. */
    NODE_AGENT_STATE_DIR: z.string().min(1).optional(),
    /**
     * DEV: log the agent's own debug detail (`true` or `1`). Off by default so a production node logs only decisions,
     * and a typo leaves it off rather than on.
     */
    NODE_AGENT_DEBUG_RELAY: z.string().optional(),
})

export type NodeAgentEnv = z.infer<typeof nodeAgentEnvSchema>

export const DEFAULT_DATA_DIR = '/var/lib/deployer/node-agent'

/** Where the agent publishes the node secret projection unless the deployment names its own mount point. */
export const DEFAULT_SECRETS_DIR = '/var/lib/deployer/node-secrets'

/** Eight peers per round: a large fleet converges in a few rounds without every agent dialing every other agent. */
export const DEFAULT_GOSSIP_FANOUT = 8

/**
 * Ten minutes without an exchange is a member that is gone, not one the rotation has not reached yet: at the 5 s round
 * rate that is 120 rounds, far more than a full walk of any roster worth gossiping about.
 */
export const DEFAULT_AGENT_TTL_MS = 10 * 60_000

/** Two hops is one intermediate agent: enough for a partition one segment deep, bounded enough to be a non-event. */
export const DEFAULT_RELAY_MAX_HOPS = 2
/** The contract's own bound: a forwarded call is cloned per hop, so the count is capped rather than trusted. */
export const MAX_RELAY_MAX_HOPS = 8
export const DEFAULT_RELAY_NEXT_HOP_ATTEMPTS = 2
/** A dial timeout is expensive, so a node that refused the connection is not dialed again for this long. */
export const DEFAULT_RELAY_UNREACHABLE_MS = 30_000

/** Five seconds: a peer that has not answered by then is treated as a transport failure, never as an answer. */
export const DEFAULT_CALL_TIMEOUT_MS = 5_000

/** Ten seconds: long enough for a relayed call or a stream to finish, short enough that a replacement is not delayed. */
export const DEFAULT_DRAIN_TIMEOUT_MS = 10_000

/** The one image a door may run: a `node.doors` setting that names anything else is refused. */
export const DEFAULT_DOOR_IMAGE = PINNED_DOOR_IMAGE

/** Where the workload runtime door binds unless the deployment names its own mount point. */
export const DEFAULT_RUNTIME_SOCKET = '/run/deployer-runtime/runtime.sock'

export function parseNodeAgentEnv(env: Record<string, unknown>): NodeAgentEnv {
    const parsed = nodeAgentEnvSchema.parse(env)
    if (
        parsed.NODE_ENV === 'production' &&
        resolveDataplane(parsed) === 'observe'
    ) {
        throw new Error(
            parsed.MESH_AGENT_DATAPLANE === undefined
                ? 'MESH_AGENT_DATAPLANE is required in production: unset means the observe-only dataplane, which converges no WireGuard interface. Set MESH_AGENT_DATAPLANE=wireguard.'
                : 'MESH_AGENT_DATAPLANE=observe is refused in production: the observe-only dataplane converges no WireGuard interface, so no mesh traffic flows. Set MESH_AGENT_DATAPLANE=wireguard.'
        )
    }
    // F-04: use the same bind policy as boot so a non-development plaintext peer door (even with ALLOW=true) is
    // rejected at env parse, while loopback and WireGuard overlay configurations keep passing.
    resolvePeerDoorBind({
        bindAddress: parsed.NODE_AGENT_BIND_ADDRESS,
        dataplane: resolveDataplane(parsed),
        allowPlaintext: plaintextPeerDoorAllowed(parsed),
        nodeEnv: parsed.NODE_ENV,
    })
    return parsed
}

/**
 * What to say once at boot about a node that converges no kernel interface, or null when it does.
 *
 * Outside production this is the dev default, and it has to be LOUD: an agent that answers calls but carries no overlay
 * looks healthy from every dashboard while no peer can reach it. Production never reaches here — `parseNodeAgentEnv`
 * refuses it — so the message is guidance, not a failure.
 */
export function dataplaneWarning(env: {
    readonly NODE_ENV?: string | undefined
    readonly MESH_AGENT_DATAPLANE?: string | undefined
}): string | null {
    if (
        env.NODE_ENV === 'production' ||
        env.MESH_AGENT_DATAPLANE === 'wireguard'
    )
        return null
    return env.MESH_AGENT_DATAPLANE === 'observe'
        ? 'MESH_AGENT_DATAPLANE=observe: this agent owns no WireGuard interface (explicit dev override). No mesh traffic flows; set MESH_AGENT_DATAPLANE=wireguard to converge the overlay.'
        : 'MESH_AGENT_DATAPLANE unset: this agent runs the observe-only dataplane and owns no WireGuard interface (dev default). Set MESH_AGENT_DATAPLANE=wireguard to converge the overlay.'
}

export function resolveDataDir(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_DATA_DIR'>
): string {
    return env.NODE_AGENT_DATA_DIR ?? DEFAULT_DATA_DIR
}

/** Where the agent publishes the node secret projection: its own mount point, never the agent data dir. */
export function resolveSecretsDir(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_SECRETS_DIR'>
): string {
    return env.NODE_AGENT_SECRETS_DIR ?? DEFAULT_SECRETS_DIR
}

/** The socket this agent binds: the deployment's mount point, or the fixed name inside its data dir. */
export function resolveLocalSocketPath(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_DATA_DIR' | 'NODE_AGENT_SOCKET'>
): string {
    return (
        env.NODE_AGENT_SOCKET ??
        `${resolveDataDir(env)}/run/${MESH_LOCAL_SOCKET_NAME}`
    )
}

/** The socket the operator-facing processes reach the agent through: mode 0600, its own directory by default. */
export function resolveAdminSocketPath(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_DATA_DIR' | 'NODE_AGENT_ADMIN_SOCKET'>
): string {
    return (
        env.NODE_AGENT_ADMIN_SOCKET ??
        `${resolveDataDir(env)}/run/${MESH_ADMIN_SOCKET_NAME}`
    )
}

export function resolveSeeds(
    env: Pick<NodeAgentEnv, 'MESH_SEEDS'>
): readonly string[] {
    return (env.MESH_SEEDS ?? '')
        .split(',')
        .map((seed) => seed.trim())
        .filter((seed) => seed.length > 0)
}

/** Which dataplane the agent converges: a real kernel interface, or the driver that only reports. */
export type AgentDataplane = 'wireguard' | 'observe'

/**
 * The dataplane this agent converges. Unset means `observe` — a hand-started agent must never write the host kernel — and
 * in production `parseNodeAgentEnv` refuses that default instead of letting the node boot into a silent no-mesh state.
 */
export function resolveDataplane(
    env: Pick<NodeAgentEnv, 'MESH_AGENT_DATAPLANE'>
): AgentDataplane {
    return env.MESH_AGENT_DATAPLANE ?? 'observe'
}

export function resolveWireguardPort(
    env: Pick<NodeAgentEnv, 'MESH_WIREGUARD_PORT'>
): number {
    return env.MESH_WIREGUARD_PORT ?? DEFAULT_WIREGUARD_PORT
}

export function resolveGossipFanout(
    env: Pick<NodeAgentEnv, 'MESH_GOSSIP_FANOUT'>
): number {
    return env.MESH_GOSSIP_FANOUT ?? DEFAULT_GOSSIP_FANOUT
}

/** How long a roster member may go unheard from before a round drops it (F-26). */
export function resolveAgentTtlMs(
    env: Pick<NodeAgentEnv, 'MESH_AGENT_TTL_MS'>
): number {
    return env.MESH_AGENT_TTL_MS ?? DEFAULT_AGENT_TTL_MS
}

/** The prefix a gossiped replica address must be in before it is dialled: the swarm overlay unless a spec narrows it. */
export function resolveSwarmCidr(
    env: Pick<NodeAgentEnv, 'MESH_SWARM_CIDR'>
): string {
    return env.MESH_SWARM_CIDR ?? SWARM_CIDR
}

/** How far a forwarded call may travel: the deployment's relay settings, bounded by the contract to 0..8 hops. */
export function resolveRelaySettings(
    env: Pick<
        NodeAgentEnv,
        | 'MESH_RELAY_MAX_HOPS'
        | 'MESH_RELAY_NEXT_HOP_ATTEMPTS'
        | 'MESH_RELAY_UNREACHABLE_MS'
    >
): {
    readonly maxHops: number
    readonly nextHopAttempts: number
    readonly unreachableMs: number
} {
    return {
        maxHops: Math.min(
            env.MESH_RELAY_MAX_HOPS ?? DEFAULT_RELAY_MAX_HOPS,
            MAX_RELAY_MAX_HOPS
        ),
        nextHopAttempts:
            env.MESH_RELAY_NEXT_HOP_ATTEMPTS ?? DEFAULT_RELAY_NEXT_HOP_ATTEMPTS,
        unreachableMs:
            env.MESH_RELAY_UNREACHABLE_MS ?? DEFAULT_RELAY_UNREACHABLE_MS,
    }
}

/** Only `true` and `1` enable the UDP relay: a typo must not make a node forward other members' traffic. */
export function resolveRelayForwarder(
    env: Pick<NodeAgentEnv, 'MESH_RELAY_FORWARDER'>
): boolean {
    return (
        env.MESH_RELAY_FORWARDER === 'true' || env.MESH_RELAY_FORWARDER === '1'
    )
}

/** The standard DNS port: unprivileged setups set `MESH_DNS_PORT` instead of moving the host resolver. */
export const DEFAULT_DNS_PORT = 53

/** The addresses the mesh DNS stub binds. Empty by default: a node that was not asked serves no names. */
export function resolveMeshDnsAddresses(
    env: Pick<NodeAgentEnv, 'MESH_DNS_ADDRESSES'>
): readonly string[] {
    return (env.MESH_DNS_ADDRESSES ?? '')
        .split(',')
        .map((address) => address.trim())
        .filter((address) => address.length > 0)
}

export function resolveMeshDnsPort(
    env: Pick<NodeAgentEnv, 'MESH_DNS_PORT'>
): number {
    return env.MESH_DNS_PORT ?? DEFAULT_DNS_PORT
}

/** Only `true` and `1` log: a typo must not fill a node's log during a partition. */
export function relayDebug(): boolean {
    return (
        process.env.MESH_DEBUG_RELAY === 'true' ||
        process.env.MESH_DEBUG_RELAY === '1'
    )
}

/** The addresses the operator declares reachable for this node's WireGuard listener. */
export function resolveDeclaredAddresses(
    env: Pick<NodeAgentEnv, 'MESH_DECLARED_ADDRESSES'>
): readonly string[] {
    return declaredAddresses(env.MESH_DECLARED_ADDRESSES ?? '')
}

/**
 * The STUN servers to try for a reflexive endpoint: none unless configured, so a node with no external STUN (or one
 * that hosts its own, as just another `host:port`) never asks the internet for anything.
 */
export function resolveStunServers(
    env: Pick<NodeAgentEnv, 'MESH_STUN_SERVERS'>
): readonly string[] {
    return (env.MESH_STUN_SERVERS ?? '')
        .split(',')
        .map((server) => server.trim())
        .filter((server) => server.length > 0)
}

/** Where the other agents reach this one: the advertised URL, or this host's LAN address on the agent port. */
export function resolveAdvertisedAddress(
    env: Pick<NodeAgentEnv, 'MESH_ADVERTISE_URL'>
): string {
    // A host-network container or a swarm task still has its own UTS namespace, so `hostname()` there is the container id:
    // an address no peer can dial. The LAN address is the one the other nodes reach, so it comes first.
    return (
        env.MESH_ADVERTISE_URL ??
        `ws://${primaryLanAddress() ?? hostname()}:${String(apiServicePort('node-agent'))}${MESH_WEBSOCKET_PATH}`
    )
}

/** How long one agent-to-agent call may take before it is a transport failure. */
export function resolveCallTimeoutMs(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_CALL_TIMEOUT_MS'>
): number {
    return env.NODE_AGENT_CALL_TIMEOUT_MS ?? DEFAULT_CALL_TIMEOUT_MS
}

/** How long shutdown waits for in-flight calls and streams before closing the sockets. */
export function resolveDrainTimeoutMs(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_DRAIN_TIMEOUT_MS'>
): number {
    return env.NODE_AGENT_DRAIN_TIMEOUT_MS ?? DEFAULT_DRAIN_TIMEOUT_MS
}

/** The only image a node door may run: the deployment pins it, and a `node.doors` setting cannot choose another. */
export function wireguardEnabled(
    env: Pick<NodeAgentEnv, 'MESH_WIREGUARD_ENABLED'>
): boolean {
    return (
        env.MESH_WIREGUARD_ENABLED === 'true' ||
        env.MESH_WIREGUARD_ENABLED === '1'
    )
}

export function resolveDoorImage(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_DOOR_IMAGE'>
): string {
    return env.NODE_AGENT_DOOR_IMAGE ?? DEFAULT_DOOR_IMAGE
}

/** Only `true` and `1` allow a floating image tag: a typo must not loosen the pin. */
export function allowFloatingImages(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_ALLOW_FLOATING_IMAGES'>
): boolean {
    return (
        env.NODE_AGENT_ALLOW_FLOATING_IMAGES === 'true' ||
        env.NODE_AGENT_ALLOW_FLOATING_IMAGES === '1'
    )
}

/** Only `true` and `1` enable the runtime door: a typo must not enable the door. */
export function runtimeEnabled(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_RUNTIME_ENABLED'>
): boolean {
    return (
        env.NODE_AGENT_RUNTIME_ENABLED === 'true' ||
        env.NODE_AGENT_RUNTIME_ENABLED === '1'
    )
}

/** The socket the workload runtime door binds: the deployment's mount point, or the default runtime socket. */
export function resolveRuntimeSocketPath(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_RUNTIME_SOCKET'>
): string {
    return env.NODE_AGENT_RUNTIME_SOCKET ?? DEFAULT_RUNTIME_SOCKET
}

/**
 * What to say once at boot about the door image, or null when it is pinned (or a developer opted into a floating tag).
 *
 * The agent cannot see whether it runs in production — a hand-started agent has no NODE_ENV — so this is the warning
 * side of the pin. The refusal side is the API's boot parse (`productionImageProblems`), which refuses a floating
 * `DEPLOYER_DOOR_IMAGE` before it can reach a node.
 */
export function doorImageWarning(
    env: Pick<
        NodeAgentEnv,
        'NODE_AGENT_DOOR_IMAGE' | 'NODE_AGENT_ALLOW_FLOATING_IMAGES'
    >
): string | null {
    return (
        imagePinProblem(resolveDoorImage(env), {
            allowFloating: allowFloatingImages(env),
            production: false,
        })?.reason ?? null
    )
}

/** Who owns the local socket. Its permissions are the trust boundary, so its owner is a deployment decision. */
export function resolveSocketOwnership(
    env: Pick<NodeAgentEnv, 'NODE_AGENT_SOCKET_UID' | 'NODE_AGENT_SOCKET_GID'>
): {
    readonly uid: number
    readonly gid: number
} {
    return {
        uid: env.NODE_AGENT_SOCKET_UID ?? 0,
        gid: env.NODE_AGENT_SOCKET_GID ?? 0,
    }
}

/**
 * What to say once at boot about this agent's own image, or null when there is nothing to say.
 *
 * A production node on an unset or floating image is a node running a build nobody pinned: it works, and it is not the
 * image the release named. That is a warning, never a failure here — refusing to start would take a working node down
 * over a tag. The refusal belongs to the API's boot parse (`productionImageProblems`), which chooses the image before
 * any node starts one.
 */
export function productionImageWarning(env: {
    readonly NODE_ENV?: string | undefined
    readonly NODE_AGENT_IMAGE?: string | undefined
    readonly NODE_AGENT_ALLOW_FLOATING_IMAGES?: string | undefined
}): string | null {
    if (env.NODE_ENV !== 'production') return null
    const image = env.NODE_AGENT_IMAGE
    if (image === undefined || image === '') {
        return 'NODE_ENV=production with NODE_AGENT_IMAGE unset: this node runs whichever agent image it was started with'
    }
    const problem = imagePinProblem(image, {
        allowFloating: allowFloatingImages({
            NODE_AGENT_ALLOW_FLOATING_IMAGES:
                env.NODE_AGENT_ALLOW_FLOATING_IMAGES,
        }),
        production: true,
        // The agent image is the platform's own build: a build tag (`local`) is pinned enough.
        requireVersion: false,
    })
    return problem === null
        ? null
        : `NODE_ENV=production with NODE_AGENT_IMAGE=${image}: ${problem.reason}`
}
