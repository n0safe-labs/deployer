import type { ToolAnnotations } from '@modelcontextprotocol/server'

export type GatewayToolName =
    | 'deployer.search_capabilities'
    | 'deployer.describe_capability'
    | 'deployer.invoke'

export type GatewayToolDefinition = {
    readonly name: GatewayToolName
    readonly title: string
    readonly description: string
    readonly annotations: ToolAnnotations
}

/**
 * The only MCP tools this server advertises. The gateway is narrow on purpose:
 * workflows and domain tools stay behind the Agent API's capability registry.
 * Descriptions mirror the Agent API contract.
 */
export const GATEWAY_TOOLS: readonly GatewayToolDefinition[] = [
    {
        name: 'deployer.search_capabilities',
        title: 'Search Deployer agent capabilities',
        description:
            'Search the allowlisted Deployer capability catalogue by query, domain, category or keywords. Returns stable capability ids and concise descriptions; use capabilities.describe to inspect the full input schema before invoking.',
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
    },
    {
        name: 'deployer.describe_capability',
        title: 'Describe one Deployer agent capability',
        description:
            'Return the complete definition of one allowlisted Deployer capability: description, input and output JSON schemas, required permissions, risk, side effects, constraints and confirmation policy.',
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
    },
    {
        name: 'deployer.invoke',
        title: 'Invoke one Deployer agent capability',
        description:
            'Invoke one allowlisted Deployer capability with validated arguments. Read capabilities return a structured result. Mutating and destructive capabilities are two-phase: call without approve to receive a plan and planHash, then call again with approve: true and the same planHash to execute exactly that plan. The Agent API validates arguments server-side and domain services still enforce their own authorization and approval policies.',
        annotations: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: false,
        },
    },
]

export function isGatewayToolPath(path: readonly string[]): boolean {
    if (path.length !== 2 || path[0] !== 'capabilities') return false
    return (
        path[1] === 'search' || path[1] === 'describe' || path[1] === 'invoke'
    )
}
