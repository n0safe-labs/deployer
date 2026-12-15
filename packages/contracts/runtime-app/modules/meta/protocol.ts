import z from 'zod/v4'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils'

/**
 * The protocol version this package speaks.
 *
 * A plain const, not an enum: the schema is built from it, so the literal the
 * compiler sees and the value the boundary accepts cannot drift apart.
 */
export const runtimeProtocolVersion = 1
export const runtimeMinProtocolVersion = 1
export const runtimeMaxProtocolVersion = 1

export const runtimeProtocolVersionSchema = z.literal(runtimeProtocolVersion)
export const runtimeMinProtocolVersionSchema = z.literal(
    runtimeMinProtocolVersion
)
export const runtimeMaxProtocolVersionSchema = z.literal(
    runtimeMaxProtocolVersion
)

/** Frozen wire header and limit vocabulary for runtime protocol v1. */
export const RUNTIME_VERSION_HEADER = 'x-deployer-runtime-version'
export const RUNTIME_MIN_VERSION_HEADER = 'x-deployer-runtime-version-min'
export const RUNTIME_MAX_VERSION_HEADER = 'x-deployer-runtime-version-max'
export const RUNTIME_REQUEST_ID_HEADER = 'x-request-id'
export const RUNTIME_DEFAULT_BODY_LIMIT_BYTES = 16 * 1024 * 1024
export const RUNTIME_DEFAULT_TIMEOUT_MS = 30_000
export const RUNTIME_SSE_HEARTBEAT_MS = 15_000
export const RUNTIME_SSE_SILENCE_TIMEOUT_MS = 45_000

/**
 * The canonical wire error taxonomy. Every error in the runtime protocol
 * carries one of these top-level codes; implementation-specific detail belongs
 * in `reason` or `details`.
 */
export const runtimeErrorCodeSchema = z.enum([
    'INVALID_ARGUMENT',
    'UNAUTHENTICATED',
    'PERMISSION_DENIED',
    'NOT_FOUND',
    'CONFLICT',
    'FAILED_PRECONDITION',
    'RESOURCE_EXHAUSTED',
    'UNAVAILABLE',
    'DEADLINE_EXCEEDED',
    'INTERNAL',
    'ABORTED',
])

export type RuntimeErrorCode = z.infer<typeof runtimeErrorCodeSchema>

/** HTTP status for each taxonomy code on its normal error path. */
export const runtimeErrorStatus = {
    INVALID_ARGUMENT: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    FAILED_PRECONDITION: 412,
    RESOURCE_EXHAUSTED: 429,
    UNAVAILABLE: 503,
    DEADLINE_EXCEEDED: 504,
    INTERNAL: 500,
    ABORTED: 408,
} as const satisfies Record<RuntimeErrorCode, number>

/**
 * The caller-safe wire error envelope. `data` carries the typed oRPC payload
 * when a procedure throws a contract error; the envelope stays loose so
 * additive fields cannot break older clients.
 */
export const runtimeErrorBodySchema = z
    .object({
        code: runtimeErrorCodeSchema,
        message: z.string(),
        requestId: z.string().optional(),
        reason: z.string().optional(),
        retryable: z.boolean().optional(),
        retryAfterMs: z.number().int().nonnegative().optional(),
        minVersion: z.number().int().positive().optional(),
        maxVersion: z.number().int().positive().optional(),
        actualVersion: z.union([z.string(), z.number()]).optional(),
        details: z.record(z.string(), z.unknown()).optional(),
        data: z.unknown().optional(),
    })
    .loose()

export type RuntimeErrorBody = z.infer<typeof runtimeErrorBodySchema>

/** Typed payload carried inside a declared contract error. */
export const runtimeErrorPayloadSchema = z.object({
    statusCode: z.number().int(),
    code: runtimeErrorCodeSchema,
    message: z.string(),
    orpcCode: z.string().optional(),
    retryable: z.boolean().optional(),
    requestId: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
})

export type RuntimeErrorPayload = z.infer<typeof runtimeErrorPayloadSchema>

const runtimeErrorDefaults: Record<
    RuntimeErrorCode,
    { readonly message: string }
> = {
    INVALID_ARGUMENT: { message: 'Invalid argument' },
    UNAUTHENTICATED: { message: 'Unauthenticated' },
    PERMISSION_DENIED: { message: 'Permission denied' },
    NOT_FOUND: { message: 'Resource not found' },
    CONFLICT: { message: 'Conflict' },
    FAILED_PRECONDITION: { message: 'Failed precondition' },
    RESOURCE_EXHAUSTED: { message: 'Resource exhausted' },
    UNAVAILABLE: { message: 'Service unavailable' },
    DEADLINE_EXCEEDED: { message: 'Deadline exceeded' },
    INTERNAL: { message: 'Internal error' },
    ABORTED: { message: 'Request aborted' },
}

/**
 * Declare the eleven canonical runtime error codes on a contract with their
 * frozen HTTP statuses and shared payload schema.
 */
