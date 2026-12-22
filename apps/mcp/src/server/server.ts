import { isRecord } from '@n0safe-labs/type-guards'

import { DeployerClient, isDeployerError } from '@deployer/sdk'


import { BffClient } from '../client/bff-client'
import { describeBffError, BffError } from '../lib/errors'
import { PlanStore } from '../lib/plans'
import { validateArguments } from '../lib/validate'
import { tools, toolsByName } from '../tools/index'
import { ToolExecutionError, ToolInputError } from '../tools/types'

import {
    MCP_PROTOCOL_VERSION,
    MCP_SERVER_NAME,
    MCP_SERVER_VERSION,
    SUPPORTED_PROTOCOL_VERSIONS,
} from './protocol'
import {
    matchTemplate,
    prompts,
    promptsByName,
    resources,
    resourceTemplates,
} from './resources'

import type { FetchLike } from '../client/bff-client'
import type { McpConfig } from '../config/config'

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
        readonly sdk: DeployerClient
        readonly plans: PlanStore
    }
    private initialized = false

    constructor(options: McpServerOptions) {
        const fetchImpl = options.fetchImpl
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
            sdk: new DeployerClient({
                baseUrl: options.config.apiUrl,
                token: options.config.token,
                // The SDK owns the token; this wrapper only adds the MCP
                // transport's cross-origin redirect refusal.
                fetch: async (input, init) =>
                    (
                        fetchImpl ??
                        ((url, requestInit) => fetch(url, requestInit))
                    )(input, {
                        ...init,
                        redirect: 'error',
                    }),
                headers: { 'user-agent': 'deployer-mcp/0.3.0' },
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
            case 'resources/list':
                return success(id, { resources: resourceList() })
            case 'resources/templates/list':
                return success(id, {
                    resourceTemplates: resourceTemplateList(),
                })
            case 'resources/read':
                return this.readResource(id, message.params)
            case 'prompts/list':
                return success(id, { prompts: promptList() })
            case 'prompts/get':
                return this.getPrompt(id, message.params)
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
                resources: {
                    listChanged: false,
                    subscribe: false,
                },
                prompts: {
                    listChanged: false,
                },
            },
            serverInfo: {
                name: MCP_SERVER_NAME,
                title: 'Deployer MCP',
                version: MCP_SERVER_VERSION,
            },
            instructions:
                'Access the Deployer platform through the BFF. Read tools never change anything. Deployment, release-set and runtime POST/DELETE writes are two-phase AND need action-bound approval: call without approve for a plan, which asks the BFF to create a pending approval request and returns a planHash plus the exact approval binding; a different human must approve that exact action with their passkey in the dashboard. Only after they approve, call again with approve: true and the same planHash to consume the approval and execute once. approve: true alone never writes. Approval decisions are not exposed here: the MCP server has no approve/decide tool. The BFF and runtime still enforce access and production approval. Use the deployer:// resources for read-only snapshots and the prompts for guided workflows.',
        })
    }

    private async readResource(
        id: JsonRpcId,
        params: unknown
    ): Promise<JsonRpcResponse> {
        if (!isRecord(params) || typeof params.uri !== 'string') {
            return failure(id, INVALID_PARAMS, 'resources/read requires a uri.')
        }
        const uri = params.uri
        const resource = resources.find((candidate) => candidate.uri === uri)
        if (resource !== undefined) {
            try {
                const value = await resource.read(this.context)
                return success(id, {
                    contents: [
                        {
                            uri,
                            mimeType: resource.mimeType,
                            text:
                                typeof value === 'string'
                                    ? value
                                    : JSON.stringify(value, null, 2),
                        },
                    ],
                })
            } catch (error) {
                return failure(id, INVALID_PARAMS, toolErrorMessage(error))
            }
        }

        for (const template of resourceTemplates) {
            const matched = matchTemplate(uri, template)
            if (matched === null) continue
            try {
                const value = await template.read(this.context, matched)
                return success(id, {
                    contents: [
                        {
                            uri,
                            mimeType: template.mimeType,
                            text: JSON.stringify(value, null, 2),
                        },
                    ],
                })
            } catch (error) {
                return failure(id, INVALID_PARAMS, toolErrorMessage(error))
            }
        }

        return failure(
            id,
            INVALID_PARAMS,
            `Unknown resource: ${uri.slice(0, 256)}`
        )
    }

    private async getPrompt(
        id: JsonRpcId,
        params: unknown
    ): Promise<JsonRpcResponse> {
        if (!isRecord(params) || typeof params.name !== 'string') {
            return failure(id, INVALID_PARAMS, 'prompts/get requires a name.')
        }
        const prompt = promptsByName.get(params.name)
        if (prompt === undefined) {
            return failure(
                id,
                INVALID_PARAMS,
                `Unknown prompt: ${params.name.slice(0, 128)}`
            )
        }
        const rawArguments = isRecord(params.arguments) ? params.arguments : {}
        const args: Record<string, string> = {}
        for (const [key, value] of Object.entries(rawArguments)) {
            if (typeof value === 'string') args[key] = value
        }
        try {
            const text = await prompt.build(args, this.context)
            return success(id, {
                description: prompt.description,
                messages: [
                    {
                        role: 'user',
                        content: { type: 'text', text },
                    },
                ],
            })
        } catch (error) {
            return failure(id, INVALID_PARAMS, toolErrorMessage(error))
        }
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

function resourceList(): readonly unknown[] {
    return resources.map((resource) => ({
        uri: resource.uri,
        name: resource.name,
        title: resource.title,
        description: resource.description,
        mimeType: resource.mimeType,
    }))
}

function resourceTemplateList(): readonly unknown[] {
    return resourceTemplates.map((template) => ({
        uriTemplate: template.uriTemplate,
        name: template.name,
        title: template.title,
        description: template.description,
        mimeType: template.mimeType,
    }))
}

function promptList(): readonly unknown[] {
    return prompts.map((prompt) => ({
        name: prompt.name,
        title: prompt.title,
        description: prompt.description,
        arguments: prompt.arguments,
    }))
}

function toolErrorMessage(error: unknown): string {
    if (error instanceof BffError) return describeBffError(error)
    if (error instanceof ToolInputError) return error.message
    if (error instanceof ToolExecutionError) return error.message
    if (isDeployerError(error)) {
        if (error.kind === 'network') {
            return 'Could not reach the Deployer API. Check DEPLOYER_API_URL and that the BFF is running.'
        }
        if (error.kind === 'timeout') {
            return 'The Deployer API did not answer before the timeout.'
        }
        if (error.kind === 'invalid-response') {
            return 'The Deployer API returned a response this server could not read.'
        }
        if (error.kind === 'aborted') {
            return 'The request was aborted.'
        }
        const status = error.status ?? 0
        if (status === 401) {
            return 'The Deployer API rejected the credential (401). Check DEPLOYER_API_TOKEN.'
        }
        if (status === 403) {
            return 'The Deployer API refused this request (403): the token lacks access to that resource or action.'
        }
        if (status === 404) {
            return 'The Deployer API has no such resource (404). The id may be wrong, or the token may not be allowed to see it.'
        }
        if (status === 409) {
            return 'The Deployer API reported a conflict (409): the resource changed or the action is not allowed in its current state. Re-read it and try again.'
        }
        if (status === 429) {
            return 'The Deployer API is rate-limiting requests (429). Wait and try again.'
        }
        if (status >= 500) {
            return `The Deployer API failed (${String(status)}). Try again; if it persists, check the API's logs.`
        }
        return `The Deployer API refused the request (${String(status)}).`
    }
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

function isValidId(value: unknown): value is JsonRpcId {
    return (
        value === null ||
        typeof value === 'string' ||
        (typeof value === 'number' && Number.isFinite(value))
    )
}
