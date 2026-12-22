import { domainError } from '@n0safe-labs/effect-core'

import { WorkloadCredentialSyncError } from './workload-token.errors'

import type { FleetAdmissionRefusal } from './deployment-fleet-admission.rules'

/** Typed refusal when the target node set is empty or cannot be resolved. */
export class WorkloadCredentialTargetError extends domainError(
    'WorkloadCredentialTargetError',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload credential target resolution failed: ${this.reason}`
    }
}

/** Typed refusal when a renewal/revocation targets an unknown credential. */
export class WorkloadCredentialLifecycleNotFoundError extends domainError(
    'WorkloadCredentialLifecycleNotFoundError',
    'not_found'
)<{
    readonly credentialId: string
}>() {
    override publicMessage() {
        return `Workload credential '${this.credentialId}' was not found`
    }
}

/** Typed refusal when a revoked or non-renewable credential cannot be rotated. */
export class WorkloadCredentialLifecycleConflictError extends domainError(
    'WorkloadCredentialLifecycleConflictError',
    'conflict'
)<{
    readonly credentialId: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload credential '${this.credentialId}' cannot be rotated: ${this.reason}`
    }
}

/** Typed failure when the token file cannot be planned, written or read. */
export class WorkloadTokenFileError extends domainError(
    'WorkloadTokenFileError',
    'dependency_missing'
)<{
    readonly operation: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload token file ${this.operation} failed: ${this.reason}`
    }
}

export type DeploymentFleetAdmissionDependencyCode =
    'node_capacity_unknown' | 'admission_dependency_missing'

/**
 * Typed refusal for fleet allocation/capacity and project quota admission.
 * The error keeps the existing `WorkloadCredentialTargetError` tag so existing
 * gateway/workflow catch paths preserve it, and carries the structured refusal
 * code/fields for clients and tests. `validation` is classified permanent by
 * the deployment queue.
 */
export class DeploymentFleetAdmissionError extends WorkloadCredentialTargetError {
    declare readonly code: Exclude<
        FleetAdmissionRefusal['code'],
        DeploymentFleetAdmissionDependencyCode
    >
    declare readonly nodeId?: string
    declare readonly allocationId?: string
    declare readonly resource?: FleetAdmissionRefusal['resource']
    declare readonly requested?: number
    declare readonly limit?: number
    declare readonly available?: number
    declare readonly dependency?: string
    declare readonly manualPath?: string

    constructor(
        input: FleetAdmissionRefusal & {
            readonly code: Exclude<
                FleetAdmissionRefusal['code'],
                DeploymentFleetAdmissionDependencyCode
            >
        }
    ) {
        super(input)
        this.code = input.code
    }

    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.nodeId === undefined ? {} : { nodeId: this.nodeId }),
            ...(this.allocationId === undefined
                ? {}
                : { allocationId: this.allocationId }),
            ...(this.resource === undefined ? {} : { resource: this.resource }),
            ...(this.requested === undefined
                ? {}
                : { requested: this.requested }),
            ...(this.limit === undefined ? {} : { limit: this.limit }),
            ...(this.available === undefined
                ? {}
                : { available: this.available }),
            ...(this.dependency === undefined
                ? {}
                : { dependency: this.dependency }),
            ...(this.manualPath === undefined
                ? {}
                : { manualPath: this.manualPath }),
        }
    }
}

/**
 * Typed dependency refusal for an unknown node ceiling or an unreadable fleet
 * admission ledger. `dependency_missing` is classified transient/retryable by
 * the deployment queue; the message names the missing dependency and manual
 * path instead of guessing a capacity number.
 */
export class DeploymentFleetAdmissionDependencyError extends WorkloadCredentialSyncError {
    declare readonly code: DeploymentFleetAdmissionDependencyCode
    declare readonly nodeId?: string
    declare readonly allocationId?: string
    declare readonly dependency?: string
    declare readonly manualPath?: string

    constructor(
        input: FleetAdmissionRefusal & {
            readonly code: DeploymentFleetAdmissionDependencyCode
        }
    ) {
        super(input)
        this.code = input.code
    }

    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.nodeId === undefined ? {} : { nodeId: this.nodeId }),
            ...(this.allocationId === undefined
                ? {}
                : { allocationId: this.allocationId }),
            ...(this.dependency === undefined
                ? {}
                : { dependency: this.dependency }),
            ...(this.manualPath === undefined
                ? {}
                : { manualPath: this.manualPath }),
        }
    }
}

export type DeploymentFleetAdmissionFailure =
    DeploymentFleetAdmissionError | DeploymentFleetAdmissionDependencyError

/** Convert a pure evaluator refusal into the typed domain error. */
export function fleetAdmissionErrorForRefusal(
    refusal: FleetAdmissionRefusal
): DeploymentFleetAdmissionFailure {
    if (
        refusal.code === 'node_capacity_unknown' ||
        refusal.code === 'admission_dependency_missing'
    ) {
        return new DeploymentFleetAdmissionDependencyError({
            ...refusal,
            code: refusal.code,
        })
    }
    return new DeploymentFleetAdmissionError({
        ...refusal,
        code: refusal.code,
    })
}
