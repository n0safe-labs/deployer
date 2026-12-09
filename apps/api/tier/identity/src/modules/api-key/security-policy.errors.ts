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
