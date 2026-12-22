import { oc } from '@orpc/contract'
import { Context, Effect, Result } from 'effect'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import type { ServiceClientShape } from '@deployer/shared/server'

import { canonicalJson, sha256Hex } from './runtime-app.g04.rules'

export const RUNTIME_APP_PROCESS_APPROVAL_DEPENDENCY = 'approval-workflow'
export const RUNTIME_APP_PROCESS_APPROVAL_MANUAL_PATH =
    'Operator → Approvals → approve this process action with a second admin and retry'

export const RUNTIME_APP_PROCESS_CREATE_ACTION = 'processes.create'
export const RUNTIME_APP_PROCESS_EXEC_ACTION = 'processes.exec'
export const RUNTIME_APP_PROCESS_CREATE_PERMISSION = 'container:write'
export const RUNTIME_APP_PROCESS_EXEC_PERMISSION = 'container:exec'

export type RuntimeAppProcessApprovalActionType =
    | typeof RUNTIME_APP_PROCESS_CREATE_ACTION
    | typeof RUNTIME_APP_PROCESS_EXEC_ACTION

export type RuntimeAppProcessApprovalPermission =
    | typeof RUNTIME_APP_PROCESS_CREATE_PERMISSION
    | typeof RUNTIME_APP_PROCESS_EXEC_PERMISSION

export type RuntimeAppProcessApprovalRefusalReason =
    | 'approval_required'
    | 'approval_policy_missing'
    | 'approval_expired'
    | 'approval_already_consumed'
    | 'approval_denied'

export type RuntimeAppProcessApprovalInput = {
    readonly requesterId: string
    readonly actionType: RuntimeAppProcessApprovalActionType
    readonly actionId: string
    readonly resourceHash: string
    readonly permission: RuntimeAppProcessApprovalPermission
}

export type RuntimeAppProcessApprovalResult =
    | { readonly allowed: true }
    | {
          readonly allowed: false
          readonly reason: RuntimeAppProcessApprovalRefusalReason
          readonly message: string
          readonly cause?: string | null
      }

export type RuntimeAppProcessApprovalPortShape = {
    readonly requireAction: (
        input: RuntimeAppProcessApprovalInput
    ) => Effect.Effect<RuntimeAppProcessApprovalResult>
}

/**
 * Wire shape of the identity service's action-bound peer guard
 * (`approval.requireAction`, POST `/require-action`). Declared locally because a
 * service imports only its own contract package; path and body stay byte-for-byte
 * equal to `@deployer/identity-contracts/modules/approval`.
 */
const approvalRequireActionInputSchema = z.object({
    requesterId: z.string().min(1),
    actionType: z.string().trim().min(1).max(128),
    actionId: z.string().trim().min(1).max(512),
    resourceHash: z.string().trim().min(1).max(256),
    permission: z.string().min(3).optional(),
})

const approvalRequireActionContract = oc.router({
    requireAction: route({
        method: 'POST',
        path: '/require-action',
    })
        .input((b) => b.body(approvalRequireActionInputSchema))
        .output(z.object({ allowed: z.literal(true) }))
        .build(),
})

type ProcessScopeClaims = Pick<
    WorkloadAssertionClaims,
    | 'organizationId'
    | 'projectId'
    | 'environmentId'
    | 'environment'
    | 'serviceId'
    | 'deploymentId'
    | 'sub'
>

function processScopeFor(claims: ProcessScopeClaims) {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
    }
}

export type RuntimeAppProcessCreateApprovalResource = {
    readonly claims: ProcessScopeClaims
    readonly name: string
    readonly image: string
    readonly command: readonly string[]
    readonly env?: Readonly<Record<string, string>> | undefined
    readonly ttlSeconds: number
}

/**
 * Canonical resource binding for a process-create approval: anchors the exact
 * tenant/workload scope, stable process name (actionId), image, command, env
 * and TTL. Requesters must file the matching `actionType`/`actionId`/`resourceHash`.
 */
export function processCreateResourceHash(
    input: RuntimeAppProcessCreateApprovalResource
): string {
    return sha256Hex(
        canonicalJson({
            actionType: RUNTIME_APP_PROCESS_CREATE_ACTION,
            actionId: input.name,
            scope: processScopeFor(input.claims),
            name: input.name,
            image: input.image,
            command: [...input.command],
            env: { ...(input.env ?? {}) },
            ttlSeconds: input.ttlSeconds,
        })
    )
}

