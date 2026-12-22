import { ORPCError } from '@orpc/client'

import { domainError } from '@n0safe-labs/effect-core'

export class RuntimeAppGovernanceInvalidError extends domainError(
    'RuntimeAppGovernanceInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export class RuntimeAppGovernanceNotFoundError extends domainError(
    'RuntimeAppGovernanceNotFoundError',
    'not_found'
)<{ readonly resource: string; readonly id: string }>() {
    override publicMessage() {
        return `That ${this.resource} does not exist in this organization.`
    }
}

export class RuntimeAppGovernanceConflictError extends domainError(
    'RuntimeAppGovernanceConflictError',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export const NODE_AGENT_ADMIN_SOCKET_DEPENDENCY =
    'node-admin-transport' as const
export const NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH =
    'Mount NODE_AGENT_ADMIN_SOCKETS (JSON map of nodeId to admin socket path) or NODE_AGENT_ADMIN_SOCKET (default: /var/run/deployer/node-agent-admin.sock) into the runtime service and retry; otherwise run the node-agent admin CLI on the node host.' as const

export type RuntimeGovernanceErrorPayload = {
    readonly statusCode: number
    readonly code: string
    readonly message: string
    readonly orpcCode: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}

export function runtimeGovernanceDependencyUnavailableError(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
    readonly message?: string
}): ORPCError<
    'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
    RuntimeGovernanceErrorPayload
> {
    const message =
        input.message ??
        `Runtime governance dependency '${input.dependency}' is unavailable (${input.reason}). ${input.manualPath}`
    return new ORPCError('RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE', {
        message,
        data: {
            statusCode: 503,
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            message,
            orpcCode: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            dependency: input.dependency,
            manualPath: input.manualPath,
            reason: input.reason,
        },
    })
}

export function runtimeGovernancePreconditionError(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
    readonly message?: string
}): ORPCError<
    'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
    RuntimeGovernanceErrorPayload
> {
    const message =
        input.message ??
        `Runtime governance precondition failed: ${input.reason} (${input.dependency}). ${input.manualPath}`
    return new ORPCError('RUNTIME_GOVERNANCE_PRECONDITION_FAILED', {
        message,
        data: {
            statusCode: 412,
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            message,
            orpcCode: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            dependency: input.dependency,
            manualPath: input.manualPath,
            reason: input.reason,
        },
    })
}
