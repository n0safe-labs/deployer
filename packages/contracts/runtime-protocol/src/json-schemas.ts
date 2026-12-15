import z from 'zod/v4'

import * as runtimeContracts from '@deployer/runtime-app-contracts'

import { RUNTIME_PROTOCOL_VERSION } from './constants'
import {
    runtimeErrorBodySchema,
    runtimeErrorPayloadSchema,
    runtimeLogStreamQuerySchema,
    runtimePaginationPageSchema,
} from './errors'

export type JsonSchemaArtifact = {
    readonly name: string
    readonly file: string
    readonly schema: Record<string, unknown>
}

const contractExports = runtimeContracts as unknown as Record<string, unknown>

function contractSchema(name: string): unknown {
    const value = contractExports[name]
    if (value === undefined) {
        throw new Error(
            `@deployer/runtime-app-contracts does not export ${name}`
        )
    }
    return value
}

function logStreamQuerySchema(): unknown {
    // The contract package gains `runtimeLogStreamQuerySchema` with logs.stream;
    // before that lands, the protocol's frozen query fallback is the schema.
    const exported = contractExports['runtimeLogStreamQuerySchema']
    return exported ?? runtimeLogStreamQuerySchema
}

function toJsonSchema(
    schema: unknown,
    io: 'input' | 'output' = 'output'
): Record<string, unknown> {
    const result = z.toJSONSchema(schema as z.ZodType, {
        target: 'draft-2020-12',
        io,
    }) as Record<string, unknown>
    return result
}

const JSON_SCHEMA_DEFINITIONS = [
    {
        name: 'runtimeInfo',
        file: 'runtimeInfo.json',
        schema: () => contractSchema('runtimeInfoSchema'),
    },
    {
        name: 'runtimeWhoami',
        file: 'runtimeWhoami.json',
        schema: () => contractSchema('runtimeWhoamiSchema'),
    },
    {
        name: 'runtimeService',
        file: 'runtimeService.json',
        schema: () => contractSchema('runtimeServiceSchema'),
    },
    {
        name: 'runtimeLogsPage',
        file: 'runtimeLogsPage.json',
        schema: () => contractSchema('runtimeLogsPageSchema'),
    },
    {
        name: 'runtimeLogLine',
        file: 'runtimeLogLine.json',
        schema: () => contractSchema('runtimeLogLineSchema'),
    },
    {
        name: 'runtimeLogStreamQuery',
        file: 'runtimeLogStreamQuery.json',
        schema: () => logStreamQuerySchema(),
        io: 'input' as const,
    },
    {
        name: 'runtimeErrorBody',
        file: 'runtimeErrorBody.json',
        schema: () => runtimeErrorBodySchema,
    },
    {
        name: 'runtimeErrorPayload',
        file: 'runtimeErrorPayload.json',
        schema: () => runtimeErrorPayloadSchema,
    },
    {
        name: 'runtimePaginationPage',
        file: 'runtimePaginationPage.json',
        schema: () => runtimePaginationPageSchema,
    },
] as const

export const JSON_SCHEMA_NAMES = JSON_SCHEMA_DEFINITIONS.map(
    (definition) => definition.name
)

export type RuntimeJsonSchemaName =
    (typeof JSON_SCHEMA_DEFINITIONS)[number]['name']

/** Generate every protocol JSON Schema (draft 2020-12) from its Zod source. */
export function generateJsonSchemaArtifacts(): JsonSchemaArtifact[] {
    return JSON_SCHEMA_DEFINITIONS.map((definition) => ({
        name: definition.name,
        file: definition.file,
        schema: toJsonSchema(
            definition.schema(),
            'io' in definition ? definition.io : 'output'
        ),
    }))
}

/** The manifest written to `protocol/schema/manifest.json`. */
export function generateJsonSchemaManifest(): {
    protocolVersion: number
    schemas: { name: string; file: string }[]
} {
    return {
        protocolVersion: RUNTIME_PROTOCOL_VERSION,
        schemas: JSON_SCHEMA_DEFINITIONS.map(({ name, file }) => ({
            name,
            file,
        })),
    }
}
