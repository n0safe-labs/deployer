/**
 * The resources the orchestrator brings up, in dependency order.
 *
 * `setup` is not part of the platform tier: it is the first-run wizard and is
 * released only while the node is unconfigured. The tier below it is ordered so
 * that nothing starts before what it reads:
 *
 *   infrastructure -> stateless services -> BFF (last) -> web
 *
 * The BFF is last because every service it calls must already answer, and it is
 * the public edge: a BFF serving before its services is a 502 with a login page.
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
]

/** The public surface, started after every service it calls. */
export const EDGE: readonly Resource[] = ['bff', 'web']

import type { Phase } from './phase'

/** The phase in which a resource is released. */
export function phaseFor(resource: Resource): Phase {
    if (resource === 'setup') return 'collecting'
    if (INFRASTRUCTURE.includes(resource)) return 'launching'
    if (SERVICES.includes(resource)) return 'ready'
    return 'running'
}
