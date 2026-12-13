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

/** A routing rule breaks a rule about what a row may mean. */
export class NotificationRouteInvalidError extends domainError(
    'NotificationRouteInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export class NotificationRouteNotFoundError extends domainError(
    'NotificationRouteNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'notification route was not found'
    }
}

export class NotificationAckNotFoundError extends domainError(
    'NotificationAckNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'acknowledgement was not found'
    }
}

/**
 * The route consumer could not read or write its rows.
 *
 * It must be a real failure so the outbox retries the envelope: swallowing it
 * would silently drop an acknowledgement deadline or a digest. The message never
 * carries a credential or an exception body.
 */
export class NotificationRouteDispatchFailed extends domainError(
    'NotificationRouteDispatchFailed',
    'dependency_missing'
)<{ readonly eventId: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
