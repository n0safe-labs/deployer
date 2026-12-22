import z from 'zod/v4'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils/builder/core/error-builder'

export const composeRuntimeUnavailablePayloadSchema = z.object({
    code: z.literal('compose_runtime_unavailable'),
    message: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
})
export type ComposeRuntimeUnavailablePayload = z.output<
    typeof composeRuntimeUnavailablePayloadSchema
>

export const composeStackPartialFailurePayloadSchema = z.object({
    code: z.literal('compose_stack_partial_failure'),
    message: z.string(),
    stackId: z.uuid(),
    operationId: z.uuid(),
    succeeded: z.array(z.string()),
    failed: z.array(
        z.object({
            service: z.string(),
            error: z.string(),
        })
    ),
    reason: z.string(),
})
export type ComposeStackPartialFailurePayload = z.output<
    typeof composeStackPartialFailurePayloadSchema
>

export const composeStackOwnershipConflictPayloadSchema = z.object({
    code: z.literal('compose_stack_ownership_conflict'),
    message: z.string(),
    resource: z.string(),
    owner: z.string(),
})
export type ComposeStackOwnershipConflictPayload = z.output<
    typeof composeStackOwnershipConflictPayloadSchema
>

export const composeStackGitSyncUnsupportedPayloadSchema = z.object({
    code: z.literal('compose_stack_git_sync_unsupported'),
    message: z.string(),
    provider: z.string().nullable(),
    manualPath: z.string(),
})
export type ComposeStackGitSyncUnsupportedPayload = z.output<
    typeof composeStackGitSyncUnsupportedPayloadSchema
>

export const composeStackIdempotencyConflictPayloadSchema = z.object({
    code: z.literal('compose_stack_idempotency_conflict'),
    message: z.string(),
    action: z.string(),
    existingAction: z.string(),
})
export type ComposeStackIdempotencyConflictPayload = z.output<
    typeof composeStackIdempotencyConflictPayloadSchema
>

export const COMPOSE_RUNTIME_UNAVAILABLE_CODE = 'COMPOSE_RUNTIME_UNAVAILABLE'
export const COMPOSE_STACK_PARTIAL_FAILURE_CODE =
    'COMPOSE_STACK_PARTIAL_FAILURE'
export const COMPOSE_STACK_OWNERSHIP_CONFLICT_CODE =
    'COMPOSE_STACK_OWNERSHIP_CONFLICT'
export const COMPOSE_STACK_GIT_SYNC_UNSUPPORTED_CODE =
    'COMPOSE_STACK_GIT_SYNC_UNSUPPORTED'
export const COMPOSE_STACK_IDEMPOTENCY_CONFLICT_CODE =
    'COMPOSE_STACK_IDEMPOTENCY_CONFLICT'

export function composeRuntimeUnavailableError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(COMPOSE_RUNTIME_UNAVAILABLE_CODE)
        .message('Compose runtime is unavailable')
        .status(424)
        .data(composeRuntimeUnavailablePayloadSchema)
}

export function composeStackPartialFailureError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(COMPOSE_STACK_PARTIAL_FAILURE_CODE)
        .message('Compose stack operation partially failed')
        .status(502)
        .data(composeStackPartialFailurePayloadSchema)
}

export function composeStackOwnershipConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(COMPOSE_STACK_OWNERSHIP_CONFLICT_CODE)
        .message('Compose stack resource ownership conflict')
        .status(409)
        .data(composeStackOwnershipConflictPayloadSchema)
}

export function composeStackGitSyncUnsupportedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(COMPOSE_STACK_GIT_SYNC_UNSUPPORTED_CODE)
        .message('Compose stack git sync is unsupported for this provider')
        .status(400)
        .data(composeStackGitSyncUnsupportedPayloadSchema)
}

export function composeStackIdempotencyConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(COMPOSE_STACK_IDEMPOTENCY_CONFLICT_CODE)
        .message('Idempotency key was already used for a different action')
        .status(409)
        .data(composeStackIdempotencyConflictPayloadSchema)
}
