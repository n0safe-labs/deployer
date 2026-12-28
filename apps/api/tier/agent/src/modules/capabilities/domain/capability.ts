import z from 'zod/v4'

import {
    jsonObjectSchema,
    type CapabilityCategory,
    type CapabilityDefinition as PublicCapabilityDefinition,
    type CapabilityDomain,
    type CapabilityRisk,
    type CapabilityScope,
    type JsonValue,
} from '@deployer/agent-contracts'
import type { Permission } from '@deployer/auth/authz'

import type { AgentClientsShape } from '@/clients/service-clients'

import type { Effect } from 'effect'

export type JsonObject = Record<string, JsonValue>

export type CapabilityExecuteContext = {
    readonly clients: AgentClientsShape
}

export type CapabilityExecute = (
    args: unknown,
    context: CapabilityExecuteContext
) => Effect.Effect<unknown, unknown>

export type CapabilityInputIssue = {
    readonly path: string
    readonly message: string
}

export const CONFIRMATION_TTL_SECONDS = 300

/**
 * One allowlisted agent capability: its public metadata, the real Zod schemas
 * that validate and describe it, and the typed domain implementation.
 */
export interface CapabilityDefinition {
    readonly id: string
    readonly name: string
    readonly description: string
    readonly domain: CapabilityDomain
    readonly category: CapabilityCategory
    readonly keywords: readonly string[]
    readonly input: z.ZodType
    readonly output: z.ZodType | null
    readonly inputSchema: JsonObject
    readonly outputSchema: JsonObject | null
    readonly requiredPermissions: readonly Permission[]
    readonly scope: CapabilityScope
    readonly risk: CapabilityRisk
    readonly sideEffects: string
    readonly constraints: readonly string[]
    readonly requiresConfirmation: boolean
    readonly confirmationTtlSeconds: number | null
    readonly execute: CapabilityExecute
}

/** Derive the JSON Schema document a model reads from a capability's real Zod schema. */
export function jsonSchemaOf(
    schema: z.ZodType,
    io: 'input' | 'output' = 'output'
): JsonObject {
    return jsonObjectSchema.parse(z.toJSONSchema(schema, { io }))
}

/** Project the internal definition to the public contract descriptor (never exposes execute). */
export function toPublicCapabilityDefinition(
    capability: CapabilityDefinition
): PublicCapabilityDefinition {
    return {
        id: capability.id,
        name: capability.name,
        description: capability.description,
        domain: capability.domain,
        category: capability.category,
        keywords: [...capability.keywords],
        inputSchema: capability.inputSchema,
        outputSchema: capability.outputSchema,
        requiredPermissions: [...capability.requiredPermissions],
        scope: capability.scope,
        risk: capability.risk,
        sideEffects: capability.sideEffects,
        constraints: [...capability.constraints],
        requiresConfirmation: capability.requiresConfirmation,
        confirmationTtlSeconds: capability.confirmationTtlSeconds,
    }
}
