import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not hand out what they were asked to hand out (`SEC-054`). */
export class GrantForbidden extends domainError('GrantForbidden', 'forbidden')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The authorization source could not answer (`SEC-055`).
 *
 * A 424 on the wire today (`dependency_missing`); the transport's 503 mapping is `SEC-057`'s table in
 * `@deployer/nest-effect/authz`. What matters here is that it is a FAILURE, never an empty capability set.
 */
export class GrantUnavailable extends domainError(
    'GrantUnavailable',
    'dependency_missing'
)<{ readonly reason?: string }>() {
    override publicMessage() {
        return this.reason ?? 'Authorization is temporarily unavailable'
    }
}
