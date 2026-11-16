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
