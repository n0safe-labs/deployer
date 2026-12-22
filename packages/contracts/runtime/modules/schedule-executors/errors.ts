import z from 'zod/v4'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils/builder/core/error-builder'

export const scheduleExecutorRefusedPayloadSchema = z.object({
    code: z.string(),
    message: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type ScheduleExecutorRefusedPayload = z.output<
    typeof scheduleExecutorRefusedPayloadSchema
>

export const scheduleExecutorDependencyMissingPayloadSchema = z.object({
    code: z.literal('dependency_missing'),
    message: z.string(),
    reason: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
})
export type ScheduleExecutorDependencyMissingPayload = z.output<
    typeof scheduleExecutorDependencyMissingPayloadSchema
>

export const scheduleExecutorUpstreamFailedPayloadSchema = z.object({
    code: z.literal('upstream_failed'),
    message: z.string(),
    reason: z.string(),
    provider: z.enum(['kubernetes', 'nomad']),
    operation: z.string(),
    status: z.number().int().nullable(),
})
export type ScheduleExecutorUpstreamFailedPayload = z.output<
    typeof scheduleExecutorUpstreamFailedPayloadSchema
>

export const scheduleExecutorIdempotencyConflictPayloadSchema = z.object({
    code: z.literal('idempotency_conflict'),
    message: z.string(),
    reason: z.string(),
    operation: z.string(),
    idempotencyKey: z.string(),
})
export type ScheduleExecutorIdempotencyConflictPayload = z.output<
    typeof scheduleExecutorIdempotencyConflictPayloadSchema
>

export const SCHEDULE_EXECUTOR_REFUSED_CODE = 'SCHEDULE_EXECUTOR_REFUSED'
export const SCHEDULE_EXECUTOR_DEPENDENCY_MISSING_CODE =
    'SCHEDULE_EXECUTOR_DEPENDENCY_MISSING'
export const SCHEDULE_EXECUTOR_UPSTREAM_FAILED_CODE =
    'SCHEDULE_EXECUTOR_UPSTREAM_FAILED'
export const SCHEDULE_EXECUTOR_IDEMPOTENCY_CONFLICT_CODE =
    'SCHEDULE_EXECUTOR_IDEMPOTENCY_CONFLICT'

export function scheduleExecutorRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SCHEDULE_EXECUTOR_REFUSED_CODE)
        .message('Schedule executor request was refused')
        .status(400)
        .data(scheduleExecutorRefusedPayloadSchema)
}

export function scheduleExecutorDependencyMissingError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SCHEDULE_EXECUTOR_DEPENDENCY_MISSING_CODE)
        .message('Schedule executor dependency is missing')
        .status(424)
        .data(scheduleExecutorDependencyMissingPayloadSchema)
}

export function scheduleExecutorUpstreamFailedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SCHEDULE_EXECUTOR_UPSTREAM_FAILED_CODE)
        .message('Schedule executor upstream provider failed')
        .status(502)
        .data(scheduleExecutorUpstreamFailedPayloadSchema)
}

export function scheduleExecutorIdempotencyConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SCHEDULE_EXECUTOR_IDEMPOTENCY_CONFLICT_CODE)
        .message('Idempotency key was reused with a different request')
        .status(409)
        .data(scheduleExecutorIdempotencyConflictPayloadSchema)
}
