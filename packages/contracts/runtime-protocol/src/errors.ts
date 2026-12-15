import z from 'zod/v4'

import {
    runtimeErrorBodySchema as contractRuntimeErrorBodySchema,
    runtimeErrorCodeSchema as contractRuntimeErrorCodeSchema,
    runtimeErrorPayloadSchema as contractRuntimeErrorPayloadSchema,
    runtimeLogStreamQuerySchema as contractRuntimeLogStreamQuerySchema,
} from '@deployer/runtime-app-contracts'

import {
    RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    RUNTIME_DEFAULT_SERVER_TIMEOUT_MS,
    RUNTIME_PAGE_LIMIT_MAX,
    RUNTIME_PAGE_LIMIT_MIN,
    RUNTIME_PROTOCOL_MAX_VERSION,
    RUNTIME_PROTOCOL_MIN_VERSION,
    RUNTIME_PROTOCOL_VERSION,
} from './constants'

/** Canonical runtime error code (the runtime wire replaces FORBIDDEN). */
export const runtimeErrorCodeSchema = contractRuntimeErrorCodeSchema

/** oRPC typed-error payload carried in the envelope's optional `data`. */
export const runtimeErrorPayloadSchema = contractRuntimeErrorPayloadSchema

/** Canonical runtime error envelope. Required: `code`, `message`. */
export const runtimeErrorBodySchema = contractRuntimeErrorBodySchema

/** The 426 body: FAILED_PRECONDITION with the supported range and request id. */
export const runtimeVersionMismatchErrorSchema =
    contractRuntimeErrorBodySchema.extend({
        code: z.literal('FAILED_PRECONDITION'),
        requestId: z.string(),
        minVersion: z.number().int().positive(),
        maxVersion: z.number().int().positive(),
    })

export const runtimeVersionMismatchErrorPayloadSchema =
    runtimeVersionMismatchErrorSchema

/** Generic cursor page returned by paginated list procedures. */
export const runtimePaginationPageSchema = z
    .object({
        items: z.array(z.unknown()),
        nextCursor: z.string().nullable(),
    })
    .loose()

/** Query accepted by `logs.stream` (from the runtime contract). */
export const runtimeLogStreamQuerySchema = contractRuntimeLogStreamQuerySchema

export const runtimeLimitQuerySchema = z.object({
    limit: z.number().int().min(1).max(100),
    cursor: z.string().optional(),
})

/** Protocol constants re-exported for callers building errors. */
export const RUNTIME_ERROR_CONSTANTS = {
    protocolVersion: RUNTIME_PROTOCOL_VERSION,
    minVersion: RUNTIME_PROTOCOL_MIN_VERSION,
    maxVersion: RUNTIME_PROTOCOL_MAX_VERSION,
    bodyLimitBytes: RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    serverTimeoutMs: RUNTIME_DEFAULT_SERVER_TIMEOUT_MS,
    pageLimitMin: RUNTIME_PAGE_LIMIT_MIN,
    pageLimitMax: RUNTIME_PAGE_LIMIT_MAX,
} as const

export type RuntimeErrorPayload = z.infer<typeof runtimeErrorPayloadSchema>
export type RuntimeErrorBody = z.infer<typeof runtimeErrorBodySchema>
