import z from 'zod/v4'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils'

import { ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS } from '../access-log/registry'
import { CDN_PROCEDURE_REGISTRY_ADDITIONS } from '../cdn/registry'
import { COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS } from '../collectors/registry'
import { CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS } from '../config/registry'
import { DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS } from '../databases/registry'
import { FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS } from '../flags/registry'
import { GATEWAY_PROCEDURE_REGISTRY_ADDITIONS } from '../gateway/registry'
import { LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS } from '../logs/registry'
import { METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS } from '../metrics/registry'
import { NETWORK_PROCEDURE_REGISTRY_ADDITIONS } from '../network/registry'
import { PEER_PROCEDURE_REGISTRY_ADDITIONS } from '../peer/registry'
import { PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS } from '../platform-secret-bindings/registry'
import { SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS } from '../secrets/registry'
import { SIDECARS_PROCEDURE_REGISTRY_ADDITIONS } from '../sidecars/registry'
import { STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS } from '../storage/registry'
import { VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS } from '../volume-backups/registry'
import { VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS } from '../volume-snapshots/registry'
import { WEBHOOKS_PROCEDURE_REGISTRY_ADDITIONS } from '../webhooks/registry'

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
export const RUNTIME_SUBJECT_HEADER = 'x-deployer-subject-id'
export const RUNTIME_IDEMPOTENCY_HEADER = 'idempotency-key'
export const RUNTIME_TRACEPARENT_HEADER = 'traceparent'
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
    reason: z.string().optional(),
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

export function runtimePayloadTooLargeError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e()
        .code('PAYLOAD_TOO_LARGE')
        .message('Payload too large')
        .status(413)
        .data(runtimeErrorPayloadSchema)
}

export function runtimeErrorContractsWithPayloadTooLarge(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [...runtimeErrorContracts(e), runtimePayloadTooLargeError(e)]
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
    'usage',
    'database',
    'secrets',
    'auth',
    'access_log',
    'gateway',
    'network',
    'webhooks',
    'cdn',
    'sidecars',
])

export type RuntimeFeature = z.infer<typeof runtimeFeatureSchema>

/** The features this runtime protocol slice actually serves procedures for. */
export type RuntimeProcedureFeature = Extract<
    RuntimeFeature,
    | 'identity'
    | 'discovery'
    | 'config'
    | 'flags'
    | 'logs'
    | 'metrics'
    | 'usage'
    | 'health'
    | 'storage'
    | 'database'
    | 'secrets'
    | 'processes'
    | 'jobs'
    | 'schedules'
    | 'events'
    | 'auth'
    | 'access_log'
    | 'gateway'
    | 'network'
    | 'webhooks'
    | 'cdn'
    | 'sidecars'
>

/** Ordered feature list served by this runtime protocol slice. */
export const RUNTIME_SERVED_FEATURES = [
    'identity',
    'discovery',
    'config',
    'flags',
    'logs',
    'metrics',
    'usage',
    'health',
    'storage',
    'database',
    'secrets',
    'processes',
    'jobs',
    'schedules',
    'events',
    'auth',
    'access_log',
    'gateway',
    'network',
    'webhooks',
    'cdn',
    'sidecars',
] as const

/** The scope vocabulary carried by runtime workload tokens. */
export const RUNTIME_SCOPE_CATALOGUE = [
    'identity',
    'discovery',
    'config.read',
    'flags.read',
    'logs.read',
    'logs.write',
    'metrics.read',
    'metrics.write',
    'usage.read',
    'health.read',
    'health.report',
    'storage.read',
    'storage.write',
    'database.read',
    'database.write',
    'secrets.metadata',
    'secrets.read',
    'secrets.write',
    'secrets.rotate',
    'processes.read',
    'processes.write',
    'processes.exec',
    'jobs.read',
    'jobs.write',
    'schedules.read',
    'schedules.manage',
    'events.read',
    'events.publish',
    'auth.peer',
    'auth.verify',
    'access_log.read',
    'gateway.exchange',
    'gateway.read',
    'gateway.revoke',
    'network.read',
    'network.manage',
    'webhooks.read',
    'webhooks.manage',
    'cdn.read',
    'cdn.write',
    'sidecars.read',
    'sidecars.manage',
] as const

export const runtimeScopeSchema = z.enum(RUNTIME_SCOPE_CATALOGUE)
export type RuntimeScope = z.infer<typeof runtimeScopeSchema>

