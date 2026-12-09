import { domainError } from '@n0safe-labs/effect-core'

/**
 * Revealing a managed database's connection string is a credential disclosure.
 *
 * The BFF refuses it unless the caller's session just passed a CRITICAL (passkey)
 * step-up. The runtime still owns the reveal and its tenancy rules; this gate is
 * the additional proof the screen asks for before the one-shot value crosses the
 * boundary.
 */
export class DatabaseRevealStepUpRequired extends domainError(
    'DatabaseRevealStepUpRequired',
    'forbidden'
)() {
    override publicMessage() {
        return 'Revealing a connection string needs a passkey step-up. Verify your identity and retry.'
    }
}
