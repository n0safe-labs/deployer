import z from 'zod/v4'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { redactLogText } from './runtime-app.observability'

import type { RuntimeJobRecord } from './runtime-app.g04.rules'

export const RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES = 65_536
export const RUNTIME_JOB_BACKOFF_BASE_DEFAULT_MS = 5_000
export const RUNTIME_JOB_BACKOFF_MAX_DEFAULT_MS = 300_000
export const RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT = 100
export const RUNTIME_APP_JOBS_RECOVER_LIMIT_MAX = 1_000

export const JOB_EXECUTOR_MANUAL_PATH =
    'Operator → Runtime → jobs (register an executor for this job kind)'
export const PROCESS_ENGINE_MANUAL_PATH =
    'Operator → Runtime → process engine (configure Docker engine / DOCKER_HOST)'
export const NODE_ADMIN_SOCKET_MANUAL_PATH =
    'Mount NODE_AGENT_ADMIN_SOCKETS (JSON map nodeId -> admin socket path) or NODE_AGENT_ADMIN_SOCKET for the target node'

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/

export function sanitizeJobError(value: string, maxLength = 500): string {
    return redactLogText(value).slice(0, maxLength)
}

/** Exponential backoff bounded by max; attempt 1 uses the base delay. */
export function computeJobBackoffMs(
    attempts: number,
    baseMs?: number,
    maxMs?: number
): number {
    const base =
        typeof baseMs === 'number' && Number.isFinite(baseMs) && baseMs > 0
            ? Math.floor(baseMs)
            : RUNTIME_JOB_BACKOFF_BASE_DEFAULT_MS
    const max =
        typeof maxMs === 'number' && Number.isFinite(maxMs) && maxMs > 0
            ? Math.floor(maxMs)
            : RUNTIME_JOB_BACKOFF_MAX_DEFAULT_MS
    const attempt =
        Number.isFinite(attempts) && attempts >= 1 ? Math.floor(attempts) : 1
    const exponent = Math.min(attempt - 1, 30)
    return Math.min(max, base * 2 ** exponent)
}

export function clampJobBatchLimit(
    limit: number | undefined,
    fallback = RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT
): number {
    if (typeof limit !== 'number' || !Number.isFinite(limit)) return fallback
    const truncated = Math.trunc(limit)
    if (truncated < 1) return fallback
    return Math.min(RUNTIME_APP_JOBS_RECOVER_LIMIT_MAX, truncated)
}

export const scheduleJobPayloadSchema = z.object({
    scheduleId: z.uuid(),
    runId: z.uuid(),
    trigger: z.enum(['manual', 'schedule']),
    command: z.array(z.string().min(1).max(4096)).min(1).max(64),
    image: z
        .string()
        .min(1)
        .max(512)
        .regex(/^[^\s@]+$/),
    imageDigest: z.string().regex(DIGEST_PATTERN),
    scheduledFor: z.string().nullable(),
})

export type ScheduleJobPayload = z.infer<typeof scheduleJobPayloadSchema>

export const taskJobPayloadSchema = z.object({
    kind: z.literal('task'),
    command: z.array(z.string().min(1).max(4096)).min(1).max(64),
    image: z
        .string()
        .min(1)
        .max(512)
        .regex(/^[^\s@]+$/)
        .optional(),
    imageDigest: z.string().regex(DIGEST_PATTERN).optional(),
    env: z
        .record(z.string().min(1).max(256), z.string().max(8192))
        .refine((value) => Object.keys(value).length <= 64)
        .optional(),
    timeoutMs: z.number().int().min(100).max(300_000).optional(),
})

export type TaskJobPayload = z.infer<typeof taskJobPayloadSchema>

export type ClassifiedJobPayload =
    | { readonly kind: 'schedule'; readonly payload: ScheduleJobPayload }
    | { readonly kind: 'task'; readonly payload: TaskJobPayload }
    | {
          readonly kind: 'node-task'
          readonly targetNodeId: string | null
      }
    | {
          readonly kind: 'unsupported'
          readonly code: 'unsupported_job_kind' | 'invalid_job_payload'
          readonly message: string
      }

