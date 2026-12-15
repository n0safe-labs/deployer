import { domainError } from '@n0safe-labs/effect-core'

/** Typed failure when the Postgres credential projection cannot be read/written. */
export class WorkloadCredentialStoreError extends domainError(
    'WorkloadCredentialStoreError',
    'dependency_missing'
)<{
    readonly operation: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload credential store failed during ${this.operation}: ${this.reason}`
    }
}

/** Typed failure when the admin node-agent socket, agent or sync rejects. */
export class WorkloadCredentialSyncError extends domainError(
    'WorkloadCredentialSyncError',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload credential sync to the node agent failed: ${this.reason}`
    }
}

/** Typed failure when revoking a credential id that does not exist. */
export class WorkloadCredentialNotFoundError extends domainError(
    'WorkloadCredentialNotFoundError',
    'not_found'
)<{
    readonly credentialId: string
}>() {
    override publicMessage() {
        return `Workload credential '${this.credentialId}' was not found`
    }
}