export function runtimeErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        e()
            .code('INVALID_ARGUMENT')
            .message(runtimeErrorDefaults.INVALID_ARGUMENT.message)
            .status(runtimeErrorStatus.INVALID_ARGUMENT)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('UNAUTHENTICATED')
            .message(runtimeErrorDefaults.UNAUTHENTICATED.message)
            .status(runtimeErrorStatus.UNAUTHENTICATED)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('PERMISSION_DENIED')
            .message(runtimeErrorDefaults.PERMISSION_DENIED.message)
            .status(runtimeErrorStatus.PERMISSION_DENIED)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('NOT_FOUND')
            .message(runtimeErrorDefaults.NOT_FOUND.message)
            .status(runtimeErrorStatus.NOT_FOUND)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('CONFLICT')
            .message(runtimeErrorDefaults.CONFLICT.message)
            .status(runtimeErrorStatus.CONFLICT)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('FAILED_PRECONDITION')
            .message(runtimeErrorDefaults.FAILED_PRECONDITION.message)
            .status(runtimeErrorStatus.FAILED_PRECONDITION)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('RESOURCE_EXHAUSTED')
            .message(runtimeErrorDefaults.RESOURCE_EXHAUSTED.message)
            .status(runtimeErrorStatus.RESOURCE_EXHAUSTED)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('UNAVAILABLE')
            .message(runtimeErrorDefaults.UNAVAILABLE.message)
            .status(runtimeErrorStatus.UNAVAILABLE)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('DEADLINE_EXCEEDED')
            .message(runtimeErrorDefaults.DEADLINE_EXCEEDED.message)
            .status(runtimeErrorStatus.DEADLINE_EXCEEDED)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('INTERNAL')
            .message(runtimeErrorDefaults.INTERNAL.message)
            .status(runtimeErrorStatus.INTERNAL)
            .data(runtimeErrorPayloadSchema),
        e()
            .code('ABORTED')
            .message(runtimeErrorDefaults.ABORTED.message)
            .status(runtimeErrorStatus.ABORTED)
            .data(runtimeErrorPayloadSchema),
    ] as const
}

/**
 * The capabilities a runtime may advertise.
 *
 * Closed on purpose: clients enable screens and calls by matching a member, so
 * a free-form string would let a runtime claim a capability no client can
 * invoke. `info` carries an ARRAY of these rather than one flag per feature, so
 * a runtime can offer any subset while every client still shares one
 * vocabulary.
 */
export const runtimeFeatureSchema = z.enum([
    'identity',
    'discovery',
    'config',
    'flags',
    'logs',
    'metrics',
    'health',
    'processes',
    'jobs',
    'schedules',
    'events',
    'storage',
])

export type RuntimeFeature = z.infer<typeof runtimeFeatureSchema>

/** The features this runtime protocol slice actually serves procedures for. */
export type RuntimeProcedureFeature = Extract<
    RuntimeFeature,
    'identity' | 'discovery' | 'logs'
>

/**
 * Which advertised feature gates a runtime procedure path. Accepts the
 * procedure path (`/v1/...`) or the mounted pathname (`/api/v1/...`).
 */
export function runtimeProcedureFeature(
    path: string
): RuntimeProcedureFeature | undefined {
    const procedure = path.startsWith('/api/') ? path.slice(4) : path
    if (
        procedure === '/v1/meta' ||
        procedure === '/v1/meta/whoami' ||
        procedure.startsWith('/v1/meta/')
    ) {
        return 'identity'
    }
    if (
        procedure === '/v1/discovery' ||
        procedure.startsWith('/v1/discovery/')
    ) {
        return 'discovery'
    }
    if (procedure === '/v1/logs' || procedure.startsWith('/v1/logs/')) {
        return 'logs'
    }
    return undefined
}

/**
 * Who this runtime is.
 *
 * Separate from `info` because identity is per-deployment while the protocol is
 * per-build: a client may cache `info` across deployments, but must re-read
 * `whoami` after one — and a redeploy must not look like a protocol change.
 */
export const runtimeWhoamiSchema = z.object({
    workloadId: z.string(),
    serviceId: z.string(),
    deploymentId: z.string(),
    projectId: z.string(),
    environment: z.string(),
    node: z.string(),
    scopes: z.array(z.string()),
    protocolVersion: runtimeProtocolVersionSchema,
})

/**
 * How to talk to this runtime.
 *
 * `min`/`max` sit next to the current version so a client can negotiate instead
 * of guessing: the current version is what this runtime prefers, the range is
 * what it still understands. With only one number, any version bump would break
 * every client that cannot upgrade in lockstep.
 */
export const runtimeInfoSchema = z.object({
    protocolVersion: runtimeProtocolVersionSchema,
    minProtocolVersion: runtimeMinProtocolVersionSchema,
    maxProtocolVersion: runtimeMaxProtocolVersionSchema,
    features: z.array(runtimeFeatureSchema),
})