export type RuntimeServedBy =
    'agent' | 'runtime' | 'project' | 'fleet' | 'health' | 'identity'

export type RuntimeProcedureDefinition = {
    readonly id: string
    readonly method: 'GET' | 'POST' | 'DELETE'
    readonly path: string
    readonly action: string
    readonly feature: RuntimeFeature | null
    readonly scope: RuntimeScope | null
    readonly servedBy: RuntimeServedBy
    readonly stream?: true
    readonly mutation?: true
}

/**
 * Single source of truth for the runtime protocol procedures: wire path,
 * HTTP method, feature gate, token scope and serving surface.
 */
export const runtimeProcedureRegistry = [
    {
        id: 'meta.info',
        method: 'GET',
        path: '/v1/meta',
        action: 'meta.info',
        feature: null,
        scope: null,
        servedBy: 'agent',
    },
    {
        id: 'meta.whoami',
        method: 'GET',
        path: '/v1/meta/whoami',
        action: 'meta.whoami',
        feature: 'identity',
        scope: null,
        servedBy: 'agent',
    },
    {
        id: 'meta.deployment',
        method: 'GET',
        path: '/v1/meta/deployment',
        action: 'meta.deployment',
        feature: 'identity',
        scope: 'identity',
        servedBy: 'runtime',
    },
    {
        id: 'discovery.list',
        method: 'GET',
        path: '/v1/discovery/services',
        action: 'discovery.list',
        feature: 'discovery',
        scope: 'discovery',
        servedBy: 'agent',
    },
    {
        id: 'discovery.resolve',
        method: 'GET',
        path: '/v1/discovery/services/{name}',
        action: 'discovery.resolve',
        feature: 'discovery',
        scope: 'discovery',
        servedBy: 'agent',
    },
    {
        id: 'discovery.wait',
        method: 'GET',
        path: '/v1/discovery/services/{name}/wait',
        action: 'discovery.wait',
        feature: 'discovery',
        scope: 'discovery',
        servedBy: 'agent',
    },
    {
        id: 'logs.query',
        method: 'GET',
        path: '/v1/logs',
        action: 'logs.query',
        feature: 'logs',
        scope: 'logs.read',
        servedBy: 'agent',
    },
    {
        id: 'logs.stream',
        method: 'GET',
        path: '/v1/logs/stream',
        action: 'logs.stream',
        feature: 'logs',
        scope: 'logs.read',
        servedBy: 'agent',
        stream: true,
    },
    {
        id: 'logs.emit',
        method: 'POST',
        path: '/v1/logs/emit',
        action: 'logs.emit',
        feature: 'logs',
        scope: 'logs.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'logs.history',
        method: 'GET',
        path: '/v1/logs/history',
        action: 'logs.history',
        feature: 'logs',
        scope: 'logs.read',
        servedBy: 'runtime',
    },
    {
        id: 'logs.historyStream',
        method: 'GET',
        path: '/v1/logs/history/stream',
        action: 'logs.historyStream',
        feature: 'logs',
        scope: 'logs.read',
        servedBy: 'runtime',
        stream: true,
    },
    {
        id: 'metrics.catalog',
        method: 'GET',
        path: '/v1/metrics',
        action: 'metrics.catalog',
        feature: 'metrics',
        scope: 'metrics.read',
        servedBy: 'runtime',
    },
    {
        id: 'metrics.series',
        method: 'GET',
        path: '/v1/metrics/series',
        action: 'metrics.series',
        feature: 'metrics',
        scope: 'metrics.read',
        servedBy: 'runtime',
    },
    {
        id: 'metrics.scrape',
        method: 'GET',
        path: '/v1/metrics/scrape',
        action: 'metrics.scrape',
        feature: 'metrics',
        scope: 'metrics.read',
        servedBy: 'runtime',
    },
    {
        id: 'usage.get',
        method: 'GET',
        path: '/v1/usage',
        action: 'usage.get',
        feature: 'usage',
        scope: 'usage.read',
        servedBy: 'runtime',
    },
    {
        id: 'health.get',
        method: 'GET',
        path: '/v1/health',
        action: 'health.get',
        feature: 'health',
        scope: 'health.read',
        servedBy: 'runtime',
    },
    {
        id: 'health.report',
        method: 'POST',
        path: '/v1/health/report',
        action: 'health.report',
        feature: 'health',
        scope: 'health.report',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'config.get',
        method: 'GET',
        path: '/v1/config',
        action: 'config.get',
        feature: 'config',
        scope: 'config.read',
        servedBy: 'runtime',
    },
    {
        id: 'config.watch',
        method: 'GET',
        path: '/v1/config/watch',
        action: 'config.watch',
        feature: 'config',
        scope: 'config.read',
        servedBy: 'runtime',
        stream: true,
    },
    {
        id: 'flags.snapshot',
        method: 'GET',
        path: '/v1/flags',
        action: 'flags.snapshot',
        feature: 'flags',
        scope: 'flags.read',
        servedBy: 'runtime',
    },
    {
        id: 'flags.evaluate',
        method: 'POST',
        path: '/v1/flags/evaluate',
        action: 'flags.evaluate',
        feature: 'flags',
        scope: 'flags.read',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'flags.watch',
        method: 'GET',
        path: '/v1/flags/watch',
        action: 'flags.watch',
        feature: 'flags',
        scope: 'flags.read',
        servedBy: 'runtime',
        stream: true,
    },
    {
        id: 'storage.volumes',
        method: 'GET',
        path: '/v1/storage/volumes',
        action: 'storage.volumes',
        feature: 'storage',
        scope: 'storage.read',
        servedBy: 'runtime',
    },
    {
        id: 'storage.presignGet',
        method: 'POST',
        path: '/v1/storage/presign/get',
        action: 'storage.presignGet',
        feature: 'storage',
        scope: 'storage.read',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'storage.presignPut',
        method: 'POST',
        path: '/v1/storage/presign/put',
        action: 'storage.presignPut',
        feature: 'storage',
        scope: 'storage.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'storage.credentialRedeem',
        method: 'POST',
        path: '/v1/storage/credentials/redeem',
        action: 'storage.credentialRedeem',
        feature: 'storage',
        scope: 'storage.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.list',
        method: 'GET',
        path: '/v1/databases',
        action: 'databases.list',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
    },
    {
        id: 'databases.connectionHelper',
        method: 'GET',
        path: '/v1/databases/connection-helper',
        action: 'databases.connectionHelper',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
    },
    {
        id: 'databases.rotateCredentials',
        method: 'POST',
        path: '/v1/databases/rotate-credentials',
        action: 'databases.rotateCredentials',
        feature: 'database',
        scope: 'database.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.branches.list',
        method: 'GET',
        path: '/v1/databases/branches',
        action: 'databases.branches.list',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
    },
    {
        id: 'databases.branches.create',
        method: 'POST',
        path: '/v1/databases/branches',
        action: 'databases.branches.create',
        feature: 'database',
        scope: 'database.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.branches.delete',
        method: 'DELETE',
        path: '/v1/databases/branches/{branchId}',
        action: 'databases.branches.delete',
        feature: 'database',
        scope: 'database.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'secrets.list',
        method: 'GET',
        path: '/v1/secrets',
        action: 'secrets.list',
        feature: 'secrets',
        scope: 'secrets.metadata',
        servedBy: 'runtime',
    },
    {
        id: 'secrets.read',
        method: 'POST',
        path: '/v1/secrets/read',
        action: 'secrets.read',
        feature: 'secrets',
        scope: 'secrets.read',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'secrets.rotate',
        method: 'POST',
        path: '/v1/secrets/rotate',
        action: 'secrets.rotate',
        feature: 'secrets',
        scope: 'secrets.rotate',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.list',
        method: 'GET',
        path: '/v1/processes',
        action: 'processes.list',
        feature: 'processes',
        scope: 'processes.read',
        servedBy: 'runtime',
    },
    {
        id: 'processes.get',
        method: 'GET',
        path: '/v1/processes/{processId}',
        action: 'processes.get',
        feature: 'processes',
        scope: 'processes.read',
        servedBy: 'runtime',
    },
    {
        id: 'processes.create',
        method: 'POST',
        path: '/v1/processes',
        action: 'processes.create',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.stop',
        method: 'POST',
        path: '/v1/processes/{processId}/stop',
        action: 'processes.stop',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.restart',
        method: 'POST',
        path: '/v1/processes/{processId}/restart',
        action: 'processes.restart',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.policy.get',
        method: 'GET',
        path: '/v1/processes/policy',
        action: 'processes.policy.get',
        feature: 'processes',
        scope: 'processes.read',
        servedBy: 'runtime',
    },
    {
        id: 'processes.policy.update',
        method: 'POST',
        path: '/v1/processes/policy',
        action: 'processes.policy.update',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.start',
        method: 'POST',
        path: '/v1/processes/{processId}/start',
        action: 'processes.start',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.signal',
        method: 'POST',
        path: '/v1/processes/{processId}/signal',
        action: 'processes.signal',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.logs',
        method: 'GET',
        path: '/v1/processes/{processId}/logs',
        action: 'processes.logs',
        feature: 'processes',
        scope: 'processes.read',
        servedBy: 'runtime',
        stream: true,
    },
    {
        id: 'processes.exec',
        method: 'POST',
        path: '/v1/processes/exec',
        action: 'processes.exec',
        feature: 'processes',
        scope: 'processes.exec',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.tasks.run',
        method: 'POST',
        path: '/v1/processes/tasks',
        action: 'processes.tasks.run',
        feature: 'processes',
        scope: 'processes.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'processes.tasks.get',
        method: 'GET',
        path: '/v1/processes/tasks/{taskId}',
        action: 'processes.tasks.get',
        feature: 'processes',
        scope: 'processes.read',
        servedBy: 'runtime',
    },
    {
        id: 'jobs.list',
        method: 'GET',
        path: '/v1/jobs',
        action: 'jobs.list',
        feature: 'jobs',
        scope: 'jobs.read',
        servedBy: 'runtime',
    },
    {
        id: 'jobs.get',
        method: 'GET',
        path: '/v1/jobs/{jobId}',
        action: 'jobs.get',
        feature: 'jobs',
        scope: 'jobs.read',
        servedBy: 'runtime',
    },
    {
        id: 'jobs.create',
        method: 'POST',
        path: '/v1/jobs',
        action: 'jobs.create',
        feature: 'jobs',
        scope: 'jobs.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'jobs.await',
        method: 'POST',
        path: '/v1/jobs/{jobId}/await',
        action: 'jobs.await',
        feature: 'jobs',
        scope: 'jobs.read',
        servedBy: 'runtime',
    },
    {
        id: 'jobs.cancel',
        method: 'DELETE',
        path: '/v1/jobs/{jobId}',
        action: 'jobs.cancel',
        feature: 'jobs',
        scope: 'jobs.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.list',
        method: 'GET',
        path: '/v1/schedules',
        action: 'schedules.list',
        feature: 'schedules',
        scope: 'schedules.read',
        servedBy: 'runtime',
    },
    {
        id: 'schedules.get',
        method: 'GET',
        path: '/v1/schedules/{scheduleId}',
        action: 'schedules.get',
        feature: 'schedules',
        scope: 'schedules.read',
        servedBy: 'runtime',
    },
    {
        id: 'schedules.create',
        method: 'POST',
        path: '/v1/schedules',
        action: 'schedules.create',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.update',
        method: 'POST',
        path: '/v1/schedules/{scheduleId}/update',
        action: 'schedules.update',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.delete',
        method: 'DELETE',
        path: '/v1/schedules/{scheduleId}',
        action: 'schedules.delete',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.pause',
        method: 'POST',
        path: '/v1/schedules/{scheduleId}/pause',
        action: 'schedules.pause',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.resume',
        method: 'POST',
        path: '/v1/schedules/{scheduleId}/resume',
        action: 'schedules.resume',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.runNow',
        method: 'POST',
        path: '/v1/schedules/{scheduleId}/run-now',
        action: 'schedules.runNow',
        feature: 'schedules',
        scope: 'schedules.manage',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'schedules.runs',
        method: 'GET',
        path: '/v1/schedules/{scheduleId}/runs',
        action: 'schedules.runs',
        feature: 'schedules',
        scope: 'schedules.read',
        servedBy: 'runtime',
    },
    {
        id: 'schedules.getRun',
        method: 'GET',
        path: '/v1/schedules/{scheduleId}/runs/{runId}',
        action: 'schedules.getRun',
        feature: 'schedules',
        scope: 'schedules.read',
        servedBy: 'runtime',
    },
    {
        id: 'events.publish',
        method: 'POST',
        path: '/v1/events',
        action: 'events.publish',
        feature: 'events',
        scope: 'events.publish',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'events.lifecycle',
        method: 'GET',
        path: '/v1/events/lifecycle',
        action: 'events.lifecycle',
        feature: 'events',
        scope: 'events.read',
        servedBy: 'runtime',
        stream: true,
    },
    ...PEER_PROCEDURE_REGISTRY_ADDITIONS,
    ...ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS,
    ...VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS,
    ...SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS,
    ...PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS,
    ...DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS,
    ...STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS,
    ...VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS,
    ...GATEWAY_PROCEDURE_REGISTRY_ADDITIONS,
    ...NETWORK_PROCEDURE_REGISTRY_ADDITIONS,
    ...WEBHOOKS_PROCEDURE_REGISTRY_ADDITIONS,
    ...CDN_PROCEDURE_REGISTRY_ADDITIONS,
    ...SIDECARS_PROCEDURE_REGISTRY_ADDITIONS,
    ...LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    ...METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    ...COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    ...CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS,
    ...FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS,
] as const satisfies readonly RuntimeProcedureDefinition[]

