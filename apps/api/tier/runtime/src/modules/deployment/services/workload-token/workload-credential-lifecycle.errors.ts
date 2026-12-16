import { domainError } from '@n0safe-labs/effect-core'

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
