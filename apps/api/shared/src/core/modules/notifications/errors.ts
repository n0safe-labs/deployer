import { domainError } from '@n0safe-labs/effect-core'

/** The channel does not exist (or was deleted between listing and acting). */
export class NotificationChannelNotFound extends domainError(
    'NotificationChannelNotFound',
    'not_found'
)<{ readonly channelId: string }>() {
    override publicMessage() {
        return 'notification channel was not found'
    }
}

/** The channel input breaks a rule about what a delivery target is. */
export class NotificationChannelInvalid extends domainError(
    'NotificationChannelInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