export type RuntimeAppProcessExecApprovalResource = {
    readonly claims: ProcessScopeClaims
    readonly processId: string
    readonly command: readonly string[]
    readonly timeoutMs: number
    readonly maxOutputBytes: number
}

/**
 * Canonical resource binding for a process-exec approval: anchors the workload
 * scope, process id (actionId), command digest and execution bounds.
 */
export function processExecResourceHash(
    input: RuntimeAppProcessExecApprovalResource
): string {
    const commandDigest = sha256Hex(canonicalJson([...input.command]))
    return sha256Hex(
        canonicalJson({
            actionType: RUNTIME_APP_PROCESS_EXEC_ACTION,
            actionId: input.processId,
            scope: processScopeFor(input.claims),
            processId: input.processId,
            commandDigest,
            timeoutMs: input.timeoutMs,
            maxOutputBytes: input.maxOutputBytes,
        })
    )
}

function errorMessageOf(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function refusalMessageOf(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null && 'data' in cause) {
        const data = (cause as { readonly data?: unknown }).data
        if (typeof data === 'object' && data !== null && 'message' in data) {
            const message = (data as { readonly message?: unknown }).message
            if (typeof message === 'string' && message.length > 0) {
                return message.slice(0, 500)
            }
        }
    }
    return errorMessageOf(cause)
}

function approvalRefusalReason(
    message: string
): RuntimeAppProcessApprovalRefusalReason {
    if (message.includes('approval_policy_missing')) {
        return 'approval_policy_missing'
    }
    if (message.includes('approval_expired')) return 'approval_expired'
    if (message.includes('approval_already_consumed')) {
        return 'approval_already_consumed'
    }
    if (
        message.includes('approval_required') ||
        /approval required/i.test(message)
    ) {
        return 'approval_required'
    }
    return 'approval_denied'
}

/**
 * Action-bound approval port for process create/exec: asks identity's peer
 * guard as the system (claim subject bound to the workload requester), consumes
 * the exact action approval once, and maps every refusal/unavailability to a
 * typed fail-closed result.
 */
export class RuntimeAppProcessApprovalPort extends Context.Service<
    RuntimeAppProcessApprovalPort,
    RuntimeAppProcessApprovalPortShape
>()('runtime/RuntimeAppProcessApprovalPort') {
    static readonly live = class RuntimeAppProcessApprovalPortImpl implements RuntimeAppProcessApprovalPortShape {
        constructor(
            private readonly services: ServiceClientShape,
            private readonly secrets: PlatformSecretShape
        ) {}

        requireAction(
            input: RuntimeAppProcessApprovalInput
        ): ReturnType<RuntimeAppProcessApprovalPortShape['requireAction']> {
            const { services, secrets } = this
            return Effect.gen(function* () {
                const secret = yield* secrets.get()
                if (secret === null || secret.trim().length === 0) {
                    return {
                        allowed: false as const,
                        reason: 'approval_denied' as const,
                        message:
                            'Approval cannot be checked: the platform secret is unavailable',
                        cause: 'platform_secret_unavailable',
                    }
                }
                let token: string
                try {
                    token = signSystemActorClaim(
                        {
                            source: 'runtime-app-process',
                            subject: input.requesterId,
                            aud: 'identity',
                        },
                        secret
                    )
                } catch (cause) {
                    return {
                        allowed: false as const,
                        reason: 'approval_denied' as const,
                        message: `Approval cannot be checked: ${errorMessageOf(cause)}`,
                        cause: 'system_actor_sign_failed',
                    }
                }
                const outcome = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            await services
                                .systemActorClientFor(
                                    'identity',
                                    approvalRequireActionContract,
                                    token
                                )
                                .requireAction({
                                    requesterId: input.requesterId,
                                    actionType: input.actionType,
                                    actionId: input.actionId,
                                    resourceHash: input.resourceHash,
                                    permission: input.permission,
                                })
                            signal.throwIfAborted()
                            return true
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Result.isSuccess(outcome)) {
                    return { allowed: true as const }
                }
                const detail = refusalMessageOf(outcome.failure)
                return {
                    allowed: false as const,
                    reason: approvalRefusalReason(detail),
                    message:
                        detail.length > 0
                            ? detail
                            : 'Approval check failed: identity refused the action',
                    cause:
                        detail.length > 0
                            ? detail
                            : 'identity_unreachable_or_refused',
                }
            })
        }
    }
}