function normalizeProcedurePath(path: string): string {
    return path.startsWith('/api/') ? path.slice(4) : path
}

function procedureTemplatePattern(template: string): RegExp {
    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`^${escaped.replace(/\\\{[^/}]+\\\}/g, '[^/]+')}$`)
}

/**
 * Resolve one concrete or template runtime path to its registry definition.
 * Accepts `/v1/...` or `/api/v1/...`; `{name}` matches one path segment.
 */
export function runtimeProcedureForPath(
    path: string,
    method?: string
): RuntimeProcedureDefinition | undefined {
    const procedure = normalizeProcedurePath(path)
    const wantedMethod = method?.toUpperCase()
    let templateMatch: RuntimeProcedureDefinition | undefined
    for (const definition of runtimeProcedureRegistry) {
        if (wantedMethod !== undefined && definition.method !== wantedMethod) {
            continue
        }
        if (definition.path === procedure) {
            return definition
        }
        if (
            templateMatch === undefined &&
            procedureTemplatePattern(definition.path).test(procedure)
        ) {
            templateMatch = definition
        }
    }
    return templateMatch
}

const procedureFeatureSet = new Set<string>(RUNTIME_SERVED_FEATURES)

/**
 * Which advertised feature gates a runtime procedure path. Accepts the
 * procedure path (`/v1/...`) or the mounted pathname (`/api/v1/...`).
 *
 * `meta.info` and `meta.whoami` keep the legacy identity mapping; all other
 * paths derive from `runtimeProcedureRegistry`.
 */
