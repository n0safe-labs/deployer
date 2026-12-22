import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/**
 * Typed refusals for organization service accounts (`H06`).
 *
 * Public messages carry the stable refusal token (`service_account_forbidden`,
 * `service_account_revoked`, `service_account_expired`, …) so clients and the auth runtime can
 * branch on an exact name without parsing prose.
 */

export class ServiceAccountForbidden extends domainError(
    'ServiceAccountForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `service_account_forbidden: ${this.reason}`
    }
}

export class ServiceAccountRevoked extends domainError(
    'ServiceAccountRevoked',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `service_account_revoked: ${this.reason}`
    }
}

export class ServiceAccountExpired extends domainError(
    'ServiceAccountExpired',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `service_account_expired: ${this.reason}`
    }
}

export class ServiceAccountInvalid extends domainError(
    'ServiceAccountInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `service_account_invalid: ${this.reason}`
    }
}

export class ServiceAccountNotFound extends domainError(
    'ServiceAccountNotFound',
    'not_found'
)<{
    readonly id: string
    readonly resource?: 'account' | 'token'
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        const resource = this.resource ?? 'account'
        return `service_account_not_found: service account ${resource} "${this.id}" was not found`
    }
}

export class ServiceAccountConflict extends domainError(
    'ServiceAccountConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return `service_account_conflict: ${this.reason}`
    }
}

/** A database call failed. Not a `DomainError`: the boundary answers it as an internal error. */
export class ServiceAccountRepositoryFailure extends Data.TaggedError(
    'ServiceAccountRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type ServiceAccountFailure =
    | ServiceAccountForbidden
    | ServiceAccountRevoked
    | ServiceAccountExpired
    | ServiceAccountInvalid
    | ServiceAccountNotFound
    | ServiceAccountConflict
    | ServiceAccountRepositoryFailure
