import { domainError } from '@n0safe-labs/effect-core'

/** The caller's platform role is below the registry operator ceiling. */
export class RegistryMutationForbidden extends domainError(
    'RegistryMutationForbidden',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The idempotency key was reused with a different payload. */
export class RegistryMutationConflict extends domainError(
    'RegistryMutationConflict',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * A refused external-registry mutation (protected tag, immutable registry, digest
 * mismatch, shared tag/referrer safety, missing blobs). The persisted operation row
 * carries the same code/dependency/detail.
 */
export class RegistryMutationRefused extends domainError(
    'RegistryMutationRefused',
    'conflict'
)<{
    readonly code: string
    readonly dependency: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return `Registry mutation refused (${this.code}): ${this.reason}${
            this.dependency === null ? '' : ` [dependency: ${this.dependency}]`
        }`
    }
}

/**
 * An external dependency (registry auth/network/upstream, or the mutation ledger)
 * could not be reached or used. The message names the dependency and the manual path.
 */
export class RegistryMutationDependencyRefused extends domainError(
    'RegistryMutationDependencyRefused',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Registry mutation dependency unavailable (${this.code}): ${this.reason} [dependency: ${this.dependency}]`
    }
}

/** The operation ledger could not be read or written; nothing is reported as success. */
export class RegistryMutationLedgerUnavailable extends domainError(
    'RegistryMutationLedgerUnavailable',
    'bad_gateway'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
