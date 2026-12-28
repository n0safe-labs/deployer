/**
 * The services the API surface is split into, and where each one answers.
 *
 * A service's NAME is also its ADDRESS in the composed `appContract` — the BFF
 * mounts one router per namespace and forwards `/project/...` to the service
 * named `project`. Keeping one identifier for both is what removes the routing
 * table: there is nothing to keep in sync, because there is only one value.
 *
 * `defaultPort` is the in-container port, and it is the ONLY source: the
 * orchestrator schedules the service on it and the BFF dials it. There is no
 * per-deployment override to drift from the catalog.
 *
 * The catalog lives here, in `@deployer/env`, because BOTH readers need it and
 * neither may own it: the API tier binds and dials these addresses, and
 * `apps/setup` (which does not depend on the tier's shared package) schedules
 * the very same names and ports. This package is the lowest common dependency.
 */
export const API_SERVICES = {
    orchestrator: {
        defaultPort: 3100,
        description:
            'Boot authority: decides setup vs tier, owns the phase and gates every app.',
    },
    health: {
        defaultPort: 3101,
        description:
            'Liveness/readiness probes and the platform supervisor roll-up.',
    },
    identity: {
        defaultPort: 3102,
        description: 'Users, permissions, analytics and push notifications.',
    },
    project: {
        defaultPort: 3103,
        description: 'Projects, services and domains.',
    },
    fleet: {
        defaultPort: 3104,
        description:
            'Cluster, fleet nodes, providers, reachability and the platform surface.',
    },
    runtime: {
        defaultPort: 3105,
        description: 'Docker, deployments and build/runtime runners.',
    },
    'node-agent': {
        defaultPort: 3106,
        description:
            'One per node: the service directory, pooled links, locality routing and redirects.',
    },
    jobs: {
        defaultPort: 3107,
        description:
            'Platform-owned durable job queue, schedules and dead letters.',
    },
    agent: {
        defaultPort: 3114,
        description:
            'Agent API: allowlisted capability discovery, invocation and cross-service workflows for LLM agents and the MCP server.',
    },
} as const

/** The name of a service (also its contract namespace / bus address). */
export type ApiServiceName = keyof typeof API_SERVICES

/** Every service name, in declaration order. */
export const API_SERVICE_NAMES = Object.keys(API_SERVICES) as ApiServiceName[]

/**
 * The port a service binds.
 *
 * A service's address is its catalog entry. `API_SERVICE_PORTS` used to let an
 * operator re-map it through env, which meant the scheduler and the BFF could
 * disagree about where a service listens — the exact drift this catalog exists
 * to remove.
 */
export function apiServicePort(name: ApiServiceName): number {
    return API_SERVICES[name].defaultPort
}

/**
 * Where the BFF reaches a service: its compose/swarm SERVICE NAME and the
 * catalog port (`http://svc-project:3103`).
 */
export function apiServiceUrl(name: ApiServiceName): string {
    return `http://svc-${name}:${String(apiServicePort(name))}`
}

/**
 * The swarm/compose service name for an app — `svc-<name>`, plus `-<prefix>`
 * when the deployment has a tenant prefix.
 *
 * This is the naming rule `apiServiceUrl()` depends on: the BFF dials
 * `http://svc-<name>:<port>`, so whatever schedules the app MUST register
 * exactly that name, or the two sides disagree and every call is `ENOTFOUND`.
 *
 * `name` is a plain string, not `ApiServiceName`, because the BFF itself
 * (`svc-bff`) is scheduled by the same rule but is not part of the composed
 * contract, so it is not in `API_SERVICES`.
 */
export function apiServiceName(name: string, prefix?: string | null): string {
    return prefix === undefined || prefix === null || prefix === ''
        ? `svc-${name}`
        : `svc-${name}-${prefix}`
}

/**
 * The worker scopes the platform runs. Each scope is a standalone worker app,
 * package and image (never a base tier image in worker role).
 */
export const WORKER_SCOPES = [
    'execution',
    'delivery',
    'maintenance',
    'reconciliation',
] as const

export type WorkerScopeName = (typeof WORKER_SCOPES)[number]

/**
 * The per-scope worker services. Each worker owns its own package and image;
 * `imageKey` names its release manifest key and `imageEnv` the Compose image
 * variable the orchestrator reads.
 */
export const WORKER_SERVICES = {
    'execution-worker': {
        defaultPort: 3108,
        scope: 'execution',
        packageName: '@deployer/worker-execution',
        imageKey: 'workerExecution',
        imageEnv: 'DEPLOYER_WORKER_EXECUTION_IMAGE',
        versionEnv: 'DEPLOYER_WORKER_EXECUTION_VERSION',
        description:
            'Execution worker: runtime and engine queue jobs.',
    },
    'delivery-worker': {
        defaultPort: 3109,
        scope: 'delivery',
        packageName: '@deployer/worker-delivery',
        imageKey: 'workerDelivery',
        imageEnv: 'DEPLOYER_WORKER_DELIVERY_IMAGE',
        versionEnv: 'DEPLOYER_WORKER_DELIVERY_VERSION',
        description: 'Delivery worker: user-facing delivery jobs.',
    },
    'maintenance-worker': {
        defaultPort: 3110,
        scope: 'maintenance',
        packageName: '@deployer/worker-maintenance',
        imageKey: 'workerMaintenance',
        imageEnv: 'DEPLOYER_WORKER_MAINTENANCE_IMAGE',
        versionEnv: 'DEPLOYER_WORKER_MAINTENANCE_VERSION',
        description:
            'Maintenance worker: platform maintenance, health and backup jobs.',
    },
    'reconciliation-worker': {
        defaultPort: 3111,
        scope: 'reconciliation',
        packageName: '@deployer/worker-reconciliation',
        imageKey: 'workerReconciliation',
        imageEnv: 'DEPLOYER_WORKER_RECONCILIATION_IMAGE',
        versionEnv: 'DEPLOYER_WORKER_RECONCILIATION_VERSION',
        description:
            'Reconciliation worker: fleet, node and ingress reconciliation.',
    },
} as const

export type WorkerServiceName = keyof typeof WORKER_SERVICES

/** The port the worker for a scope binds. */
export function workerServicePort(scope: WorkerScopeName): number {
    const entry = Object.values(WORKER_SERVICES).find(
        (service) => service.scope === scope
    )
    if (entry === undefined) {
        throw new Error(`Unknown worker scope '${scope}'`)
    }
    return entry.defaultPort
}

/** The swarm/compose service name for a scope's worker (`svc-<scope>-worker[-prefix]`). */
export function workerServiceName(
    scope: WorkerScopeName,
    prefix?: string | null
): string {
    return apiServiceName(`${scope}-worker`, prefix)
}
