import { domainError } from '@n0safe-labs/effect-core'

/**
 * Revealing a rotated credential is a one-time credential disclosure.
 *
 * The BFF refuses it unless the caller's session just passed a CRITICAL
 * (passkey) step-up. The runtime still owns the reveal and its tenancy rules;
 * this gate is the additional proof the screen asks for before the sealed value
 * crosses the boundary.
 */
export class SecretRotationStepUpRequired extends domainError(
    'SecretRotationStepUpRequired',
    'forbidden'
)() {
    override publicMessage() {
        return 'Revealing a rotated credential needs a passkey step-up. Verify your identity and retry.'
    }
}

/**
 * The identity step-up check could not be reached.
 *
 * A reveal must not silently skip the gate when its dependency is down: the
 * caller gets a typed failure, and the sealed credential stays sealed.
 */
export class SecretRotationStepUpUnavailable extends domainError(
    'SecretRotationStepUpUnavailable',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'Revealing a rotated credential needs the identity step-up check, but the identity service could not be reached. Try again when identity is available.'
    }
}
