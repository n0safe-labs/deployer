import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not read or change identity providers / SCIM tokens. */
export class SsoForbidden extends domainError('SsoForbidden', 'forbidden')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The provider body is not usable (bad domain, two catch-alls, unknown role, …). */
export class SsoInvalid extends domainError('SsoInvalid', 'validation')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class SsoNotFound extends domainError('SsoNotFound', 'not_found')<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `SSO provider "${this.id}" was not found`
    }
}

/** The discovery document could not be reached, was unsafe, or was incomplete. */
export class SsoDiscoveryFailed extends domainError(
    'SsoDiscoveryFailed',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class SsoRepositoryFailure extends Data.TaggedError(
    'SsoRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type SsoFailure =
    | SsoForbidden
    | SsoInvalid
    | SsoNotFound
    | SsoDiscoveryFailed
    | SsoRepositoryFailure
