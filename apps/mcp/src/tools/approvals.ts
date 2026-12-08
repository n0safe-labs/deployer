import { requireArray, requireRecord, stringOrNull } from './shapes'

import type { ToolDefinition } from './types'

/**
 * Pending approvals are read-only here by design: the decision itself stays in
 * the dashboard, where the operator's own identity and step-up proof back it.
 * The MCP token is process-wide, so it cannot supply that per-human assurance.
 */
export const approvalsListTool: ToolDefinition = {
    name: 'approvals.list',
    title: 'List pending release approvals',
    description:
        'Read the releases waiting for an approval decision. This tool never approves or rejects: those decisions require the operator’s own identity and stay in the dashboard.',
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
    async handler(_args, { sdk }) {
        const page = requireRecord(
            await sdk.releases.approvals({}),
            'release approvals'
        )
        return {
            approvals: requireArray(page.items, 'release approvals'),
            notChecked: Array.isArray(page.notChecked) ? page.notChecked : [],
            generatedAt: stringOrNull(page.generatedAt),
        }
    },
}
