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
} from './channels-service/channels-service'
export {
    CHANNEL_SPECS,
    CHANNEL_SECRET_FIELDS,
    SECRET_LABELS,
    channelAcceptsEvent,
    channelLabel,
    channelReadiness,
    eventRulesFor,
    isUserManagedChannelName,
    meetsSeverityThreshold,
    parseChannelSecrets,
    serializeChannelSecrets,
    USER_EMAIL_CHANNEL_PREFIX,
    type ChannelEventRuleView,
    type ChannelReadiness,
    type ChannelSecretField,
    type ChannelSecrets,
    type ChannelSpec,
    type NotificationChannelConfig,
    type NotificationChannelEventRule,
    type NotificationSeverity,
} from './channel-config'
export {
    NotificationDispatcher,
    DEFAULT_COOLDOWN_MS,
    NotificationDispatchFailed,
    type RunbookIncidentTrigger,
} from './dispatcher/dispatcher'
export {
    CHANNEL_TEST_BUDGET_MS,
    CHANNEL_TEST_MAX_ATTEMPTS,
    CHANNEL_TEST_OVERRUN_MS,
} from './channels/test-budget'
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
export {
    OnCallRepository,
    type OnCallRepositoryShape,
    type EscalationRuntimeRepositoryShape,
    type OnCallScheduleRow,
    type OnCallMemberRow,
    type OnCallOverrideRow,
    type EscalationPolicyRow,
    type EscalationStepRow,
    type IncidentEscalationRow,
    type EscalationEventRow,
    type OnCallScheduleView,
    type OnCallPolicyView,
    type OnCallScheduleForResolution,
    type OpenIncidentAnchor,
    type EscalationWithIncidentState,
    type EscalationStepAttempt,
    type EscalationStateView,
    type EscalationEventView,
    type OnCallUserRow,
    type OnCallChannelRow,
    type EscalationStepInput,
    type CreateScheduleInput,
    type UpdateScheduleInput,
    type CreateOverrideInput,
    type CreatePolicyInput,
    type UpdatePolicyInput,
    type EscalationUpdate,
    type EscalationEventClaim,
    type EscalationEventResult,
} from './on-call/on-call.repository'
export {
    resolveOnCall,
    nextHandoffAt,
    rotationIndexAt,
    isValidTimeZone,
    isValidRotationAnchor,
    parseHandoffTime,
    partsInZone,
    rotationWeekStart,
    zonedTimeToUtc,
    type OnCallScheduleDefinition,
    type OnCallMemberDefinition,
    type OnCallOverrideDefinition,
    type OnCallResolution,
} from './on-call/on-call'
export {
    ESCALATION_HISTORY_RETENTION_MS,
    ESCALATION_POLL_INTERVAL_MS,
    NotificationEscalation,
    notificationEscalationLifecycle,
    type NotificationEscalationOptions,
    type NotificationEscalationShape,
} from './on-call/escalation.service'
export {
    escalationAttemptKey,
    nextEscalationDue,
    planEscalationStep,
    type EscalationDecision,
    type EscalationPlanInput,
    type EscalationStepDefinition,
} from './on-call/escalation-plan'
export { ChannelAdapterRegistry } from './channels/registry'
export {
    builtInChannelAdapters,
    discordAdapter,
    slackAdapter,
    webhookAdapter,
    signWebhookPayload,
} from './channels/adapters/adapters'
export {
    appriseAdapter,
    gotifyAdapter,
    larkAdapter,
    mattermostAdapter,
    ntfyAdapter,
    providerChannelAdapters,
    pushoverAdapter,
    resendAdapter,
    teamsAdapter,
} from './channels/providers/providers'
export { createEmailChannelAdapter } from './channels/email-adapter/email-adapter'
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
} from './channels/smtp/smtp'
export {
    assertSafeNotificationUrl,
    blockedAddress,
    pinnedAddressLookup,
    resolveNotificationTarget,
    UnsafeNotificationTarget,
    type PinnedAddressLookup,
    type ResolvedNotificationTarget,
    type ResolvedTargetAddress,
    type TargetGuardOptions,
} from './ssrf/ssrf'
export {
    postForm,
    postJson,
    type PostResult,
    type RetryOptions,
} from './channels/http/http'
export {
    OperatorWebhookNotifier,
    OPERATOR_WEBHOOK_TIMEOUT_MS,
    type OperatorNotice,
    type OperatorWebhookNotifierDeps,
    type OperatorWebhookNotifierShape,
    type NotifierFetch,
} from './operator-webhook/operator-webhook.notifier'
export { buildNotificationMessage } from './event-message/event-message'
export {
    normalizeNotificationEvent,
    enrichNotificationEvent,
    type EventContext,
} from './event-normalization/event-normalization'
export {
    planAlertRuleChannels,
    parseEmailRecipients,
    PROJECT_SETTINGS_CHANNEL,
    PROJECT_SETTINGS_EMAIL_CHANNEL,
    SERVICE_HEALTH_CHANNEL_PREFIX,
    SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX,
    ALERT_SILENCE_SCOPES,
    alertRuleChannelIds,
    alertRuleCoversSignal,
    alertRuleLabelsMatch,
    alertRuleMatchesSignal,
    alertRuleProblems,
    alertSignalLabels,
    alertSilenceMatches,
    alertSilenceProblems,
    evaluateAlertRules,
    evaluateAlertSilences,
    isAlertSilenceActive,
    selectAlertRule,
    type AlertRuleCondition,
    type AlertRuleDefinition,
    type AlertRuleMatch,
    type AlertRulePlan,
    type AlertRuleState,
    type AlertSignal,
    type AlertSilenceDefinition,
    type AlertSilenceEvaluation,
    type AlertSilenceScope,
    type AlertSilenceSubject,
    type ManagedChannel,
    type ProjectNotificationSettings,
    type ServiceHealthAlertConfig,
} from './alert-rules/alert-rules'
export {
    AlertRuleRepository,
    alertRuleDefinitionOfRow,
    alertRuleStateOfRow,
    alertSilenceDefinitionOfRow,
    type AlertRuleObservation,
    type AlertRulePatch,
    type AlertRuleRepositoryShape,
    type AlertRuleRow,
    type AlertRuleWrite,
    type AlertSilencePatch,
    type AlertSilenceRow,
    type AlertSilenceWrite,
} from './alert-control.repository'
export {
    DIGEST_CADENCES,
    DEFAULT_NOTIFICATION_PREFERENCES,
    MIN_NOTIFICATION_SEVERITIES,
    isQuietHoursActive,
    isPreferenceTimeZoneValid,
    nextDigestAt,
    parsePreferenceClock,
    planPreferenceDelivery,
    preferenceAcceptsEvent,
    quietHoursEndAt,
    type DigestCadence,
    type MinNotificationSeverity,
    type NotificationPreferenceSettings,
    type PreferenceDeliveryPlan,
    type PreferenceEvent,
} from './preference-rules/preference-rules'
export {
    MAINTENANCE_DEPLOYMENT_ACTIONS,
    MAINTENANCE_SCOPES,
    MAINTENANCE_SCHEDULE_KINDS,
    evaluateMaintenance,
    evaluateMaintenanceDeployment,
    isMaintenanceWindowActive,
    isValidMaintenanceTimeZone,
    maintenanceMatchesScope,
    maintenanceWindowProblems,
    nextMaintenanceWindowEnd,
    parseMaintenanceClock,
    parseMaintenanceDays,
    type MaintenanceDeploymentAction,
    type MaintenanceDeploymentDecision,
    type MaintenanceEvaluation,
    type MaintenanceMatchInput,
    type MaintenanceScheduleKind,
    type MaintenanceScope,
    type MaintenanceWindowDefinition,
} from './maintenance-rules/maintenance-rules'
export {
    NotificationControlRepository,
    maintenanceWindowDefinitionOf,
    preferenceSettingsOf,
    userEmailChannelName,
    type DigestEnqueueInput,
    type MaintenanceWindowPatch,
    type MaintenanceWindowRow,
    type MaintenanceWindowWrite,
    type NotificationControlRepositoryShape,
    type NotificationDigestRow,
    type NotificationPreferencePatch,
    type NotificationPreferenceRow,
    type PreferenceTarget,
} from './control.repository'
export {
    mergeReleaseGuards,
    type ReleaseGuardDecision,
    type ReleaseGuardInput,
    type ReleaseGuardSource,
} from './release-guard'
export {
    DIGEST_BATCH_SIZE,
    DIGEST_POLL_INTERVAL_MS,
    DIGEST_RETRY_MS,
    MAX_DIGEST_ATTEMPTS,
    NotificationDigest,
    notificationDigestLifecycle,
    type NotificationDigestOptions,
    type NotificationDigestShape,
} from './digest/digest.service'
export {
    NOTIFIABLE_EVENT_TYPES,
    RECOVERY_EVENT_TYPES,
    isNotifiableEvent,
    isRecoveryEvent,
    type ChannelAdapter,
    type ChannelKind,
    type ChannelScope,
    type ChannelSendOptions,
    type ChannelTarget,
    type DeliveryOutcome,
    type NotificationMessage,
} from './types'

export {
    EVENT_REGISTRY,
    TOGGLABLE_EVENT_TYPES,
    eventDefinition,
    type EventDefinition,
    type EventSubject,
    type NotifiableEventType,
} from './events.registry'
