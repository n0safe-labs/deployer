import type { DeployerClient } from '@deployer/sdk'

import type { BffClient } from '../client/bff-client'
import type { McpConfig } from '../config/config'
import type { PlanStore } from '../lib/plans'

export type JsonSchema = {
    readonly type?:
        'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array'
    readonly title?: string
    readonly description?: string
    readonly properties?: Readonly<Record<string, JsonSchema>>
    readonly required?: readonly string[]
    readonly additionalProperties?: boolean
    readonly enum?: readonly string[]
    readonly minimum?: number
    readonly maximum?: number
    readonly minLength?: number
    readonly maxLength?: number
    readonly default?: unknown
    readonly items?: JsonSchema
}

export type ToolArguments = Readonly<Record<string, unknown>>
export type ToolContext = {
    readonly config: McpConfig
    readonly bff: BffClient
    /**
     * The shared typed client (`@deployer/sdk`) for the expanded tool surface.
     * It uses the same scoped `DEPLOYER_API_TOKEN`; no tool ever sees the token.
     */
    readonly sdk: DeployerClient
    /** Single-use, in-memory write plans for this server process. */
    readonly plans: PlanStore
}

export type ToolAnnotations = {
    readonly readOnlyHint?: boolean
    readonly destructiveHint?: boolean
    readonly idempotentHint?: boolean
    readonly openWorldHint?: boolean
}

export type ToolDefinition = {
    readonly name: string
    readonly title: string
    readonly description: string
    readonly inputSchema: JsonSchema
    readonly annotations: ToolAnnotations
    readonly handler: (
        args: ToolArguments,
        context: ToolContext
    ) => Promise<unknown>
}

export class ToolInputError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'ToolInputError'
    }
}

/** A handler-level failure with a message that is safe to show to the client. */
export class ToolExecutionError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'ToolExecutionError'
    }
}