export function runtimeProcedureFeature(
    path: string
): RuntimeProcedureFeature | undefined {
    const procedure = normalizeProcedurePath(path)
    if (procedure === '/v1/meta' || procedure === '/v1/meta/whoami') {
        return 'identity'
    }
    const definition = runtimeProcedureForPath(procedure)
    const feature = definition?.feature
    if (
        feature !== null &&
        feature !== undefined &&
        procedureFeatureSet.has(feature)
    ) {
        return feature
    }
    // Legacy prefix mappings kept for callers that ask about a concrete path
    // before the registry entry exists or for unknown subpaths.
    if (procedure === '/v1/meta' || procedure.startsWith('/v1/meta/')) {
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
    if (procedure === '/v1/config' || procedure.startsWith('/v1/config/')) {
        return 'config'
    }
    if (procedure === '/v1/flags' || procedure.startsWith('/v1/flags/')) {
        return 'flags'
    }
    if (procedure === '/v1/metrics' || procedure.startsWith('/v1/metrics/')) {
        return 'metrics'
    }
    if (procedure === '/v1/usage' || procedure.startsWith('/v1/usage/')) {
        return 'usage'
    }
    if (procedure === '/v1/health' || procedure.startsWith('/v1/health/')) {
        return 'health'
    }
    if (procedure === '/v1/storage' || procedure.startsWith('/v1/storage/')) {
        return 'storage'
    }
    if (
        procedure === '/v1/volume-snapshots' ||
        procedure.startsWith('/v1/volume-snapshots/')
    ) {
        return 'storage'
    }
    if (
        procedure === '/v1/databases' ||
        procedure.startsWith('/v1/databases/')
    ) {
        return 'database'
    }
    if (procedure === '/v1/secrets' || procedure.startsWith('/v1/secrets/')) {
        return 'secrets'
    }
    if (
        procedure === '/v1/processes' ||
        procedure.startsWith('/v1/processes/')
    ) {
        return 'processes'
    }
    if (procedure === '/v1/jobs' || procedure.startsWith('/v1/jobs/')) {
        return 'jobs'
    }
    if (
        procedure === '/v1/schedules' ||
        procedure.startsWith('/v1/schedules/')
    ) {
        return 'schedules'
    }
    if (procedure === '/v1/events' || procedure.startsWith('/v1/events/')) {
        return 'events'
    }
    if (procedure === '/v1/auth' || procedure.startsWith('/v1/auth/')) {
        return 'auth'
    }
    if (
        procedure === '/v1/access-log' ||
        procedure.startsWith('/v1/access-log/')
    ) {
        return 'access_log'
    }
    if (procedure === '/v1/gateway' || procedure.startsWith('/v1/gateway/')) {
        return 'gateway'
    }
    if (procedure === '/v1/network' || procedure.startsWith('/v1/network/')) {
        return 'network'
    }
    if (procedure === '/v1/webhooks' || procedure.startsWith('/v1/webhooks/')) {
        return 'webhooks'
    }
    if (procedure === '/v1/cdn' || procedure.startsWith('/v1/cdn/')) {
        return 'cdn'
    }
    if (procedure === '/v1/sidecars' || procedure.startsWith('/v1/sidecars/')) {
        return 'sidecars'
    }
    return undefined
}

/** Deployment identity and runtime metadata returned by `meta.deployment`. */
export const runtimeDeploymentSchema = z.object({
    organizationId: z.uuid(),
    projectId: z.string(),
    environmentId: z.uuid(),
    environment: z.string(),
    deploymentId: z.string(),
    serviceId: z.string(),
    node: z.string(),
    release: z.string().nullable(),
    image: z.string().nullable(),
    replicas: z.number().int().nonnegative().nullable(),
    startedAt: z.iso.datetime().nullable(),
})

export type RuntimeDeployment = z.infer<typeof runtimeDeploymentSchema>

/**
 * Effective quota source visible to runtime callers. `runtime_defaults` is the
 * honest answer only when no policy exists or policy sync is disabled; a
 * failed policy lookup is a typed unavailable error, never this source.
 */
export const runtimeQuotaPolicySourceSchema = z.enum([
    'runtime_defaults',
    'runtime_policy',
])

export const runtimeQuotaScopeKindSchema = z.enum([
    'organization',
    'project',
    'environment',
    'service',
    'workload',
])

export const runtimeQuotaLimitsSchema = z.object({
    requestWindowMs: z.number().int().positive(),
    requestMax: z.number().int().positive(),
    mutationWindowMs: z.number().int().positive(),
    mutationMax: z.number().int().positive(),
    maxConcurrency: z.number().int().positive(),
    maxStreams: z.number().int().positive(),
})

/** Effective quota limits plus optional persisted-policy metadata. */
export const runtimeQuotaSummarySchema = runtimeQuotaLimitsSchema.extend({
    source: runtimeQuotaPolicySourceSchema,
    policyId: z.string().nullable().optional(),
    scopeKind: runtimeQuotaScopeKindSchema.nullable().optional(),
    scopeRef: z.string().nullable().optional(),
    revision: z.number().int().positive().nullable().optional(),
    fetchedAt: z.iso.datetime().optional(),
    leaseRetryAfterMs: z.number().int().nonnegative().optional(),
})

export type RuntimeQuotaPolicySource = z.infer<
    typeof runtimeQuotaPolicySourceSchema
>

export type RuntimeQuotaSummary = z.infer<typeof runtimeQuotaSummarySchema>

/** Effective policy summary advertised by `meta.whoami`. */
export const runtimeEffectivePolicySummarySchema = z.object({
    allowedFeatures: z.array(z.string()),
    deniedProcedures: z.array(z.string()),
    allowedScopes: z.array(z.string()),
    scopeKind: z.string().optional(),
    scopeRef: z.string().nullable().optional(),
    revision: z.number().int().positive().optional(),
})

export type RuntimeEffectivePolicySummary = z.infer<
    typeof runtimeEffectivePolicySummarySchema
>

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
    organizationId: z.uuid().optional(),
    environmentId: z.uuid().optional(),
    gen: z.number().int().positive().optional(),
    exp: z.number().int().nonnegative().optional(),
    jti: z.string().min(1).optional(),
    aud: z.literal('deployer-runtime').optional(),
    nodes: z.array(z.string().min(1)).min(1).optional(),
    features: z.array(runtimeFeatureSchema).optional(),
    effectivePolicy: runtimeEffectivePolicySummarySchema.optional(),
    quota: runtimeQuotaSummarySchema.optional(),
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
