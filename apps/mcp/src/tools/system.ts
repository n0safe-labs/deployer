import {
    MCP_PROTOCOL_VERSION,
    MCP_SERVER_NAME,
    MCP_SERVER_VERSION,
} from '../server/protocol'

import type { ToolDefinition } from './types'

/**
 * The platform roll-up. `/health/platform` requires a session now: when this
 * server's token is accepted it returns the full roll-up; otherwise this tool
 * falls back to the public `/health/status` answer.
 */
export const deployerHealthTool: ToolDefinition = {
    name: 'deployer.health',
    title: 'Check platform health',
    description:
        'Read the full platform health roll-up when the configured token is accepted; otherwise fall back to the public platform status.',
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
        try {
            return await bff.getJson('/health/platform')
        } catch {
            return bff.getJson('/health/status')
        }
    },
}

/**
 * Local facts only: no upstream call, so a client can check what it launched and
 * which origin it was pointed at without a token in the URL.
 */
export const deployerVersionTool: ToolDefinition = {
    name: 'deployer.version',
    title: 'Show MCP server version',
    description:
        'Report the MCP server version, implemented protocol revision and configured BFF origin (no token).',
    inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    handler(_args, { config }) {
        return Promise.resolve({
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
            protocolVersion: MCP_PROTOCOL_VERSION,
            apiUrl: publicApiUrl(config.apiUrl),
            projectId: config.projectId ?? null,
        })
    },
}

function publicApiUrl(apiUrl: string): string {
    const url = new URL(apiUrl)
    const path = url.pathname === '/' ? '' : url.pathname
    return `${url.origin}${path}`
}
