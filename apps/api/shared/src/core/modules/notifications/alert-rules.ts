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
 * ── WHY EMAIL IS A CHANNEL TOO ──────────────────────────────────────────────
 * SMTP exists (`channels/email-adapter.ts`), so an address list in the settings is a
 * real destination, not a promise the dispatcher reports and drops. The email rows are
 * managed exactly like the Slack/webhook projections: the settings stay the source of
 * truth, and the channel row is what carries the ledger/dedupe identity. An operator
 * never has to hand-create a channel for `alert_email` or `emailRecipients`.
 *
 * Managed rows are named, so a channel the operator creates by hand is never touched.
 * The `user-email:` prefix is reserved for personal preference channels and is not a
 * settings projection.
 */

import { isValidEmailAddress, normalizeRecipients } from './channels/smtp'

import type { NotificationChannelConfig } from './channel-config'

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
    /** The service's alert address list; comma/semicolon/whitespace separated. */
    readonly alertEmail?: string | null | undefined
}

export type ManagedChannel = {
    readonly name: string
    readonly kind: 'slack' | 'webhook' | 'email'
    readonly target: string | null
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
    /** Non-secret adapter configuration the row needs (email recipients). */
    readonly config?: NotificationChannelConfig
}

export const PROJECT_SETTINGS_CHANNEL = 'project-settings'
export const PROJECT_SETTINGS_EMAIL_CHANNEL = 'project-settings-email'
export const SERVICE_HEALTH_CHANNEL_PREFIX = 'service-health:'
export const SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX = 'service-health-email:'

/**
 * The two managed channels an event can resolve to, and how many email recipients the
 * project settings name.
 *
 * Email now materializes into channels as well; the count is kept for callers that
 * report the settings' reach without re-reading the plan.
 */
export type AlertRulePlan = {
    readonly channels: readonly ManagedChannel[]
    readonly emailRecipients: number
}

/**
 * Parse the address list stored in a single text column (`alert_email`).
 *
 * The column predates a recipients table, and operators paste lists with commas,
 * semicolons or newlines. Invalid entries are dropped rather than turned into a
 * channel that can only fail; the service-health screen validates its own input.
 */
export function parseEmailRecipients(
    value: string | null | undefined
): readonly string[] {
    if (value === null || value === undefined) return []
    const pieces = value
        .split(/[,;\s]+/)
        .map((piece) => piece.trim())
        .filter((piece) => piece.length > 0)
    return normalizeRecipients(pieces).filter(isValidEmailAddress)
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
    const projectRecipients = normalizeRecipients(
        settings.emailRecipients ?? []
    ).filter(isValidEmailAddress)
    const emailEnabled =
        (settings.enableEmailNotifications ?? true) &&
        projectRecipients.length > 0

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
    // Same event toggles, a different destination. A disabled row is still written so
    // switching email off disables the channel that used to deliver.
    channels.push({
        name: PROJECT_SETTINGS_EMAIL_CHANNEL,
        kind: 'email',
        target: null,
        eventTypes,
        enabled: emailEnabled && eventTypes.length > 0,
        config: { recipients: [...projectRecipients] },
    })

    if (input.serviceId !== undefined && input.serviceId !== null) {
        const healthTarget = input.health?.alertWebhookUrl?.trim() ?? ''
        channels.push({
            name: `${SERVICE_HEALTH_CHANNEL_PREFIX}${input.serviceId}`,
            kind: 'webhook',
            target: healthTarget === '' ? null : healthTarget,
            eventTypes: ['service.down', 'service.up'],
            enabled:
                (input.health?.alertOnFailure ?? false) && healthTarget !== '',
        })

        const healthRecipients = parseEmailRecipients(input.health?.alertEmail)
        channels.push({
            name: `${SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX}${input.serviceId}`,
            kind: 'email',
            target: null,
            eventTypes: ['service.down', 'service.up'],
            enabled:
                (input.health?.alertOnFailure ?? false) &&
                healthRecipients.length > 0,
            config: { recipients: [...healthRecipients] },
        })
    }

    return {
        channels,
        emailRecipients: emailEnabled ? projectRecipients.length : 0,
    }
}
