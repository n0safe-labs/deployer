import {
    COMMON_ERROR_STATUS_MAP,
    type JsonSchema,
    type OpenAPIErrorBodyDefinition,
    type OpenAPIV3_1,
} from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'

import {
    STANDARD_DOMAIN_ERROR_DEFS,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'

import { OPERATION_METHODS } from './completeness'

import type { OpenApiDocumentV1 } from './snapshot-types'

/**
 * Typed error responses for the public document.
 *
 * ── THE PLATFORM ERROR CONTRACT ──────────────────────────────────────────────
 * Contracts declare their failures with `standardDomainErrorContracts`
 * (`packages/transport/orpc/src/standard-errors.ts`): seven ORPC codes, each
 * with an HTTP status and the same `data` payload
 * (`standardDomainErrorPayloadSchema`). Handlers throw through the closed
 * `standardErrorActions` set, so the wire envelope is always the oRPC shape
 * `{ defined, code, message, data }` with `data` matching that payload.
 * `PLATFORM_ERROR_STATUS_MAP` is therefore the common oRPC map with the
 * platform codes (`FAILED_DEPENDENCY` 424, `BAD_GATEWAY` 502) applied, and
 * `platformErrorResponseBodySchema` renders each declared code's envelope
 * from the definitions the generator hands it.
 *
 * ── WHY THERE IS ALSO A POST-PROCESS FALLBACK ────────────────────────────────
 * Today the hook above never fires: `RouteBuilder.build()`
 * (`packages/transport/orpc/src/builder/core/route-builder.ts`) constructs
 * the procedure contract with `.input().output().meta()` and never calls
 * `.errors(...)`, so at runtime every standard-built procedure carries an
 * empty `errorMap` (verified by walking the composed contract: 821
 * procedures, 0 with a non-empty error map) and the generator emits no error
 * responses at all. That builder defect is outside this package's ownership
 * to fix here.
 *
 * `applyStandardErrorResponses` fills exactly that gap: for every operation
 * and every standard status the generator did NOT already emit, it adds the
 * response the contract source declares. It is deliberately per-status and
 * additive-only — the moment the builder attaches real error maps, the
 * generator's own (more precise, per-procedure) responses win and this
 * fallback becomes a no-op status by status. Nothing here invents an error
 * the contracts do not declare.
 */

/** ORPC code -> HTTP status: common map, platform standard codes applied. */
export const PLATFORM_ERROR_STATUS_MAP: Record<string, number> = {
    ...COMMON_ERROR_STATUS_MAP,
}
for (const [code, def] of Object.entries(STANDARD_DOMAIN_ERROR_DEFS)) {
    PLATFORM_ERROR_STATUS_MAP[code] = def.status
}

export interface StandardErrorResponseSpec {
    readonly code: string
    readonly status: number
    readonly message: string
}

/** The seven standard domain errors, ordered by HTTP status. */
export const STANDARD_ERROR_RESPONSES: readonly StandardErrorResponseSpec[] =
    Object.entries(STANDARD_DOMAIN_ERROR_DEFS)
        .map(([code, def]) => ({
            code,
            status: def.status,
            message: def.message,
        }))
        .sort((a, b) => a.status - b.status)

function undefinedErrorSchema(): JsonSchema {
    return {
        type: 'object',
        title: 'UndefinedError',
        properties: {
            defined: { const: false },
            code: { type: 'string' },
            message: { type: 'string' },
            data: {},
        },
        required: ['defined', 'code', 'message'],
    }
}

/**
 * Generator hook (`customErrorResponseBodySchema`, verified in the installed
 * beta.46 types): build the platform envelope for one status group of
 * defined errors. Each definition's `dataJsonSchema` is already the
 * converted contract-declared payload, so the envelope stays honest per
 * procedure when error maps are attached.
 */
function definedErrorSchema(
    definition: OpenAPIErrorBodyDefinition
): JsonSchema {
    return {
        type: 'object',
        title: definition.code,
        properties: {
            defined: { const: true },
            code: { const: definition.code },
            message: { type: 'string' },
            data: definition.dataJsonSchema,
        },
        required: definition.dataOptional
            ? ['defined', 'code', 'message']
            : ['defined', 'code', 'message', 'data'],
        additionalProperties: false,
    }
}

export function platformErrorResponseBodySchema(
    definitions: readonly OpenAPIErrorBodyDefinition[],
    _status: number
): JsonSchema {
    return {
        oneOf: [
            ...definitions.map((definition) => definedErrorSchema(definition)),
            undefinedErrorSchema(),
        ],
    }
}

/** Component holding the converted standard payload schema. */
export const STANDARD_ERROR_DATA_COMPONENT = 'StandardDomainErrorData'

export function standardErrorComponentName(status: number): string {
    return `StandardError${String(status)}`
}

function definedVariantFor(
    spec: StandardErrorResponseSpec
): Record<string, unknown> {
    return {
        type: 'object',
        title: spec.code,
        properties: {
            defined: { const: true },
            code: { const: spec.code },
            message: { type: 'string' },
            data: {
                $ref: `#/components/schemas/${STANDARD_ERROR_DATA_COMPONENT}`,
            },
        },
        required: ['defined', 'code', 'message', 'data'],
        additionalProperties: false,
    }
}

/**
 * Add the standard error responses the generator could not emit (see header)
 * to every operation that lacks them. Returns how many responses were added.
 * Mutates `document` in place; components are registered lazily, only when a
 * fallback response is actually added.
 */
export function applyStandardErrorResponses(
    document: OpenApiDocumentV1
): number {
    const converter = new ZodToJsonSchemaConverter()
    const [payloadSchema] = converter.convert(
        standardDomainErrorPayloadSchema,
        'output'
    )

    let added = 0
    const ensureComponents = (): Record<string, OpenAPIV3_1.SchemaObject> => {
        document.components ??= {}
        document.components.schemas ??= {}
        const schemas = document.components.schemas
        if (schemas[STANDARD_ERROR_DATA_COMPONENT] === undefined) {
            schemas[STANDARD_ERROR_DATA_COMPONENT] =
                payloadSchema as unknown as OpenAPIV3_1.SchemaObject
        }
        return schemas
    }

    for (const pathItem of Object.values(document.paths ?? {})) {
        for (const method of OPERATION_METHODS) {
            const operation = pathItem[method]
            if (operation === undefined) continue
            operation.responses ??= {}
            for (const spec of STANDARD_ERROR_RESPONSES) {
                const statusKey = String(spec.status)
                if (operation.responses[statusKey] !== undefined) continue
                const componentName = standardErrorComponentName(spec.status)
                const schemas = ensureComponents()
                if (schemas[componentName] === undefined) {
                    schemas[componentName] = {
                        oneOf: [
                            definedVariantFor(spec),
                            undefinedErrorSchema(),
                        ],
                    } as unknown as OpenAPIV3_1.SchemaObject
                }
                operation.responses[statusKey] = {
                    description: spec.message,
                    content: {
                        'application/json': {
                            schema: {
                                $ref: `#/components/schemas/${componentName}`,
                            },
                        },
                    },
                }
                added++
            }
        }
    }
    return added
}
