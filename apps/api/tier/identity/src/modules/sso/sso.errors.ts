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

/** The provider body is not usable (bad domain, two catch-alls, unknown role, ceiling, …). */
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

/** The SAML metadata document or explicit SAML configuration is incomplete or invalid. */
export class SsoSamlConfigInvalid extends domainError(
    'SsoSamlConfigInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The provider catalogue changed, but the running auth runtime cannot hot-swap its static Better Auth handler.
 * Callers receive this typed refusal (or the reload result variant) rather than a fake success.
 */
export class SsoRestartRequired extends domainError(
    'SsoRestartRequired',
    'conflict'
)<{
    readonly reason: string
    readonly pendingProviderIds?: readonly string[]
}>() {
    override publicData() {
        return {
            code: 'restart_required',
            reason: this.reason,
            ...(this.pendingProviderIds === undefined
                ? {}
                : { pendingProviderIds: [...this.pendingProviderIds] }),
        }
    }
    override publicMessage() {
        return this.reason
    }
}

/** DNS answered but the TXT record did not contain the challenge token. */
export class SsoDomainVerificationFailed extends domainError(
    'SsoDomainVerificationFailed',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** DNS resolution for a domain challenge failed or timed out (typed dependency refusal naming DNS). */
export class SsoDnsUnavailable extends domainError(
    'SsoDnsUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class SsoDomainVerificationNotFound extends domainError(
    'SsoDomainVerificationNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `SSO domain verification "${this.id}" was not found`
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
    | SsoSamlConfigInvalid
    | SsoRestartRequired
    | SsoDomainVerificationFailed
    | SsoDnsUnavailable
    | SsoDomainVerificationNotFound
    | SsoRepositoryFailure
