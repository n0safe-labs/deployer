import { BffClient } from './bff-client'
import { describeBffError, BffError } from './errors'
import { PlanStore } from './plans'
import {
    MCP_PROTOCOL_VERSION,
    MCP_SERVER_NAME,
    MCP_SERVER_VERSION,
    SUPPORTED_PROTOCOL_VERSIONS,
} from './protocol'
import { tools, toolsByName } from './tools/index'
import { ToolExecutionError, ToolInputError } from './tools/types'
import { validateArguments } from './validate'

import type { FetchLike } from './bff-client'
import type { McpConfig } from './config'

type JsonRpcId = string | number | null

type JsonRpcSuccess = {
    readonly jsonrpc: '2.0'
    readonly id: JsonRpcId
    readonly result: unknown
}

type JsonRpcFailure = {
    readonly jsonrpc: '2.0'
    readonly id: JsonRpcId
    readonly error: {
        readonly code: number
        readonly message: string
        readonly data?: unknown
    }
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const TOOL_ANNOTATIONS = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
} as const

export type McpServerOptions = {
    readonly config: McpConfig
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
    /** How long a write plan may be executed. Defaults to five minutes. */
    readonly planTtlMs?: number
    /** Injectable clock, so expiry is testable without sleeping. */
    readonly now?: () => number
}

/**
 * The JSON-RPC surface: initialize, ping, tools/list and tools/call. This is the
 * subset of MCP the tool server needs, and nothing else is advertised in the
 * capabilities. Write plans live in this instance's memory only.
 */
export class McpServer {
    private readonly context: {
        readonly config: McpConfig
        readonly bff: BffClient
        readonly plans: PlanStore
    }
    private initialized = false

    constructor(options: McpServerOptions) {
        this.context = {
            config: options.config,
            plans: new PlanStore({
                ...(options.planTtlMs === undefined
                    ? {}
                    : { ttlMs: options.planTtlMs }),
                ...(options.now === undefined ? {} : { now: options.now }),
            }),
            bff: new BffClient({
                apiUrl: options.config.apiUrl,
                token: options.config.token,
                ...(options.fetchImpl === undefined
                    ? {}
                    : { fetchImpl: options.fetchImpl }),
                ...(options.timeoutMs === undefined
                    ? {}
                    : { timeoutMs: options.timeoutMs }),
            }),
        }
    }

    async handle(
        message: unknown
    ): Promise<JsonRpcResponse | readonly JsonRpcResponse[] | null> {
        if (Array.isArray(message)) {
            if (message.length === 0) {
                return failure(null, INVALID_REQUEST, 'Invalid Request')
            }
            const responses = await Promise.all(
                message.map((item) => this.handleOne(item))
            )
            const answered = responses.filter(
                (response): response is JsonRpcResponse => response !== null
            )
            return answered.length === 0 ? null : answered
        }
        return this.handleOne(message)
    }

    async handleLine(line: string): Promise<string | null> {
        const trimmed = line.trim()
        if (trimmed.length === 0) return null
        let parsed: unknown
        try {
            parsed = JSON.parse(trimmed) as unknown
        } catch {
            return JSON.stringify(failure(null, PARSE_ERROR, 'Parse error'))
        }
        const response = await this.handle(parsed)
        return response === null ? null : JSON.stringify(response)
    }

    private async handleOne(message: unknown): Promise<JsonRpcResponse | null> {
        if (!isRecord(message)) {
            return failure(null, INVALID_REQUEST, 'Invalid Request')
        }
        if (message.jsonrpc !== '2.0') {
            return failure(null, INVALID_REQUEST, 'Invalid Request')
        }
        if (typeof message.method !== 'string' || message.method.length === 0) {
            return failure(null, INVALID_REQUEST, 'Invalid Request')
        }

        const method = message.method
        const hasId = 'id' in message
        if (hasId && !isValidId(message.id)) {
            return failure(null, INVALID_REQUEST, 'Invalid Request')
        }
        const id: JsonRpcId = hasId ? (message.id as JsonRpcId) : null

        if (!hasId) {
            if (method === 'notifications/initialized') {
                this.initialized = true
            }
            // Notifications never get a response, including unknown ones.
            return null
        }

        if (!this.initialized && method !== 'initialize' && method !== 'ping') {
            return failure(
                id,
                INVALID_REQUEST,
                'Server not initialized: send initialize first.'
            )
        }

        switch (method) {
            case 'initialize':
                return this.initialize(id, message.params)
            case 'ping':
                return success(id, {})
            case 'tools/list':
                return success(id, { tools: toolDefinitions() })
            case 'tools/call':
                return this.callTool(id, message.params)
            default:
                return failure(
                    id,
                    METHOD_NOT_FOUND,
                    `Method not found: ${method.slice(0, 64)}`
                )
        }
    }

