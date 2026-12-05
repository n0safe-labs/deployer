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
export { createEmailChannelAdapter } from './channels/email-adapter'
export {
    buildMimeMessage,
    isValidEmailAddress,
    normalizeRecipients,
    parseSmtpMailbox,
    renderNotificationEmail,
    resolveSmtpConfig,
    sendSmtpMail,
    type SmtpConfig,
    type SmtpConfigResult,
    type SmtpEnvSource,
    type SmtpMailbox,
    type SmtpMessage,
    type SmtpSendResult,
} from './channels/smtp'
export {
    assertSafeNotificationUrl,
    UnsafeNotificationTarget,
    type TargetGuardOptions,
} from './ssrf'
export { postJson } from './channels/http'
export {
    OperatorWebhookNotifier,
    OPERATOR_WEBHOOK_TIMEOUT_MS,
    type OperatorNotice,
    type OperatorWebhookNotifierDeps,
    type OperatorWebhookNotifierShape,
    type NotifierFetch,
} from './operator-webhook.notifier'
export { buildNotificationMessage } from './event-message'
export {
    normalizeNotificationEvent,
    enrichNotificationEvent,
    type EventContext,
} from './event-normalization'
export {
    planAlertRuleChannels,
    PROJECT_SETTINGS_CHANNEL,
    SERVICE_HEALTH_CHANNEL_PREFIX,
    type AlertRulePlan,
    type ManagedChannel,
    type ProjectNotificationSettings,
    type ServiceHealthAlertConfig,
} from './alert-rules'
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

export {
    EVENT_REGISTRY,
    TOGGLABLE_EVENT_TYPES,
    eventDefinition,
    type EventDefinition,
    type EventSubject,
    type NotifiableEventType,
} from './events.registry'
