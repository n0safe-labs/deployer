import { domainError } from '@n0safe-labs/effect-core'

/** A notification preference or maintenance window breaks a rule about what a row may mean. */
export class NotificationSettingsInvalidError extends domainError(
    'NotificationSettingsInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export class MaintenanceWindowNotFoundError extends domainError(
    'MaintenanceWindowNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'maintenance window was not found'
    }
}