    private initialize(id: JsonRpcId, params: unknown): JsonRpcResponse {
        const record = isRecord(params) ? params : null
        const requested =
            record !== null && typeof record.protocolVersion === 'string'
                ? record.protocolVersion
                : null
        if (requested === null) {
            return failure(
                id,
                INVALID_PARAMS,
                'initialize requires params.protocolVersion.'
            )
        }
        this.initialized = true
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : MCP_PROTOCOL_VERSION
        return success(id, {
            protocolVersion,
            capabilities: {
                tools: {
                    listChanged: false,
                },
            },
            serverInfo: {
                name: MCP_SERVER_NAME,
                title: 'Deployer MCP',
                version: MCP_SERVER_VERSION,
            },
            instructions:
                'Access the Deployer platform through the BFF. Read tools never change anything. deployments.trigger, deployments.rollback and deployments.scale are two-phase: call without approve for a plan, then call again with approve: true and the same planHash to execute exactly that action. The BFF and runtime still enforce access and production approval.',
        })
    }

    private async callTool(
        id: JsonRpcId,
        params: unknown
    ): Promise<JsonRpcResponse> {
        if (!isRecord(params)) {
            return failure(id, INVALID_PARAMS, 'tools/call requires params.')
        }
        const name = params.name
        if (typeof name !== 'string' || name.length === 0) {
            return failure(
                id,
                INVALID_PARAMS,
                'tools/call requires a non-empty params.name.'
            )
        }
        const tool = toolsByName.get(name)
        if (tool === undefined) {
            return failure(
                id,
                INVALID_PARAMS,
                `Unknown tool: ${name.slice(0, 128)}`
            )
        }

        const rawArguments = params.arguments ?? {}
        if (!isRecord(rawArguments)) {
            return failure(
                id,
                INVALID_PARAMS,
                `Invalid arguments for tool ${name}: arguments must be an object.`
            )
        }
        const errors = validateArguments(tool.inputSchema, rawArguments)
        if (errors.length > 0) {
            const shown = errors.slice(0, 5).join(' ')
            const more =
                errors.length > 5 ? ` (+${String(errors.length - 5)} more)` : ''
            return failure(
                id,
                INVALID_PARAMS,
                `Invalid arguments for tool ${name}: ${shown}${more}`,
                { tool: name, errors }
            )
        }

        try {
            const result = await tool.handler(rawArguments, this.context)
            const structured = isRecord(result) ? result : { value: result }
            return success(id, {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify(structured, null, 2),
                    },
                ],
                structuredContent: structured,
                isError: false,
            })
        } catch (error) {
            return success(id, {
                content: [
                    {
                        type: 'text',
                        text: toolErrorMessage(error),
                    },
                ],
                isError: true,
            })
        }
    }
}

function toolDefinitions(): readonly unknown[] {
    return tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
            ...TOOL_ANNOTATIONS,
            ...tool.annotations,
        },
    }))
}

function toolErrorMessage(error: unknown): string {
    if (error instanceof BffError) return describeBffError(error)
    if (error instanceof ToolInputError) return error.message
    if (error instanceof ToolExecutionError) return error.message
    return 'The tool failed unexpectedly.'
}

function success(id: JsonRpcId, result: unknown): JsonRpcSuccess {
    return { jsonrpc: '2.0', id, result }
}

function failure(
    id: JsonRpcId,
    code: number,
    message: string,
    data?: unknown
): JsonRpcFailure {
    return {
        jsonrpc: '2.0',
        id,
        error: {
            code,
            message,
            ...(data === undefined ? {} : { data }),
        },
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidId(value: unknown): value is JsonRpcId {
    return (
        value === null ||
        typeof value === 'string' ||
        (typeof value === 'number' && Number.isFinite(value))
    )
}
