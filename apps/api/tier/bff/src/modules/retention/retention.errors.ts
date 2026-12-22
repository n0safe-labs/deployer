import { domainError } from '@n0safe-labs/effect-core'

/** A policy id does not exist inside the active organization. */
export class RuntimeLogRetentionPolicyNotFoundError extends domainError(
    'RuntimeLogRetentionPolicyNotFoundError',
    'not_found'
)<{ readonly policyId: string | null; readonly scopeKey: string | null }>() {
    override publicMessage(): string {
        return this.policyId !== null
            ? `Runtime-log retention policy ${this.policyId} does not exist in this organization.`
            : `No runtime-log retention policy is configured for scope ${this.scopeKey ?? 'unknown'}.`
    }
}

/** Direct callers bypass the contract; the service re-validates every write. */
export class RuntimeLogRetentionValidationError extends domainError(
    'RuntimeLogRetentionValidationError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** Direct callers bypass the contract; the service re-validates every write. */
export class RuntimeLogRetentionPolicyValidationError extends domainError(
    'RuntimeLogRetentionPolicyValidationError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** A stored policy row failed re-validation; no deletion happens. */
export class RuntimeLogRetentionPolicyInvalidError extends domainError(
    'RuntimeLogRetentionPolicyInvalidError',
    'validation'
)<{
    readonly policyId: string
    readonly reason: string
    readonly runId: string | null
}>() {
    override publicMessage(): string {
        return `Runtime-log retention policy ${this.policyId} is not usable: ${this.reason}`
    }
}

/** Another worker/replica already holds this scope's lease. */
export class RuntimeLogRetentionRunInProgressError extends domainError(
    'RuntimeLogRetentionRunInProgressError',
    'conflict'
)<{
    readonly scopeKey: string
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: string | null
}>() {
    override publicMessage(): string {
        return `retention_run_in_progress: scope ${this.scopeKey} is leased${this.leaseOwner === null ? '' : ` by ${this.leaseOwner}`}${this.leaseExpiresAt === null ? '' : ` until ${this.leaseExpiresAt}`}.`
    }
}

/** The archive sink dependency is missing/misconfigured or its write failed. */
export class RuntimeLogRetentionArchiveUnavailableError extends domainError(
    'RuntimeLogRetentionArchiveUnavailableError',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
    readonly runId: string | null
}>() {
    override publicMessage(): string {
        return `retention_archive_unavailable: dependency ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }
}

/** A batch checkpoint write or lease renewal found another owner. */
export class RuntimeLogRetentionLeaseLostError extends domainError(
    'RuntimeLogRetentionLeaseLostError',
    'conflict'
)<{
    readonly scopeKey: string
    readonly runId: string | null
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `retention_lease_lost: scope ${this.scopeKey} lease was lost (${this.reason}).`
    }
}
