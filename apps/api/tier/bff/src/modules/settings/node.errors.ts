import { domainError } from '@n0safe-labs/effect-core'

/**
 * A node database URL is a credential and a restart-time commitment.
 *
 * Reading it back is masked, but writing one (or probing one) can redirect the
 * platform's global Postgres. The dashboard already treats a passkey step-up as
 * the proof for credential reveals; this is the same proof for a credential
 * write. The BFF asks identity about the CALLER's session (`stepUpContract.status`),
 * so a stale or TOTP-only proof cannot be replayed here.
 */
export class SettingsNodeStepUpRequired extends domainError(
    'SettingsNodeStepUpRequired',
    'forbidden'
)() {
    override publicMessage() {
        return 'Changing or testing the node database URL needs a passkey step-up. Verify your identity and retry.'
    }
}
