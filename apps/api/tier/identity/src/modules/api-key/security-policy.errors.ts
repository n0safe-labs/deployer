import { domainError } from '@n0safe-labs/effect-core'

/** The policy could not be read or written; the transport answers a dependency failure, never a silent default. */
export class SecurityPolicyUnavailable extends domainError(
    'SecurityPolicyUnavailable',
    'dependency_missing'
)<{ readonly reason?: string }>() {
    override publicMessage(): string {
        return this.reason ?? 'The security policy is temporarily unavailable'
    }
}

/** A policy the platform cannot enforce as written (an unknown role). */
export class SecurityPolicyInvalid extends domainError(
    'SecurityPolicyInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/**
 * The caller may not change the platform-wide factor policy.
 *
 * This is a role rule, not a capability one: the policy is what the capability gate enforces,
 * so an administrator of settings must not be able to widen or narrow it for every account.
 */
export class SecurityPolicyForbidden extends domainError(
    'SecurityPolicyForbidden',
    'forbidden'
)() {
    override publicMessage(): string {
        return 'only a platform administrator may change the MFA policy'
    }
}
