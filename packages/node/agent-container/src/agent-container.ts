/**
 * The mesh agent's container — one per node, created by whichever process reaches the node first (setup on a fresh
 * install, the API on an upgraded one).
 *
 * It is a PLAIN container, not a swarm service, on purpose: it must exist before Swarm (Swarm advertises the address it
 * creates), and it must keep running when Swarm or the API is broken. The Docker daemon is its supervisor
 * (`unless-stopped`).
 */

import { chownSync, readdirSync, statSync } from 'node:fs'
import { hostname, networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

import { Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { DockerEngineShape } from '@deployer/docker'

/** Container name. One agent per host: it owns the host's `deployer-mesh` interface. */
export const NODE_AGENT_CONTAINER_NAME = 'deployer-node-agent'
/** Host path of the Docker socket (the agent converges the node's doors). */
export const NODE_AGENT_DOCKER_SOCKET = '/var/run/docker.sock'
/** Named volume holding the control socket — mounted by setup and the API too. */
export const NODE_AGENT_RUN_VOLUME = 'deployer-node-agent-run'
/** Where the run volume is mounted, and where the deployment reaches the node door. */
export const NODE_AGENT_RUN_DIR = '/run/deployer-node'
/** The node door inside the run volume. */
export const NODE_AGENT_SOCKET_PATH = `${NODE_AGENT_RUN_DIR}/agent.sock`
/**
 * Named volume holding the ADMIN socket: credential, rotate, join, token, block and `node.configure`.
 *
 * Its own volume because that is what scopes the door: a deployment mounts it into the processes that perform operator
 * actions (setup, the API, the fleet ingress) and NOT into every service, so a compromised service container cannot
 * rotate the swarm secret or issue itself a token. The socket is mode 0600, so the file agrees with the mount.
 */
export const NODE_AGENT_ADMIN_VOLUME = 'deployer-node-agent-admin'
/** Where the admin volume is mounted in the agent and in the processes allowed to use it. */
export const NODE_AGENT_ADMIN_RUN_DIR = '/run/deployer-node-admin'
/** The admin door inside its volume. */
export const NODE_AGENT_ADMIN_SOCKET_PATH = `${NODE_AGENT_ADMIN_RUN_DIR}/admin.sock`
/** Named volume holding the agent's runtime files. */
export const NODE_AGENT_RUNTIME_VOLUME = 'deployer-node-runtime'
/** Where the runtime volume is mounted in the agent. */
export const NODE_AGENT_RUNTIME_DIR = '/run/deployer-runtime'
/** The workload runtime door inside its dedicated volume. */
export const NODE_AGENT_RUNTIME_SOCKET_PATH = `${NODE_AGENT_RUNTIME_DIR}/runtime.sock`
/** The switch: the workload runtime door is on by default; only `false` / `0` disables it. */
export const NODE_AGENT_RUNTIME_ENABLED_ENV = 'NODE_AGENT_RUNTIME_ENABLED'
/** The socket path the agent's runtime transport binds. */
export const NODE_AGENT_RUNTIME_SOCKET_ENV = 'NODE_AGENT_RUNTIME_SOCKET'
/** The dedicated named volume workloads mount for the runtime door. */
export const NODE_AGENT_RUNTIME_VOLUME_ENV = 'NODE_AGENT_RUNTIME_VOLUME'

/**
 * Typed provisioning refusal for the workload runtime door. When the door is explicitly enabled, a missing runtime
 * volume, an invalid socket/owner/volume configuration or a failed chown is fatal instead of a silently unreachable door.
 */
export class NodeAgentRuntimeProvisioningError extends Error {
    readonly code = 'NODE_AGENT_RUNTIME_PROVISIONING_REFUSED'
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'NodeAgentRuntimeProvisioningError'
    }
}

const NAMED_VOLUME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

function runtimeProvisioningProblem(options: {
    readonly runtimeSocketPath?: string
    readonly runtimeVolume?: string
    readonly socketUid?: number
    readonly socketGid?: number
}): string | null {
    const socket = options.runtimeSocketPath ?? NODE_AGENT_RUNTIME_SOCKET_PATH
    if (
        socket.includes('\0') ||
        socket.split(/[\\/]/).includes('..') ||
        !socket.startsWith(`${NODE_AGENT_RUNTIME_DIR}/`) ||
        socket.length <= NODE_AGENT_RUNTIME_DIR.length + 1
    ) {
        return `runtime socket ${JSON.stringify(socket)} must be an absolute path inside ${NODE_AGENT_RUNTIME_DIR}`
    }
    if (
        socket === NODE_AGENT_SOCKET_PATH ||
        socket === NODE_AGENT_ADMIN_SOCKET_PATH
    ) {
        return 'runtime socket must be the dedicated runtime door, never the node or admin socket'
    }
    const volume = options.runtimeVolume ?? NODE_AGENT_RUNTIME_VOLUME
    if (
        !NAMED_VOLUME_PATTERN.test(volume) ||
        volume === NODE_AGENT_RUN_VOLUME ||
        volume === NODE_AGENT_ADMIN_VOLUME ||
        volume === NODE_AGENT_DATA_VOLUME
    ) {
        return `runtime volume ${JSON.stringify(volume)} must be a dedicated named volume, never the agent run/admin/data volume`
    }
    for (const [name, value] of [
        ['socketUid', options.socketUid],
        ['socketGid', options.socketGid],
    ] as const) {
        if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
            return `${name} must be a non-negative integer`
        }
    }
    return null
}

