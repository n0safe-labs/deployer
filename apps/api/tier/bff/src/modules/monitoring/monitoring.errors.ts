import { domainError } from '@n0safe-labs/effect-core'

/** The monitor id is unknown in this tenant (or was deleted). */
export class HeartbeatMonitorNotFoundError extends domainError(
    'HeartbeatMonitorNotFoundError',
    'not_found'
)<{ readonly monitorId: string }>() {
    override publicMessage() {
        return 'That heartbeat monitor does not exist. Reload the list and try again.'
    }
}

/** A monitor write broke interval/grace/name rules the contract could not express. */
export class HeartbeatMonitorInvalidError extends domainError(
    'HeartbeatMonitorInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** Another monitor in this organization already uses the name. */
export class HeartbeatMonitorNameTakenError extends domainError(
    'HeartbeatMonitorNameTakenError',
    'conflict'
)<{ readonly name: string }>() {
    override publicMessage() {
        return `A heartbeat monitor named “${this.name}” already exists in this organization.`
    }
}

/** The action is not allowed in the monitor's current paused/revoked status. */
export class HeartbeatMonitorStateConflictError extends domainError(
    'HeartbeatMonitorStateConflictError',
    'conflict'
)<{
    readonly monitorId: string
    readonly status: 'active' | 'paused' | 'revoked'
    readonly action: string
}>() {
    override publicMessage() {
        return `Cannot ${this.action} a ${this.status} heartbeat monitor.`
    }
}

/**
 * A test-send named a channel that is missing, disabled, out of the monitor's
 * project scope or lacks credentials. Never a fake success: the message names
 * the missing dependency and the operator's manual path.
 */
export class HeartbeatNotificationChannelUnavailableError extends domainError(
    'HeartbeatNotificationChannelUnavailableError',
    'dependency_missing'
)<{
    readonly channelId: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `heartbeat_notification_channel_unavailable: dependency ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }
}
