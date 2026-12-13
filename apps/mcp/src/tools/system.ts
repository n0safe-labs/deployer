import {
    MCP_PROTOCOL_VERSION,
    MCP_SERVER_NAME,
    MCP_SERVER_VERSION,
} from '../server/protocol'

import type { ToolDefinition } from './types'

/**
 * The platform roll-up. The BFF's `/health/platform` is public by design (a
 * readiness probe has no session), but this server still presents its token so
 * one configuration works for every tool.
 */
export const deployerHealthTool: ToolDefinition = {
    name: 'deployer.health',
    title: 'Check platform health',
    description:
        'Read the platform health roll-up: state, services, ingress, engine and artifacts.',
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
        return bff.getJson('/health/platform')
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