function assertRuntimeProvisioning(options: {
    readonly runtimeSocketPath?: string
    readonly runtimeVolume?: string
    readonly socketUid?: number
    readonly socketGid?: number
}): void {
    const problem = runtimeProvisioningProblem(options)
    if (problem !== null) {
        throw new NodeAgentRuntimeProvisioningError(problem)
    }
}
/** Label marking the container as the agent the platform manages. */
export const NODE_AGENT_ROLE_LABEL = 'deployer.platform.role'
export const NODE_AGENT_ROLE = 'node-agent'

/**
 * The build a node's agent runs, as its deployment names it (`NODE_AGENT_VERSION`).
 *
 * The image reference is the version the platform can act on (NET-047): it is what a rollout sets, what the agent reports
 * on its status, and what the API stamps as the `deployer.agent-version` member label so the mesh view can tell which
 * member still runs the old build. Empty means "not declared" — an agent started by hand, never a value to compare.
 */
export const NODE_AGENT_VERSION_ENV = 'NODE_AGENT_VERSION'

/** The version an agent process reports: its deployment's `NODE_AGENT_VERSION`, or empty when it declares none. */
export function nodeAgentVersion(): string {
    return process.env[NODE_AGENT_VERSION_ENV] ?? ''
}

/**
 * The container sandbox revision (F-05), as a marker env var.
 *
 * `ensureNodeAgentContainer` replaces a container only when its image or env differs, so a posture change needs a
 * visible env change or an existing root container is kept forever. Bump `NODE_AGENT_SANDBOX` whenever the spec's
 * hardening changes, and every node replaces exactly once.
 */
export const NODE_AGENT_SANDBOX_ENV = 'NODE_AGENT_SANDBOX'
/**
 * `nonroot-v1` shipped a container that could not build its overlay: a non-root process gets an EMPTY effective
 * capability set, so the `NET_ADMIN` the spec granted never applied and every WireGuard pass died with `EPERM`.
 * `root-netadmin-v1` is the correction (see `NODE_AGENT_USER`).
 */
export const NODE_AGENT_SANDBOX = 'root-netadmin-v1'

/** The agent's named volume: identity, roster and its own settings. */
export const NODE_AGENT_DATA_VOLUME = 'deployer-node-agent-data'
/** Where the agent keeps its store inside its container. */
export const NODE_AGENT_DATA_DIR = '/var/lib/deployer/node-agent'
/** The agent's in-container port; peers reach its websocket here. */
export const NODE_AGENT_PORT = 3106
/** The agent's websocket path, mirrored from `@deployer/node-agent-contracts`. */
const NODE_AGENT_WEBSOCKET_PATH = '/mesh/ws'
/** The agent's WireGuard listener. */
export const NODE_AGENT_WIREGUARD_PORT = 51_820
/**
 * The only image a node door may run. The deployment pins it (`DEPLOYER_DOOR_IMAGE`), the agent refuses a `node.doors`
 * setting that names another one, and this is the default both sides agree on. Versioned, not `nginx:alpine`: a movable
 * label lets a rebuild change what a running platform serves (NET-045). Kept in step with `PINNED_DOOR_IMAGE` in
 * `@deployer/env`.
 */
export const DEFAULT_DOOR_IMAGE = 'nginx:1.27-alpine'

/**
 * `NODE_AGENT_SWARM_MODE` (default TRUE in the services' env schema): the swarm runs the agent as a GLOBAL service. A
 * compose (managed) stack opts out with `false`, and its launcher creates the agent as a host container instead.
 */
export const NODE_AGENT_SWARM_MODE_ENV = 'NODE_AGENT_SWARM_MODE'

/**
 * The uid the agent's state and doors belong to: the prod tier's `USER nestjs`.
 *
 * The socket's permissions ARE the node door's trust boundary, and its consumers are the tier apps, which run as
 * `nestjs` (uid 1001). The agent still runs as root (see `NODE_AGENT_USER`) but hands the socket to this uid, so a
 * non-root consumer opens it and a deployment's own user is the only account that can.
 */
export const NODE_AGENT_UID = 1001
export const NODE_AGENT_GID = 1001
/**
 * `User` for the container/service spec: root.
 *
 * Not a preference — a kernel rule. Docker's `CapAdd` only writes the BOUNDING set; a process started with a non-zero
 * uid gets empty permitted/effective sets, so `NET_ADMIN` is decoration and the WireGuard interface is never created
 * (`EPERM`, the reason the mesh stayed down). The two ways to make a capability effective for a non-root process are
 * file capabilities and ambient capabilities: `iproute2`'s `ip` drops its own caps at startup (measured: the same file
 * caps on `busybox ip` work), and ambient caps need a root entrypoint that raises them and drops uid, i.e. a wrapper
 * script and a uid the container reports as 0 anyway. Root with `CapDrop: ALL` and five named capabilities back is the
 * honest version of the same thing.
 *
 * The uid is not the boundary here: `NET_ADMIN` governs the whole host network namespace, and the mounted Docker
 * socket is host-root-equivalent regardless of who opens it. The capabilities below are.
 */
export const NODE_AGENT_USER = '0'

/**
 * Resource ceilings. The agent relays bytes and holds one websocket per peer; 512 MiB and one CPU are well above what it
 * uses, and low enough that a leak in the relay cannot take the node down with it. `PidsLimit` is the cheapest guard
 * against a fork storm from a compromised or looping agent.
 */
