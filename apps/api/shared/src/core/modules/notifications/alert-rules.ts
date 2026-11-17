/**
 * The notification settings the UI already persists, translated into the channels the
 * dispatcher understands (`OBS-020`/`OBS-022`).
 *
 * ── WHY A MATERIALIZED CHANNEL ──────────────────────────────────────────────
 * The project settings predate the channel table. Dispatching to the URL directly would
 * need a second dedupe/incident implementation keyed by something that is not a channel
 * row. Instead the settings are projected onto ONE managed row per source, so cooldown,
 * one-open-incident and the delivery memo keep working unchanged.
 *
 * Managed rows are named, so a channel the operator creates by hand is never touched.
 */

export type ProjectNotificationSettings = {
    readonly enableEmailNotifications?: boolean | undefined
    readonly enableSlackNotifications?: boolean | undefined
    readonly slackWebhookUrl?: string | undefined
    readonly emailRecipients?: readonly string[] | undefined
    readonly notifyOnDeploymentSuccess?: boolean | undefined
    readonly notifyOnDeploymentFailure?: boolean | undefined
    readonly notifyOnServiceDown?: boolean | undefined
}

export type ServiceHealthAlertConfig = {
    readonly alertOnFailure?: boolean | undefined
    readonly alertWebhookUrl?: string | null | undefined
}

export type ManagedChannel = {
    readonly name: string
    readonly kind: 'slack' | 'webhook'
    readonly target: string | null
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
}

export const PROJECT_SETTINGS_CHANNEL = 'project-settings'
export const SERVICE_HEALTH_CHANNEL_PREFIX = 'service-health:'

/**
 * The two managed channels an event can resolve to, and how many email recipients the
 * settings name.
 *
 * Email is reported rather than turned into a channel: there is no email adapter yet
 * (`OBS-016`), and a row that can only fail would be the same lie the settings told.
 */
export type AlertRulePlan = {
    readonly channels: readonly ManagedChannel[]
    readonly emailRecipients: number
}

const eventTypesFor = (
    settings: ProjectNotificationSettings
): readonly string[] => {
    const types: string[] = []
    if (settings.notifyOnDeploymentFailure ?? true)
        types.push('deployment.failed', 'deployment.recovered')
    if (settings.notifyOnDeploymentSuccess ?? false)
        types.push('deployment.succeeded')
    if (settings.notifyOnServiceDown ?? true)
        types.push('service.down', 'service.up')
    return types
}

/**
 * Build the managed channels for one project (and optionally one service).
 *
 * A settings block with every event toggle off yields an enabled:false row instead of no
 * row, so a channel that used to deliver is disabled the next time an event resolves it
 * rather than silently continuing to fire.
 */
export function planAlertRuleChannels(input: {
    readonly projectId: string
    readonly settings: ProjectNotificationSettings | null
    readonly serviceId?: string | null
    readonly health?: ServiceHealthAlertConfig | null
}): AlertRulePlan {
    const settings = input.settings ?? {}
    const emailRecipients =
        (settings.enableEmailNotifications ?? true) &&
        (settings.emailRecipients ?? []).length > 0
            ? (settings.emailRecipients ?? []).length
            : 0

    const channels: ManagedChannel[] = []
    const slackTarget = settings.slackWebhookUrl?.trim() ?? ''
    const eventTypes = eventTypesFor(settings)
    channels.push({
        name: PROJECT_SETTINGS_CHANNEL,
        kind: 'slack',
        target: slackTarget === '' ? null : slackTarget,
        eventTypes,
        enabled:
            (settings.enableSlackNotifications ?? false) &&
            slackTarget !== '' &&
            eventTypes.length > 0,
    })

    const healthTarget = input.health?.alertWebhookUrl?.trim() ?? ''
    if (input.serviceId !== undefined && input.serviceId !== null) {
        channels.push({
            name: `${SERVICE_HEALTH_CHANNEL_PREFIX}${input.serviceId}`,
            kind: 'webhook',
            target: healthTarget === '' ? null : healthTarget,
            eventTypes: ['service.down', 'service.up'],
            enabled:
                (input.health?.alertOnFailure ?? false) && healthTarget !== '',
        })
    }

    return { channels, emailRecipients }
}
