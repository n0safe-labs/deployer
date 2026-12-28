import { McpServer } from '@modelcontextprotocol/server'
import { McpRegistrar } from '@orpc/mcp'
import { createRouterFromClient } from '@orpc/server'

import { agentContract } from '@deployer/agent-contracts'
import { redactSecret, safeMessage } from '@deployer/orpc-utils/client/redact'

import { createAgentClient } from '../client/agent-client'

import { GATEWAY_TOOLS, isGatewayToolPath } from './gateway-tools'
import { registerPrompts } from './prompts'
import { registerResources } from './resources'

import type { FetchLikeCall } from '../client/agent-client'
import type { McpConfig } from '../config/config'
import type { SdkLogger } from '@modelcontextprotocol/server'

export const SERVER_NAME = 'deployer-mcp'
export const SERVER_VERSION = '0.3.0'
export const SERVER_INFO = {
    name: SERVER_NAME,
    version: SERVER_VERSION,
} as const

const SERVER_INSTRUCTIONS =
    'Deployer Agent API gateway. Use deployer.search_capabilities and deployer.describe_capability to discover allowlisted capabilities, then deployer.invoke to call them. Mutating capabilities are two-phase: call deployer.invoke without approve for a plan and planHash, then call it again with approve: true and the same planHash only after the operator confirms. Domain and runtime approval still applies; this server has no approve or reject tool and approval decisions stay in the dashboard. Use the deployer:// resources for read-only snapshots and the prompts for guided workflows.'

export type CreateMcpServerOptions = {
    readonly config: McpConfig
    readonly fetchImpl?: FetchLikeCall
    readonly timeoutMs?: number
}

function formatLogArg(value: unknown): string {
    if (typeof value === 'string') return value
    if (value instanceof Error) return value.message
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    if (value === undefined || value === null) return ''
    try {
        const serialized: unknown = JSON.stringify(value)
        return typeof serialized === 'string' ? serialized : '[unserializable]'
    } catch {
        return '[unserializable]'
    }
}

function createStderrLogger(token: string): SdkLogger {
    const write = (level: 'debug' | 'warn', args: readonly unknown[]): void => {
        const line = args
            .map(formatLogArg)
            .filter((part) => part.length > 0)
            .join(' ')
        const safe = safeMessage(redactSecret(line, token), 1200)
        if (safe === null) return
        process.stderr.write(`deployer-mcp ${level}: ${safe}\n`)
    }
    return {
        debug: (...args: unknown[]) => {
            write('debug', args)
        },
        warn: (...args: unknown[]) => {
            write('warn', args)
        },
    }
}

export async function createMcpServer(
    options: CreateMcpServerOptions
): Promise<McpServer> {
    const { config } = options
    const server = new McpServer(SERVER_INFO, {
        logger: createStderrLogger(config.token),
        instructions: SERVER_INSTRUCTIONS,
    })

    const client = createAgentClient({
        agentApiUrl: config.agentApiUrl,
        token: config.token,
        ...(options.fetchImpl === undefined
            ? {}
            : { fetchImpl: options.fetchImpl }),
        ...(options.timeoutMs === undefined
            ? {}
            : { timeoutMs: options.timeoutMs }),
    })

    const router = createRouterFromClient(agentContract, client)
    const registrar = new McpRegistrar(router, {
        filter: (_contract, path) => isGatewayToolPath(path),
    })
    const registered = await registrar.register(server)
    for (const tool of GATEWAY_TOOLS) {
        const registeredTool = registered.tools[tool.name]
        if (registeredTool === undefined) {
            throw new Error(`MCP gateway tool was not registered: ${tool.name}`)
        }
        registeredTool.update({ annotations: { ...tool.annotations } })
    }

    registerResources(server, client)
    registerPrompts(server, client)
    return server
}