export const NODE_AGENT_MEMORY_BYTES = 512 * 1024 * 1024
export const NODE_AGENT_NANO_CPUS = 1_000_000_000
export const NODE_AGENT_PIDS_LIMIT = 256

/** `/tmp` is the only writable path the read-only rootfs keeps (a tmpfs): Bun and its deps use it for scratch files. */
export const NODE_AGENT_TMPFS_DIR = '/tmp'
export const NODE_AGENT_TMPFS_SIZE_BYTES = 64 * 1024 * 1024
export const NODE_AGENT_TMPFS_MODE = 0o1777

/** The liveness probe, as a shell test both shapes can run: `wget` is in the image (`alpine`/`busybox`). */
export function nodeAgentHealthcheck(): string[] {
    return [
        'CMD-SHELL',
        // The peer door binds the node's LAN address, never loopback (the agent resolves its own advertise address),
        // so `127.0.0.1` can only answer `Connection refused` and every task would be reported unhealthy forever.
        // Host networking means the host's addresses are this container's: try each global IPv4 and accept the one the
        // agent chose. A refused port fails immediately, so the loop costs nothing when the first guess is right.
        `for h in $(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1); do wget -qO- "http://$h:${String(NODE_AGENT_PORT)}/health" >/dev/null 2>&1 && exit 0; done; exit 1`,
    ]
}

/** Healthcheck timings in milliseconds; the swarm mapper turns them into nanoseconds. */
export const NODE_AGENT_HEALTHCHECK_INTERVAL_MS = 15_000
export const NODE_AGENT_HEALTHCHECK_TIMEOUT_MS = 5_000
export const NODE_AGENT_HEALTHCHECK_START_PERIOD_MS = 30_000
export const NODE_AGENT_HEALTHCHECK_RETRIES = 3

/**
 * The capabilities the agent needs, and no others: `CapDrop: ALL` first, then these back.
 *
 *   - `NET_ADMIN` — WireGuard is `wg` + `ip link` against the HOST namespace; without it the overlay never comes up.
 *     Only when the overlay is enabled: a deployment that runs the mesh without WireGuard gets nothing back.
 *   - `NET_BIND_SERVICE` — the mesh DNS stub defaults to `:53`; binding it needs this whether the process is root or not.
 *     Binding the stub is opt-in (addresses empty = off), but the capability is cheap and the alternative is a node
 *     whose DNS silently never binds.
 *   - `DAC_OVERRIDE` — the volumes were written by a uid-1001 agent (`nonroot-v1`, and every node that ran before it).
 *     Root with `CapDrop: ALL` has no `CAP_DAC_OVERRIDE`, so a 0600 SQLite file owned by 1001 is unreadable to it:
 *     without this an upgrade boots a blind agent. It is also what lets the agent ignore the ownership of files a
 *     previous build left behind without a chown pass on every start.
 *   - `CHOWN` + `FOWNER` — the node door socket is created by this process and then handed to the deployment's user
 *     (`NODE_AGENT_SOCKET_UID`, 1001) with mode 0660/0600: the `chown` and the `chmod` after it need exactly these two.
 */
export function nodeAgentCapabilitiesAdd(options: {
    readonly wireguard?: boolean | undefined
}): string[] {
    return [
        ...(options.wireguard === false ? [] : ['NET_ADMIN']),
        'NET_BIND_SERVICE',
        'DAC_OVERRIDE',
        'CHOWN',
        'FOWNER',
    ]
}

/**
 * Who owns the agent's socket: the prod tier's `USER nestjs`.
 *
 * The socket's permissions ARE the node door's trust boundary, and its consumers are the tier apps, which run as
 * `nestjs` (uid 1001). Root-owned socket + a non-root consumer is a door nothing can open, so the owner is pinned here
 * rather than left to whatever user the agent happens to run as.
 */
export const DEFAULT_SOCKET_UID = 1001
export const DEFAULT_SOCKET_GID = 1001

/**
 * Whether this deployment runs the agent as a swarm service. Accepts the parsed boolean (`booleanEnv` in the API's
 * schema) and the raw spellings a compose file produces (setup's schema has its own), so whichever process asks gets
 * the same answer.
 *
 * With it on, NOTHING may create the host container as well: both would bind the run volume's socket and create the
 * `deployer-mesh` interface, and the second one loses the race every restart.
 */
