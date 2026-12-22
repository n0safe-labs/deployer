import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not mint a key at or above its own capability, or does not own the key it named. */
export class ApiKeyForbidden extends domainError(
    'ApiKeyForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The requested role or lifetime is not usable. */
export class ApiKeyInvalid extends domainError('ApiKeyInvalid', 'validation')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ApiKeyNotFound extends domainError('ApiKeyNotFound', 'not_found')<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `api key "${this.id}" was not found`
    }
}

/** The key's CIDR allowlist is not a valid list of canonical IPs/CIDRs (`H06`). */
export class ApiKeyIpAllowlistInvalid extends domainError(
    'ApiKeyIpAllowlistInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicData() {
        return { code: 'invalid_ip_allowlist', reason: this.reason }
    }
    override publicMessage() {
        return `invalid_ip_allowlist: ${this.reason}`
    }
}

/** A database or auth call failed. The boundary answers it as an internal error. */
export class ApiKeyRepositoryFailure extends Data.TaggedError(
    'ApiKeyRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type ApiKeyFailure =
    | ApiKeyForbidden
    | ApiKeyInvalid
    | ApiKeyIpAllowlistInvalid
    | ApiKeyNotFound
    | ApiKeyRepositoryFailure
