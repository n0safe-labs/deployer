/** Stored notification rows, as the BFF reads them from identity's internal contract. */

export type NotificationSeverity = 'critical' | 'warning' | 'info' | 'resolved'

export type NotificationChannelKind =
    | 'slack'
    | 'discord'
    | 'webhook'
    | 'push'
    | 'email'
    | 'ntfy'
    | 'gotify'
    | 'pushover'
    | 'mattermost'
    | 'teams'
    | 'lark'
    | 'resend'
    | 'apprise'

export type NotificationChannelEventRule = {
    enabled: boolean
    minSeverity?: NotificationSeverity
}

export type NotificationChannelConfig = {
    userIds?: string[]
    recipients?: string[]
    topic?: string
    priority?: number
    tags?: string[]
    channel?: string
    username?: string
    from?: string
    urls?: string[]
    tag?: string
    eventRules?: Record<string, NotificationChannelEventRule>
    severityThreshold?: NotificationSeverity | null
}

export type ChannelSecrets = {
    readonly token?: string
    readonly userKey?: string
    readonly apiKey?: string
    readonly larkSecret?: string
    readonly urls?: readonly string[]
}

export type NotificationChannelRow = {
    id: string
    scope: 'platform' | 'project'
    projectId: string | null
    kind: NotificationChannelKind
    name: string
    target: string | null
    signingSecret: string | null
    secrets: string | null
    config: NotificationChannelConfig
    eventTypes: string[]
    enabled: boolean
    createdAt: Date
    updatedAt: Date
}

export type NewChannelInput = {
    readonly scope: 'platform' | 'project'
    readonly projectId: string | null
    readonly kind: NotificationChannelKind
    readonly name: string
    readonly target: string | null
    readonly signingSecret: string | null
    readonly secrets: ChannelSecrets
    readonly config: NotificationChannelConfig
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
}

export type ChannelPatch = {
    kind?: NotificationChannelKind
    name?: string
    target?: string | null
    signingSecret?: string | null
    secrets?: ChannelSecrets
    config?: NotificationChannelConfig
    eventTypes?: readonly string[]
    enabled?: boolean
}

export type DeliveryRecord = {
    readonly eventId: string
    readonly channelId: string
    readonly incidentId: string | null
    readonly ruleId?: string | null | undefined
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode?: number | undefined
    readonly error?: string | undefined
    readonly attempts?: number | undefined
}

export type DeliveryAttemptRow = {
    readonly id: string
    readonly channelId: string
    readonly channelName: string | null
    readonly eventType: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode: number | null
    readonly error: string | null
    readonly attempts: number
    readonly createdAt: Date
}

export type DeliveryQuery = {
    readonly limit: number
    readonly channelId: string | null
    readonly before: { readonly id: string } | null
}

export type ServiceHealthAlertConfig = {
    readonly alertOnFailure?: boolean | undefined
    readonly alertWebhookUrl?: string | null | undefined
    readonly alertEmail?: string | null | undefined
}

export type EventContext = {
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environment: string | null
    readonly environmentId: string | null
    readonly serviceName: string | null
    readonly alertConfig?: ServiceHealthAlertConfig | null
}

export type NotificationPreferenceRow = {
    id: string
    userId: string
    enabled: boolean
    emailEnabled: boolean
    eventTypes: string[]
    minSeverity: 'critical' | 'warning' | 'info' | null
    quietHoursEnabled: boolean
    quietHoursStart: string
    quietHoursEnd: string
    quietHoursTimezone: string
    quietHoursAllowCritical: boolean
    digestCadence: 'immediate' | 'hourly' | 'daily'
    digestHour: number
    createdAt: Date
    updatedAt: Date
}

export type NotificationPreferencePatch = {
    readonly enabled?: boolean | undefined
    readonly emailEnabled?: boolean | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly minSeverity?: 'critical' | 'warning' | 'info' | null | undefined
    readonly quietHoursEnabled?: boolean | undefined
    readonly quietHoursStart?: string | undefined
    readonly quietHoursEnd?: string | undefined
    readonly quietHoursTimezone?: string | undefined
    readonly quietHoursAllowCritical?: boolean | undefined
    readonly digestCadence?: 'immediate' | 'hourly' | 'daily' | undefined
    readonly digestHour?: number | undefined
}

export type MaintenanceWindowRow = {
    id: string
    name: string
    scope: 'platform' | 'project' | 'service' | 'node'
    projectId: string | null
    serviceId: string | null
    nodeId: string | null
    scheduleKind: 'one_off' | 'recurring'
    startsAt: Date | null
    endsAt: Date | null
    days: number[]
    fromTime: string
    toTime: string
    timezone: string
    suppressNotifications: boolean
    deploymentAction: 'allow' | 'block' | 'queue'
    enabled: boolean
    reason: string | null
    createdBy: string | null
    createdAt: Date
    updatedAt: Date
}

export type MaintenanceWindowWrite = {
    readonly name: string
    readonly scope: MaintenanceWindowRow['scope']
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly nodeId: string | null
    readonly scheduleKind: MaintenanceWindowRow['scheduleKind']
    readonly startsAt: Date | null
    readonly endsAt: Date | null
    readonly days: readonly number[]
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly suppressNotifications: boolean
    readonly deploymentAction: MaintenanceWindowRow['deploymentAction']
    readonly enabled: boolean
    readonly reason: string | null
    readonly createdBy: string | null
}

export type MaintenanceWindowPatch = Partial<MaintenanceWindowWrite>

export type NotificationMessage = {
    readonly eventId: string
    readonly eventType: string
    readonly severity: NotificationSeverity
    readonly title: string
    readonly body: string
    readonly resourceKey: string
    readonly projectId: string | null
    readonly occurredAt: string
    readonly link: string | null
}

export type DeliveryOutcome = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
    readonly gone?: boolean
    readonly attempts?: number
}