export function isNodeAgentSwarmMode(value: unknown): boolean {
    return value === true || value === 'true' || value === '1'
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** `value` when it is an IPv4 literal, null otherwise: a WireGuard endpoint must be an address, not a name. */
export function declaredIpv4Address(value: string | null): string | null {
    if (value === null) return null
    const address = value.trim()
    const match = IPV4.exec(address)
    if (match === null) return null
    return match.slice(1).every((octet) => Number(octet) <= 255)
        ? address
        : null
}

/**
 * The declared public address of a `node_network_config` row, or null (NET-057).
 *
 * One rule for every caller: only an `ip` row names a WireGuard endpoint, and a value that is not an IPv4 literal is
 * refused here rather than baked into the container for the agent to drop again.
 */
export function declaredPublicAddress(
    row: {
        readonly publicAddress: string | null
        /** `ip` | `hostname` | null: only `ip` names a WireGuard endpoint. */
        readonly addressKind: string | null
    } | null
): string | null {
    return row?.addressKind === 'ip'
        ? declaredIpv4Address(row.publicAddress)
        : null
}

export type NodeAgentContainerOptions = {
    image: string
    /** The build this container runs, stamped as `NODE_AGENT_VERSION`. Defaults to the image reference. */
    version?: string
    /** Where the other agents reach this one. Defaults to this host's primary LAN address on the agent port. */
    advertiseUrl?: string
    /** Host path of the Docker socket (the agent converges the node's doors). */
    dockerSocket?: string
    /** Where the agent keeps its store. Defaults to `/var/lib/deployer/node-agent`. */
    dataDir?: string
    /** Whether the workload runtime door is enabled. Defaults to on; pass `false` to opt out. */
    runtimeEnabled?: boolean
    /** Where the runtime door binds inside its dedicated volume. Defaults to `/run/deployer-runtime/runtime.sock`. */
    runtimeSocketPath?: string
    /** Dedicated named volume for the runtime door. Defaults to `deployer-node-runtime`. */
    runtimeVolume?: string
    /** Where the agent binds its socket. Defaults to the shared run volume's `agent.sock`. */
    socketPath?: string
    /** Owner of that socket. Defaults to `1001` (the prod tier's `nestjs`); a deployment may name its own user. */
    socketUid?: number
    socketGid?: number
    /** Whether the agent also converges the WireGuard overlay. Defaults to on: the deployment opted in. */
    wireguard?: boolean
    /** The deployment's mode stamped on the agent, so its production dataplane guard can fire. Defaults to the creator's. */
    nodeEnv?: string
    /** The WireGuard listener port. */
    port?: number
    /** The one image the agent may run a node door with. Defaults to `DEPLOYER_DOOR_IMAGE`, then `nginx:alpine`. */
    doorImage?: string
    /**
     * The public IPv4 peers reach this node's WireGuard listener on, when the operator declared one
     * (`node_network_config.publicAddress`). A hostname is not a WireGuard endpoint and is dropped.
     */
    declaredAddress?: string | null
    /**
     * The interface the agent's peer door binds (F-04). Unset lets the agent pin its own LAN address, or serve loopback
     * when `allowPlaintextPeerDoor` is `false`; pass the node's overlay address to keep the door behind WireGuard.
     */
    bindAddress?: string
    /** Whether the deployment accepts a plaintext peer door on that interface. `false` keeps the agent's refusal. */
    allowPlaintextPeerDoor?: boolean
    /**
     * The GID that owns the Docker socket, added to the agent's supplementary groups so a non-root agent can open it.
     *
     * Defaults to the socket file's own group, read here (setup/API mount the same host socket, so the inode's gid IS
     * the host's docker group). Undefined when the socket is absent — the agent then reports the engine as unreachable
     * instead of silently losing the doors.
     */
    dockerSocketGid?: number
    /** The user the agent runs as. Defaults to `1001:1001`; the image must own its state paths as that user. */
    user?: string
    /** Memory ceiling in bytes. Defaults to 512 MiB. */
    memoryBytes?: number
    /** CPU ceiling in nano-CPUs (`1e9` = one CPU). Defaults to one CPU. */
    nanoCpus?: number
    /** Process ceiling. Defaults to 256. */
    pidsLimit?: number
}

/**
 * The agent's environment, from the values this node resolved.
 *
 * Setup and the API must not assemble it twice: whichever of them reaches the node first creates the container, and the
 * container is only replaced when the env differs. `NODE_AGENT_SOCKET` points at the run volume both processes already
 * mount, so the door is reachable from the deployment, not only from the agent.
 *
 * `MESH_ADVERTISE_URL` is resolved HERE, on the HOST: a host-network container still has its own UTS namespace, so
 * `hostname()` inside it is the container id — an address no peer can dial. The LAN address is the one peers reach.
 *
 * `advertiseUrl: null` OMITS the variable instead, and the agent resolves its own address at task start. That is the
 * only right answer for a swarm GLOBAL service: ONE env block is handed to EVERY node's task, so an address resolved
 * here would make each task advertise the RECONCILER's host — a peer would dial the wrong machine, or the right
 * machine on another app's port.
 */
export function nodeAgentContainerEnv(options: {
    advertiseUrl?: string | null
    dataDir?: string
    /** Workload runtime door switch. Defaults to on; an explicit `false` (or a non-boolean) keeps the door off. */
    runtimeEnabled?: boolean
    /** Runtime socket path inside the dedicated volume. */
    runtimeSocketPath?: string
    /** Dedicated runtime volume name (validated, emitted only through the container spec). */
    runtimeVolume?: string
    socketPath?: string
    /** The admin socket: its own volume, mounted only into the operator-facing processes. */
    adminSocketPath?: string
    /** Ownership of the socket the services open. */
    socketUid?: number
    socketGid?: number
    wireguard?: boolean
    port?: number
    doorImage?: string
    /**
     * The operator's declared public address for this node (`MESH_DECLARED_ADDRESSES`). Omitted when there is none, so
     * the agent falls back to its LAN and STUN candidates instead of advertising an address nobody declared.
     */
    declaredAddress?: string | null
    /**
     * The interface the agent's peer door binds (F-04). Unset is the normal case: the agent pins its own LAN address,
     * and it is the process that sees the host's interfaces. A deployment that knows the node's overlay address passes
     * it here to put the door behind WireGuard.
     */
    bindAddress?: string | null
    /**
     * The explicit allow for a plaintext peer door (F-04). Defaults to on, because that is what today's deployment is:
     * a pinned LAN address. A deployment that puts the door on the overlay address passes `false` so the agent keeps
     * refusing anything off the tunnel.
     */
    allowPlaintextPeerDoor?: boolean
    /**
     * The deployment's mode, stamped on the container: the agent is created by a process in this mode and gets no
     * `NODE_ENV` of its own otherwise, so its production dataplane guard would never fire. Defaults to the creating
     * process's.
     */
    nodeEnv?: string
    /** The build this container runs; the agent reports it and a rollout compares it to the desired image. */
    version?: string
}): string[] {
    assertRuntimeProvisioning(options)
    const declared = declaredIpv4Address(options.declaredAddress ?? null)
    // F-04: only what the deployment NAMED is passed. The agent resolves its own LAN address otherwise, and it is the
    // one process that sees the host's interfaces: a value computed by the creating container would be its bridge IP,
    // and the host-network agent would fail to bind an address that does not exist on the host.
    const bind = options.bindAddress?.trim() ?? ''
    // `undefined` asks for the default, which may itself be "leave it out" (`NODE_AGENT_ADVERTISE_URL=auto`).
    const advertise =
        options.advertiseUrl === undefined
            ? defaultAdvertiseUrl()
            : options.advertiseUrl
    // Non-boolean callers (a string from a parsed manifest) must keep the door off, so the value is narrowed at runtime.
    const runtimeEnabled: unknown = options.runtimeEnabled
    return [
        `NODE_ENV=${options.nodeEnv ?? process.env.NODE_ENV ?? 'development'}`,
        `NODE_AGENT_DATA_DIR=${options.dataDir ?? NODE_AGENT_DATA_DIR}`,
        `NODE_AGENT_SOCKET=${options.socketPath ?? NODE_AGENT_SOCKET_PATH}`,
        `NODE_AGENT_ADMIN_SOCKET=${options.adminSocketPath ?? NODE_AGENT_ADMIN_SOCKET_PATH}`,
        // The workload runtime door is on by default; only an explicit `false` opts out. Emitting both the switch and
        // socket path makes a stale container visibly differ from the desired default.
        `${NODE_AGENT_RUNTIME_ENABLED_ENV}=${String(runtimeEnabled === undefined || runtimeEnabled === true)}`,
        `${NODE_AGENT_RUNTIME_SOCKET_ENV}=${options.runtimeSocketPath ?? NODE_AGENT_RUNTIME_SOCKET_PATH}`,
        // The socket's owner is the tier's user, not the agent's: a socket only root can open is a door the services
        // cannot reach, and one only the agent can open is the same file with the wrong trust boundary.
        `NODE_AGENT_SOCKET_UID=${String(options.socketUid ?? DEFAULT_SOCKET_UID)}`,
        `NODE_AGENT_SOCKET_GID=${String(options.socketGid ?? DEFAULT_SOCKET_GID)}`,
        // The rootfs is read-only, so anything resolving `~` (Bun's scratch paths included) must land in the writable
        // tmpfs instead of `/root`.
        `HOME=${NODE_AGENT_TMPFS_DIR}`,
        ...(advertise === null ? [] : [`MESH_ADVERTISE_URL=${advertise}`]),
        ...(bind === '' ? [] : [`NODE_AGENT_BIND_ADDRESS=${bind}`]),
        // F-04: the address above is plaintext on the node's LAN unless it is the overlay one, so the deployment states
        // that it accepts it. Without this the agent refuses a non-loopback bind at boot instead of leaking silently.
        `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=${options.allowPlaintextPeerDoor === false ? 'false' : 'true'}`,
        // NET-057: the operator's declared public address is an endpoint candidate, not a discovery. Only a real IPv4
        // literal is emitted: a hostname cannot be dialled by WireGuard, and the agent would drop it again.
        ...(declared === null ? [] : [`MESH_DECLARED_ADDRESSES=${declared}`]),
        // The one dataplane switch: the agent refuses `observe` in production (NET-044), so a deployment must ask for the
        // kernel interface here rather than rely on a boolean default.
        `MESH_AGENT_DATAPLANE=${options.wireguard === false ? 'observe' : 'wireguard'}`,
        `MESH_WIREGUARD_PORT=${String(options.port ?? NODE_AGENT_WIREGUARD_PORT)}`,
        // The agent refuses a `node.doors` setting that names any other image, so this is what pins the doors.
        `NODE_AGENT_DOOR_IMAGE=${options.doorImage ?? configuredDoorImage()}`,
        // Part of the env on purpose: a changed build is a changed container, which is how a rolling upgrade replaces
        // exactly the members that still run the old one.
        `${NODE_AGENT_VERSION_ENV}=${options.version ?? ''}`,
        // Same mechanism for the SANDBOX, not the build. `ensureNodeAgentContainer` replaces a container only when its
        // env differs, so without this marker an agent started as root would keep its root container forever — the
        // hardened spec would exist and never be applied. Bump the suffix when the posture changes again.
        `${NODE_AGENT_SANDBOX_ENV}=${NODE_AGENT_SANDBOX}`,
    ]
}

/** The Docker Engine `POST /containers/create` body for the agent. */
export function nodeAgentContainerSpec(
    options: NodeAgentContainerOptions
): Record<string, unknown> {
    assertRuntimeProvisioning(options)
    const socket = options.dockerSocket ?? NODE_AGENT_DOCKER_SOCKET
    const dataDir = options.dataDir ?? NODE_AGENT_DATA_DIR
    const runtimeVolume = options.runtimeVolume ?? NODE_AGENT_RUNTIME_VOLUME
    const socketGid = options.dockerSocketGid ?? dockerSocketGroupId(socket)
    const memory = options.memoryBytes ?? NODE_AGENT_MEMORY_BYTES
    return {
        Image: options.image,
        Env: nodeAgentContainerEnv({
            ...options,
            version: options.version ?? options.image,
        }),
        Labels: { [NODE_AGENT_ROLE_LABEL]: NODE_AGENT_ROLE },
        HostConfig: {
            // The mesh interface must be a HOST interface: Swarm advertises it and
            // the private door binds it. A container namespace would hide it from both.
            NetworkMode: 'host',
            // ── Not root, and no capability it does not use ─────────────────────
            // The socket is group-accessible, so the agent runs as its own user and only joins the socket's group.
            User: options.user ?? NODE_AGENT_USER,
            // Docker evaluates `CapDrop` before `CapAdd`: ALL first, then the explicit returns.
            CapDrop: ['ALL'],
            CapAdd: nodeAgentCapabilitiesAdd(options),
            // No privilege escalation from a setuid binary. No `seccomp=` entry on purpose: Docker reads
            // `seccomp=<value>` as a profile JSON (or `unconfined`), so `seccomp=default` fails the container start with
            // "Decoding seccomp profile failed". Omitting it keeps the daemon's default profile, i.e. the syscall filter on.
            SecurityOpt: ['no-new-privileges=true'],
            // The image and its code are immutable at runtime; only /tmp and the four volumes are writable.
            ReadonlyRootfs: true,
            Tmpfs: {
                [NODE_AGENT_TMPFS_DIR]: `rw,noexec,nosuid,nodev,size=${String(NODE_AGENT_TMPFS_SIZE_BYTES / 1024 / 1024)}m,mode=${NODE_AGENT_TMPFS_MODE.toString(8)}`,
            },
            // One ceiling per dimension: memory (and swap, so it cannot spill past it), CPU, and processes.
            Memory: memory,
            MemorySwap: memory,
            NanoCpus: options.nanoCpus ?? NODE_AGENT_NANO_CPUS,
            PidsLimit: options.pidsLimit ?? NODE_AGENT_PIDS_LIMIT,
            // Liveness only: the agent answers `/health` as soon as the HTTP server is up. Readiness is the door's
            // answer (`node.status`), not something a container probe can gate on without a cycle.
            Healthcheck: {
                Test: nodeAgentHealthcheck(),
                Interval: NODE_AGENT_HEALTHCHECK_INTERVAL_MS * 1_000_000,
                Timeout: NODE_AGENT_HEALTHCHECK_TIMEOUT_MS * 1_000_000,
                StartPeriod: NODE_AGENT_HEALTHCHECK_START_PERIOD_MS * 1_000_000,
                Retries: NODE_AGENT_HEALTHCHECK_RETRIES,
            },
            RestartPolicy: { Name: 'unless-stopped' },
            Binds: [
                `${NODE_AGENT_DATA_VOLUME}:${dataDir}`,
                `${NODE_AGENT_RUN_VOLUME}:${NODE_AGENT_RUN_DIR}`,
                `${NODE_AGENT_ADMIN_VOLUME}:${NODE_AGENT_ADMIN_RUN_DIR}`,
                `${runtimeVolume}:${NODE_AGENT_RUNTIME_DIR}`,
                `${socket}:${NODE_AGENT_DOCKER_SOCKET}`,
            ],
            // The socket is root:docker 0660 on the host; a non-root agent opens it through this supplementary group.
            ...(socketGid === undefined
                ? {}
                : { GroupAdd: [String(socketGid)] }),
        },
    }
}

/**
 * The group that owns the Docker socket, or undefined when there is no socket at this path.
 *
 * Read from the INODE rather than guessed or configured: setup and the API mount the host's socket at this path, so the
 * file's gid IS the host's docker group. A hardcoded 999 is right on Debian and wrong on the nodes where the socket is
 * `root:docker` with another gid — and wrong silently, as a door the agent simply cannot open.
 */
export function dockerSocketGroupId(
    socketPath: string = NODE_AGENT_DOCKER_SOCKET
): number | undefined {
    try {
        return statSync(socketPath).gid
    } catch {
        return undefined
    }
}

/** The few engine calls `ensureNodeAgentContainer` needs; dockerode satisfies them via a thin adapter. */
export type NodeAgentEngine = {
    inspect(name: string): Promise<{
        id: string
        running: boolean
        image: string
        managed: boolean
        /**
         * Started by `docker compose` (the managed dev stack declares `node-agent` as a service). Its config is the
         * compose file's, so this code adopts it and never replaces it — `docker compose up` applies a config change.
         */
        composeOwned: boolean
        env: readonly string[]
    } | null>
    create(name: string, spec: Record<string, unknown>): Promise<string>
    start(id: string): Promise<void>
    remove(id: string): Promise<void>
    imageExists(image: string): Promise<boolean>
    pull(image: string): Promise<void>
}

export type EnsureAgentOutcome = 'created' | 'started' | 'replaced' | 'running'

/**
 * The Promise face of the Effect docker engine. `ensureNodeAgentContainer` speaks Promises, so this maps the engine's
 * inspect result onto what the agent code reads and holds no logic beyond that.
 */
export class NodeAgentEngineAdapter implements NodeAgentEngine {
    private readonly containers: DockerEngineShape['containers']
    private readonly images: DockerEngineShape['images']

    constructor(engine: DockerEngineShape) {
        this.containers = engine.containers
        this.images = engine.images
    }

    inspect(name: string): Promise<{
        id: string
        running: boolean
        image: string
        managed: boolean
        composeOwned: boolean
        env: readonly string[]
    } | null> {
        return runPromiseUnwrapped(
            this.containers.inspect(name).pipe(
                Effect.map((info) => ({
                    id: info.Id,
                    running: info.State.Running,
                    image: info.Config.Image,
                    managed:
                        info.Config.Labels[NODE_AGENT_ROLE_LABEL] ===
                        NODE_AGENT_ROLE,
                    // Compose stamps every container it creates; the label is compose's own contract, so nothing has to
                    // be taught to this package or to every service's env.
                    composeOwned:
                        info.Config.Labels['com.docker.compose.project'] !==
                        undefined,
                    env: info.Config.Env,
                })),
                Effect.catchTag('DockerNotFound', () => Effect.succeed(null))
            )
        )
    }

    create(name: string, spec: Record<string, unknown>): Promise<string> {
        return runPromiseUnwrapped(
            this.containers
                .create({ name, ...spec })
                .pipe(Effect.map(({ id }) => id))
        )
    }

    start(id: string): Promise<void> {
        return runPromiseUnwrapped(this.containers.start(id))
    }

    remove(id: string): Promise<void> {
        return runPromiseUnwrapped(this.containers.removeIfExists(id))
    }

    imageExists(image: string): Promise<boolean> {
        return runPromiseUnwrapped(this.images.exists(image))
    }

    pull(image: string): Promise<void> {
        return runPromiseUnwrapped(this.images.pull(image))
    }
}

/**
 * Make sure the node runs the agent from `options.image`.
 *
 * Idempotent: a running agent on the right image and env is left alone (the WireGuard interface stays up across a
 * replace anyway — the kernel keeps it). A container squatting the name that the platform does not manage is refused,
 * never removed.
 */
export async function ensureNodeAgentContainer(
    engine: NodeAgentEngine,
    options: NodeAgentContainerOptions
): Promise<EnsureAgentOutcome> {
    assertRuntimeProvisioning(options)
    prepareAgentVolumes(options)
    // The comparison env is the env the spec CREATES the container with, not a second computation of it. They used to
    // differ (the spec stamps `NODE_AGENT_VERSION` with the image reference, the bare builder with an empty string), so
    // a container created from this very spec never matched it and was replaced on every pass.
    const spec = nodeAgentContainerSpec(options)
    return await converge(
        engine,
        options.image,
        spec.Env as readonly string[],
        spec
    )
}

/**
 * Hands the agent's volume paths to the socket's user, when the CALLER can.
 *
 * The agent itself runs as root (`NODE_AGENT_USER`) and keeps `DAC_OVERRIDE`, so ownership no longer gates its own
 * writes. What still does is the DOOR: the tier apps open the socket as `NODE_AGENT_UID`, and a volume whose top-level
 * directory is `root:root` is a door they can reach only by luck. Two ways that happens, both closed here:
 *
 *   - a FRESH install: compose mounts the run/admin volumes into setup and the API before any agent exists, so Docker
 *     creates them empty and root-owned (a new named volume is only seeded from the image path if the agent mounts it
 *     first — which the boot order forbids);
 *   - an UPGRADE: the volumes, and the SQLite file inside them, were written by an agent that ran as 1001.
 *
 * Setup runs as root and mounts those volumes, so the chown succeeds exactly where it is needed; the API runs as 1001, so
 * the same call there is a no-op on its own files. Every step is best-effort — a caller without the mount gets `ENOENT`
 * and the agent reports the socket it could not bind instead of the boot failing.
 */
function prepareAgentVolumes(options: NodeAgentContainerOptions): void {
    const uid = options.socketUid ?? NODE_AGENT_UID
    const gid = options.socketGid ?? NODE_AGENT_GID
    for (const dir of [
        NODE_AGENT_RUN_DIR,
        NODE_AGENT_ADMIN_RUN_DIR,
        NODE_AGENT_DATA_DIR,
    ]) {
        try {
            chownTree(dir, uid, gid)
        } catch {
            // Not mounted in this process, or not ours to change (a non-root caller): the agent will say so.
        }
    }
    try {
        chownTree(NODE_AGENT_RUNTIME_DIR, uid, gid)
    } catch (error) {
        // The runtime door is enabled by default: a missing volume or an ownership failure must refuse, not produce a
        // silent unreachable door.
        if (options.runtimeEnabled !== false) {
            throw new NodeAgentRuntimeProvisioningError(
                `The runtime door is enabled but its volume directory ${NODE_AGENT_RUNTIME_DIR} could not be provisioned: ${error instanceof Error ? error.message : String(error)}`
            )
        }
    }
}

/** Recursive chown of the entries a previous (root) agent left behind; symlinks are never followed. */
function chownTree(path: string, uid: number, gid: number): void {
    const entries = readdirSync(path, { withFileTypes: true })
    chownSync(path, uid, gid)
    for (const entry of entries) {
        const child = `${path}/${entry.name}`
        if (entry.isDirectory()) chownTree(child, uid, gid)
        else if (!entry.isSymbolicLink()) chownSync(child, uid, gid)
    }
}

/**
 * The image the platform's agent container currently runs, or null when this node has none.
 *
 * A rollout reads this before replacing so it can put the old build back when the new one never becomes ready (NET-047).
 * A container squatting the name that the platform does not manage reads as null: it is not the agent. Neither is one
 * compose created — compose owns its image too, and `docker compose up` is what upgrades it.
 */
export async function currentNodeAgentImage(
    engine: NodeAgentEngine
): Promise<string | null> {
    const existing = await engine.inspect(NODE_AGENT_CONTAINER_NAME)
    return existing !== null && existing.managed && !existing.composeOwned
        ? existing.image
        : null
}

async function converge(
    engine: NodeAgentEngine,
    image: string,
    env: readonly string[],
    spec: Record<string, unknown>
): Promise<EnsureAgentOutcome> {
    const existing = await engine.inspect(NODE_AGENT_CONTAINER_NAME)
    if (existing !== null && !existing.managed) {
        throw new Error(
            `a container named ${NODE_AGENT_CONTAINER_NAME} exists and is not the platform's mesh agent`
        )
    }
    // Compose declares the agent as a service in the managed stacks: its file is the source of its image and env, and
    // `docker compose up` applies a change. Replacing it here would delete a container compose still tracks (and the
    // next `up` would fail on the name), so the pass adopts what compose started and only makes sure it is running.
    if (existing?.composeOwned === true) {
        if (existing.running) return 'running'
        await engine.start(existing.id)
        return 'started'
    }
    if (existing !== null && matches(existing, image, env)) {
        if (existing.running) return 'running'
        await engine.start(existing.id)
        return 'started'
    }
    if (!(await engine.imageExists(image))) await engine.pull(image)
    if (existing !== null) await engine.remove(existing.id)
    const id = await engine.create(NODE_AGENT_CONTAINER_NAME, spec)
    await engine.start(id)
    return existing === null ? 'created' : 'replaced'
}

/**
 * The variables `nodeAgentContainerEnv` may leave OUT. When one of them is wanted it is compared like any other; when it is
 * not wanted, a container that still carries it is stale (an advertise address that is no longer stamped, a declared
 * address that was cleared) and must be replaced.
 */
const OPTIONAL_ENV_KEYS = [
    'MESH_ADVERTISE_URL',
    'NODE_AGENT_BIND_ADDRESS',
    'MESH_DECLARED_ADDRESSES',
] as const

/**
 * Whether a running container already matches what we would create.
 *
 * ENV COUNTS, not just the image: `MESH_AGENT_DATAPLANE` decides whether the agent creates the kernel interface at
 * all, so an operator who flips it must get a container that actually reflects it. Comparing the image alone would leave
 * the old process running with the old setting — a change that silently does nothing, which is worse than one that fails.
 *
 * What is compared is what WE set, not the container's whole env. An inspected container also carries every variable its
 * IMAGE declares (`PATH`, the runtime's install and cache paths), so comparing lengths or the full list made a container
 * that was created from exactly this spec never match itself, and every supervision pass replaced a healthy agent.
 */
function matches(
    existing: { image: string; env: readonly string[] },
    image: string,
    env: readonly string[]
): boolean {
    if (existing.image !== image) return false
    // Everything we want is there, with the value we want.
    if (!env.every((entry) => existing.env.includes(entry))) return false
    // Nothing we would NOT stamp any more is still there.
    const wanted = new Set(env.map((entry) => entry.split('=', 1)[0]))
    return OPTIONAL_ENV_KEYS.every(
        (key) =>
            wanted.has(key) ||
            !existing.env.some((entry) => entry.startsWith(`${key}=`))
    )
}

/** Interfaces that never carry a peer's traffic: loopback, Docker bridges and veths, and the overlay itself. */
const IGNORED_INTERFACE =
    /^(lo|docker\d*|docker_gwbridge|br-|veth|virbr|vxlan|flannel|cni|cali|tun|tap|wg|deployer-mesh)/

/**
 * The LAN address peers dial, sorted so the choice is stable across boots.
 */
export function primaryLanAddress(
    interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()
): string | null {
    const found: string[] = []
    for (const [name, infos] of Object.entries(interfaces)) {
        if (IGNORED_INTERFACE.test(name)) continue
        for (const info of infos ?? []) {
            if (
                info.family !== 'IPv4' ||
                info.internal ||
                info.address.startsWith('169.254.')
            )
                continue
            found.push(info.address)
        }
    }
    return found.sort((left, right) => left.localeCompare(right))[0] ?? null
}

/**
 * The address peers reach this agent at: its host's LAN IP, or its host name. Never the container id.
 *
 * `NODE_AGENT_ADVERTISE_URL` decides what the CREATING process does, because the address is computed from ITS network
 * interfaces and only means "the host" when that process is on the host network:
 *   - `auto`  leaves `MESH_ADVERTISE_URL` out, so the agent (host network, sees the real interfaces) resolves its own.
 *             This is the right answer when the creator is a bridge-network container: it would otherwise stamp ITS
 *             bridge IP, a different one per creating container, and two creators (fleet, runtime) would then see each
 *             other's container as drifted (`matches` compares the whole env) and replace it every pass, forever.
 *   - a URL   is used as given, the same for every creator.
 *   - unset   keeps the original behaviour (the creator's own LAN address), correct for a host-network creator.
 */
function defaultAdvertiseUrl(): string | null {
    const configured = (process.env.NODE_AGENT_ADVERTISE_URL ?? '').trim()
    if (configured === 'auto') return null
    if (configured !== '') return configured
    return `ws://${primaryLanAddress() ?? hostname()}:${String(NODE_AGENT_PORT)}${NODE_AGENT_WEBSOCKET_PATH}`
}

/** The door image the environment names, or the built-in one when it names none. */
function configuredDoorImage(): string {
    const fromEnv = process.env.DEPLOYER_DOOR_IMAGE ?? ''
    return fromEnv.length > 0 ? fromEnv : DEFAULT_DOOR_IMAGE
}
