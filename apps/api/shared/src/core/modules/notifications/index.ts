/**
 * Notifications — public API.
 *
 * Channel adapters, the channel store, the outbox consumer and the deduplication
 * rules. The identity service imports `NotificationsModule` and registers its
 * `push` adapter into `ChannelAdapterRegistry`.
 */

export {
    NotificationsModule,
    NOTIFICATION_CONSUMER_NAME,
} from './notifications.module'
export {
    NotificationChannelsService,
    HTTP_CHANNEL_KINDS,
    maskTarget,
    type NotificationChannelView,
    type CreateChannelInput,
    type UpdateChannelInput,
} from './channels-service'
export {
    NotificationDispatcher,
    DEFAULT_COOLDOWN_MS,
    NotificationDispatchFailed,
} from './dispatcher'
export {
    NotificationChannelNotFound,
    NotificationChannelInvalid,
} from './errors'
export {
    NotificationRepository,
    makeNotificationRepository,
    type NotificationRepositoryShape,
    type NotificationChannelRow,
    type NotificationIncidentRow,
} from './repository'
export { ChannelAdapterRegistry } from './channels/registry'
export {
    builtInChannelAdapters,
    discordAdapter,
    slackAdapter,
    webhookAdapter,
    signWebhookPayload,
} from './channels/adapters'
export {
    assertSafeNotificationUrl,
    UnsafeNotificationTarget,
    type TargetGuardOptions,
} from './ssrf'
export { postJson } from './channels/http'
export { buildNotificationMessage } from './event-message'
export {
    NOTIFIABLE_EVENT_TYPES,
    RECOVERY_EVENT_TYPES,
    isNotifiableEvent,
    isRecoveryEvent,
    type ChannelAdapter,
    type ChannelKind,
    type ChannelScope,
    type ChannelTarget,
    type DeliveryOutcome,
    type NotificationMessage,
    type NotificationSeverity,
} from './types'
