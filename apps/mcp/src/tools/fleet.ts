import {
    optionalArray,
    requireArray,
    requireRecord,
    stringOrNull,
} from './shapes'

import type { ToolDefinition } from './types'

/**
 * Fleet nodes are the BFF's `/fleet/overview` read: the fleet service owns the
 * node registry, the engine inventory and the cluster summary, and the BFF
 * names what could not be checked instead of pretending an empty list.
 */
export const fleetNodesTool: ToolDefinition = {
    name: 'fleet.nodes',
    title: 'List fleet nodes',
    description:
        'List the cluster nodes with presence, role, scheduling and capacity facts. Read-only fleet overview.',
    inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(_args, { bff }) {
        const overview = requireRecord(
            await bff.getJson('/fleet/overview'),
            'fleet overview'
        )
        return {
            nodes: requireArray(overview.nodes, 'fleet nodes'),
            cluster: overview.cluster ?? null,
            pendingAdmissions: overview.pendingAdmissions ?? null,
            notChecked: optionalArray(overview.notChecked),
            generatedAt: stringOrNull(overview.generatedAt),
        }
    },
}
