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

/**
 * The pre-upgrade platform backup did not complete.
 *
 * `begin` takes a real platform database backup before it asks the
 * orchestrator to assign an operation. A refused or failed dump means the
 * upgrade has no recovery point, so `begin` stops here: a run that cannot be
 * restored must not start. The reason is a safe sentence; the cause stays
 * server-side.
 */
export class UpgradeBackupFailed extends domainError(
    'UpgradeBackupFailed',
    'bad_gateway'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `The pre-upgrade backup did not complete, so the upgrade was not begun: ${this.reason}`
    }
}

/**
 * The runtime answered, but not with a completed backup.
 *
 * Distinct from a transport failure: the backup row exists and its status says
 * `failed` (or it is still `creating`), which is not evidence an operator may
 * rely on. The upgrade does not begin.
 */
export class UpgradeBackupNotVerified extends domainError(
    'UpgradeBackupNotVerified',
    'conflict'
)<{ readonly backupId: string; readonly status: string }>() {
    override publicMessage() {
        return `The platform backup ${this.backupId} is '${this.status}', not 'completed'; the upgrade was not begun.`
    }
}