export function isNodeTargetedJobPayload(
    payload: Record<string, unknown>
): boolean {
    return (
        payload.kind === 'node-task' ||
        payload.placement === 'node' ||
        payload.target === 'node'
    )
}

/**
 * Classify a persisted job payload. Unknown fields (including any tenant
 * fields planted in the payload) are ignored; tenant scope always comes from
 * the persisted job row.
 */
export function classifyJobPayload(
    payload: Record<string, unknown>
): ClassifiedJobPayload {
    if (isNodeTargetedJobPayload(payload)) {
        const target =
            typeof payload.nodeId === 'string' && payload.nodeId.trim() !== ''
                ? payload.nodeId
                : typeof payload.target === 'string' &&
                    payload.target !== 'node'
                  ? payload.target
                  : null
        return { kind: 'node-task', targetNodeId: target }
    }
    const rawKind = payload.kind
    if (rawKind === 'task') {
        const parsed = taskJobPayloadSchema.safeParse(payload)
        if (!parsed.success) {
            return {
                kind: 'unsupported',
                code: 'invalid_job_payload',
                message: 'Invalid task job payload',
            }
        }
        return { kind: 'task', payload: parsed.data }
    }
    if (rawKind !== undefined && rawKind !== 'schedule') {
        return {
            kind: 'unsupported',
            code: 'unsupported_job_kind',
            message: 'Unsupported job kind',
        }
    }
    const parsed = scheduleJobPayloadSchema.safeParse(payload)
    if (parsed.success) {
        return { kind: 'schedule', payload: parsed.data }
    }
    return rawKind === 'schedule'
        ? {
              kind: 'unsupported',
              code: 'invalid_job_payload',
              message: 'Invalid schedule job payload',
          }
        : {
              kind: 'unsupported',
              code: 'unsupported_job_kind',
              message: 'Unsupported job kind',
          }
}

export function scheduleJobPayloadFor(
    payload: Record<string, unknown>
): ScheduleJobPayload | null {
    const parsed = scheduleJobPayloadSchema.safeParse(payload)
    return parsed.success ? parsed.data : null
}

/** Synthetic workload claims derived only from the persisted job row. */
export function syntheticJobClaims(
    row: Pick<
        RuntimeJobRecord,
        | 'id'
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'environment'
        | 'serviceId'
        | 'deploymentId'
        | 'workloadId'
        | 'nodeId'
    >
): WorkloadAssertionClaims {
    const environment =
        row.environment.trim().length > 0 ? row.environment : 'unknown'
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: row.workloadId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        node: row.nodeId ?? 'local',
        projectId: row.projectId ?? ZERO_UUID,
        organizationId: row.organizationId,
        environment,
        environmentId: row.environmentId ?? ZERO_UUID,
        scopes: [],
        act: 'node-agent',
        jti: `job:${row.id}`,
        requestId: `job:${row.id}`,
        traceparent: null,
        iat: 0,
        exp: 0,
    }
}

export type ExecutorFailureInput = {
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly retryable: boolean
    readonly detailMessage?: string
}

/** Typed refusal/error from a job executor; worker decides retry vs dead-letter. */
export class ExecutorFailure extends Error {
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly retryable: boolean

    constructor(input: ExecutorFailureInput) {
        super(
            sanitizeJobError(
                input.detailMessage ?? input.code.replaceAll('_', ' '),
                200
            )
        )
        this.name = 'ExecutorFailure'
        this.code = input.code
        this.dependency = input.dependency
        this.manualPath = input.manualPath
        this.retryable = input.retryable
    }
}

export function executorFailureErrorString(failure: ExecutorFailure): string {
    return sanitizeJobError(
        `${failure.code}: ${failure.message} [dependency: ${failure.dependency}; manual path: ${failure.manualPath}]`,
        500
    )
}

export function executorFailureResult(failure: ExecutorFailure): {
    readonly refusal: {
        readonly code: string
        readonly dependency: string
        readonly manualPath: string
        readonly message: string
    }
} {
    return {
        refusal: {
            code: failure.code,
            dependency: failure.dependency,
            manualPath: failure.manualPath,
            message: failure.message,
        },
    }
}
