/**
 * The resources the orchestrator brings up, in dependency order.
 *
 * `setup` is not part of the platform tier: it is the first-run wizard and is
 * released only while the node is unconfigured. The tier below it is ordered so
 * that nothing starts before what it reads:
 *
 *   infrastructure -> stateless services + BFF -> web
 *
 * The BFF is released WITH the services, not after them: it is the process that
 * applies the global migrations on `/setup/trigger`, and the services cannot pass
 * preflight on a cold database until those migrations exist. Its own preflight
 * still refuses readiness until the schema lands, so it cannot serve early.
 */
export const RESOURCES = [
    'setup',
    'postgres',
    'redis',
    'traefik',
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'jobs',
    'agent',
    'bff',
    'web',
] as const

export type Resource = (typeof RESOURCES)[number]

/** Infrastructure the orchestrator owns before any service. */
export const INFRASTRUCTURE: readonly Resource[] = [
    'postgres',
    'redis',
    'traefik',
]

/** Stateless services, in the order the BFF expects them. */
export const SERVICES: readonly Resource[] = [
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'jobs',
    'agent',
]

/** The public surface, started after every service it calls. */
export const EDGE: readonly Resource[] = ['bff', 'web']

import type { Phase } from './phase/phase'

/** The phase in which a resource is released. */
export function phaseFor(resource: Resource): Phase {
    if (resource === 'setup') return 'collecting'
    if (INFRASTRUCTURE.includes(resource)) return 'launching'
    // Provisioning the schema is a service (see the header): same phase as them.
    if (resource === 'bff' || SERVICES.includes(resource)) return 'ready'
    return 'running'
}
