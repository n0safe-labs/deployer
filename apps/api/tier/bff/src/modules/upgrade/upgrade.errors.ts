import { domainError } from '@n0safe-labs/effect-core'

/**
 * A mutation reached the service without the operator's explicit confirmation.
 *
 * The contract defaults `confirm` to `false`, but the service checks it too:
 * transport validation is one layer, and the rule ("nothing starts a roll
 * silently") must survive a caller that reaches the service directly.
 */
export class UpgradeConfirmationRequired extends domainError(
    'UpgradeConfirmationRequired',
    'validation'
)<{ readonly action: 'plan' | 'begin' | 'apply' | 'rollback' }>() {
    override publicMessage() {
        return `Confirm the upgrade ${this.action} before it runs.`
    }
}
