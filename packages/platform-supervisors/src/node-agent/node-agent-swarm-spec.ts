/**
 * The node's mesh agent as a swarm GLOBAL service — one task per node, opt-in (`NODE_AGENT_SWARM_MODE`).
 *
 * The DEFAULT stays the host container (`ensureNodeAgentContainer`): the agent must exist BEFORE Swarm, which
 * advertises the address it creates. This spec exists for the deployments that want the swarm to own the task
 * lifecycle (restart, reschedule, a health state the engine reports) and can accept that ordering.
 *
 * The two are mutually exclusive: one owner of the run volume's socket and of the host's `deployer-mesh`
 * interface. `makeNodeAgentSwarmSupervisor` stops the platform-managed host container before the task starts and
 * removes it only once this node's task runs.
 */
import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    NODE_AGENT_ADMIN_RUN_DIR,
    NODE_AGENT_ADMIN_VOLUME,
    NODE_AGENT_CONTAINER_NAME,
    NODE_AGENT_DATA_DIR,
    NODE_AGENT_DATA_VOLUME,
    NODE_AGENT_DOCKER_SOCKET,
    NODE_AGENT_HEALTHCHECK_INTERVAL_MS,
    NODE_AGENT_HEALTHCHECK_RETRIES,
    NODE_AGENT_HEALTHCHECK_START_PERIOD_MS,
    NODE_AGENT_HEALTHCHECK_TIMEOUT_MS,
    NODE_AGENT_MEMORY_BYTES,
    NODE_AGENT_NANO_CPUS,
    NODE_AGENT_PIDS_LIMIT,
    NODE_AGENT_ROLE,
    NODE_AGENT_ROLE_LABEL,
    NODE_AGENT_RUN_DIR,
    NODE_AGENT_RUN_VOLUME,
    NODE_AGENT_RUNTIME_DIR,
    NODE_AGENT_RUNTIME_VOLUME,
    NODE_AGENT_SECRETS_DIR,
    NODE_AGENT_SECRETS_VOLUME,
    NODE_AGENT_TMPFS_DIR,
    NODE_AGENT_TMPFS_MODE,
    NODE_AGENT_TMPFS_SIZE_BYTES,
    NODE_AGENT_USER,
    dockerSocketGroupId,
    nodeAgentCapabilitiesAdd,
    nodeAgentContainerEnv,
    nodeAgentHealthcheck,
    PROJECTION_APP_NAMES,
    projectionAppSecretsDir,
    projectionAppSecretsVolume,
} from '@deployer/node-agent-container'

/** The swarm service's name: not the container's, so `docker ps` and `docker service ls` never read alike. */
export const NODE_AGENT_SWARM_SERVICE_NAME = `${NODE_AGENT_CONTAINER_NAME}-swarm`

/** `deployer-node-agent-swarm[-<prefix>]`, like every other platform service name. */
export function nodeAgentSwarmServiceName(prefix: string | undefined): string {
    return prefix === undefined || prefix === ''
        ? NODE_AGENT_SWARM_SERVICE_NAME
        : `${NODE_AGENT_SWARM_SERVICE_NAME}-${prefix}`
}

export type NodeAgentSwarmSpecOptions = {
    readonly name: string
    readonly image: string
    /**
     * Where peers reach this node's agent. OMITTED for a GLOBAL service on purpose: every node's task receives this
     * one env block, so an address resolved by the reconciler would be baked into every task. Left out, the agent
     * resolves its own LAN address at task start.
     *
     * `MESH_DECLARED_ADDRESSES` (NET-057) is likewise NOT an option here: the operator's public address is per node,
     * and one env block reaches them all. A swarm-mode node therefore advertises its LAN/STUN candidates until the
     * declaration becomes a per-node setting.
     */
    readonly advertiseUrl?: string | undefined
    readonly wireguard?: boolean | undefined
    readonly port?: number | undefined
    /** The Docker socket's group, so a non-root task can open it. Defaults to the socket inode's gid, as the container does. */
    readonly dockerSocketGid?: number | undefined
}

/**
 * The desired GLOBAL spec. Env comes from `nodeAgentContainerEnv`, so the two shapes cannot drift into two
 * different agents; the run and data VOLUMES (not host paths) are what make the task's socket the same one the
 * deployment mounts, and what carry the agent's identity across the switch from the host container.
 */
