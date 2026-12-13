import type { ProjectTopologyState } from './seed'

/**
 * Keeping the topology across a reload.
 *
 * The project API cannot hold components, providers, builders, runners, ports or links yet, so the
 * dashboard keeps them in its own store. That store used to live in memory only, which meant a
 * reload quietly re-seeded every service from its bare API row and lost everything the form had
 * collected. Until the backend stores the model, it is saved per project in the browser and read
 * back before the first sync. The shape check is deliberately strict: a record written by an older
 * version of the model is dropped, never half-trusted.
 */

export const TOPOLOGY_STORAGE_VERSION = 1

export function storageKey(projectId: string): string {
    return `deployer:topology:v${String(TOPOLOGY_STORAGE_VERSION)}:${projectId}`
}

export function serializeTopology(state: ProjectTopologyState): string {
    return JSON.stringify({ version: TOPOLOGY_STORAGE_VERSION, state })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The saved state for this project, or null when there is none or it cannot be trusted. */
export function parseTopology(
    text: string | null,
    projectId: string
): ProjectTopologyState | null {
    if (text === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(text)
    } catch {
        return null
    }
    if (
        !isRecord(parsed) ||
        parsed.version !== TOPOLOGY_STORAGE_VERSION ||
        !isRecord(parsed.state)
    )
        return null
    const state = parsed.state
    if (state.projectId !== projectId) return null
    const lists = [
        'services',
        'bindings',
        'entrypoints',
        'routers',
        'middlewares',
        'loadBalancers',
        'toolInstalls',
        'customTools',
    ]
    if (
        !lists.every((key) => Array.isArray(state[key])) ||
        !isRecord(state.network)
    )
        return null
    const services = state.services as unknown[]
    const wellFormed = services.every(
        (service) =>
            isRecord(service) &&
            typeof service.serviceId === 'string' &&
            Array.isArray(service.components) &&
            Array.isArray(service.processes) &&
            Array.isArray(service.ports)
    )
    return wellFormed ? (state as unknown as ProjectTopologyState) : null
}
