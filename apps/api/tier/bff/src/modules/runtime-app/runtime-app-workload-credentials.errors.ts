import { domainError } from '@n0safe-labs/effect-core'

/** The credential id does not exist inside the caller's tenant. */
export class RuntimeAppWorkloadCredentialNotFoundError extends domainError(
    'RuntimeAppWorkloadCredentialNotFoundError',
    'not_found'
)<{ readonly credentialId: string }>() {
    override publicMessage() {
        return 'That workload credential does not exist in this organization.'
    }
}

/** A rotate/revoke request is not valid for the credential's current state. */
export class RuntimeAppWorkloadCredentialInvalidError extends domainError(
    'RuntimeAppWorkloadCredentialInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The credential cannot be rotated because its issue metadata is incomplete. */
export class RuntimeAppWorkloadCredentialUnavailableError extends domainError(
    'RuntimeAppWorkloadCredentialUnavailableError',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Workload credential operation unavailable: ${this.reason}`
    }
}

/** A node admin-socket push failed; names the node and socket it tried. */
export class RuntimeAppWorkloadCredentialSyncError extends domainError(
    'RuntimeAppWorkloadCredentialSyncError',
    'dependency_missing'
)<{
    readonly nodeId: string
    readonly adminSocket: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return `Workload credential sync to node ${this.nodeId}${this.adminSocket === null ? '' : ` (admin socket ${this.adminSocket})`} failed: ${this.reason}`
    }
}