export function nodeAgentSwarmSpec(
    options: NodeAgentSwarmSpecOptions
): SwarmServiceSpecInput {
    const socketGid = options.dockerSocketGid ?? dockerSocketGroupId()
    return {
        name: options.name,
        image: options.image,
        mode: 'global',
        replicas: 1,
        env: nodeAgentContainerEnv({
            // `null`, not `undefined`: the host container resolves its own address because it IS created on its node,
            // while this one spec is applied to every node in the swarm. See `NodeAgentSwarmSpecOptions.advertiseUrl`.
            advertiseUrl: options.advertiseUrl ?? null,
            wireguard: options.wireguard,
            port: options.port,
            // The task's build, so a swarm member reports the same version a host-container rollout compares.
            version: options.image,
        }),
        command: [],
        args: [],
        labels: {
            [NODE_AGENT_ROLE_LABEL]: NODE_AGENT_ROLE,
            'deployer.managed': 'true',
        },
        containerLabels: {},
        mounts: [
            {
                type: 'volume',
                source: NODE_AGENT_DATA_VOLUME,
                target: NODE_AGENT_DATA_DIR,
                readOnly: false,
            },
            {
                type: 'volume',
                source: NODE_AGENT_SECRETS_VOLUME,
                target: NODE_AGENT_SECRETS_DIR,
                readOnly: false,
            },
            ...PROJECTION_APP_NAMES.map((app) => ({
                type: 'volume' as const,
                source: projectionAppSecretsVolume(app),
                target: projectionAppSecretsDir(app),
                readOnly: false,
            })),
            {
                type: 'volume',
                source: NODE_AGENT_RUN_VOLUME,
                target: NODE_AGENT_RUN_DIR,
                readOnly: false,
            },
            {
                type: 'volume',
                source: NODE_AGENT_ADMIN_VOLUME,
                target: NODE_AGENT_ADMIN_RUN_DIR,
                readOnly: false,
            },
            {
                type: 'volume',
                source: NODE_AGENT_RUNTIME_VOLUME,
                target: NODE_AGENT_RUNTIME_DIR,
                readOnly: false,
            },
            {
                type: 'bind',
                source: NODE_AGENT_DOCKER_SOCKET,
                target: NODE_AGENT_DOCKER_SOCKET,
                readOnly: false,
            },
            // The read-only rootfs keeps exactly one writable non-volume path: the same tmpfs the host shape mounts.
            {
                type: 'tmpfs',
                source: '',
                target: NODE_AGENT_TMPFS_DIR,
                readOnly: false,
                tmpfs: {
                    sizeBytes: NODE_AGENT_TMPFS_SIZE_BYTES,
                    mode: NODE_AGENT_TMPFS_MODE,
                },
            },
        ],
        placementPreferences: [],
        placementConstraints: [],
        // Ceilings per dimension, same defaults as the host container: memory, CPU, processes.
        resourcesLimits: {
            nanoCpus: NODE_AGENT_NANO_CPUS,
            memoryBytes: NODE_AGENT_MEMORY_BYTES,
            pids: NODE_AGENT_PIDS_LIMIT,
        },
        resourcesReservations: {},
        // Host networking: the interface must be the HOST's, because Swarm advertises it and the doors bind it.
        networks: [{ target: 'host', aliases: [] }],
        // Same hardening as the host shape: not root, `ALL` dropped first, then only what the agent uses.
        user: NODE_AGENT_USER,
        ...(socketGid === undefined ? {} : { groups: [String(socketGid)] }),
        readOnlyRootfs: true,
        capabilitiesDrop: ['ALL'],
        capabilitiesAdd: nodeAgentCapabilitiesAdd(options),
        // LIVENESS of THE TASK, not of the mesh: `/health` answers from the moment the port is bound, so a node whose
        // WireGuard or a peer is down is still healthy here (it must keep serving its own services). The engine needs a
        // health state at all because the update is start-first: a task that starts but cannot serve has to be replaced
        // by a rollback instead of silently keeping the slot.
        healthcheck: {
            test: nodeAgentHealthcheck(),
            intervalMs: NODE_AGENT_HEALTHCHECK_INTERVAL_MS,
            timeoutMs: NODE_AGENT_HEALTHCHECK_TIMEOUT_MS,
            retries: NODE_AGENT_HEALTHCHECK_RETRIES,
            startPeriodMs: NODE_AGENT_HEALTHCHECK_START_PERIOD_MS,
        },
        // start-first + rollback, as F-17 requires: an update starts the new task before stopping the old one, and the
        // engine restores the previous task when the new one does not come up — a failing image never leaves the node
        // without an agent. CEILING: the agent binds the node's port in the host namespace, so an IMAGE update's new
        // task cannot bind while the predecessor runs and the engine rolls that update back. A real upgrade of a
        // swarm-mode agent therefore still needs a drain/release step (the rollout service owns the host-container
        // path); the point here is that a bad image fails loudly instead of deleting the working task.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'start-first',
            failureAction: 'rollback',
        },
        stopGracePeriodSeconds: 10,
        endpointPorts: [],
        endpointMode: 'dnsrr',
    }
}
