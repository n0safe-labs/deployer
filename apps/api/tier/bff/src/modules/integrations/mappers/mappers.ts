import type {
    IntegrationBitbucketAccount,
    IntegrationChannel,
    IntegrationChannelAttempt,
    IntegrationChannelConfig,
    IntegrationChannelEventRule,
    IntegrationDelivery,
    IntegrationGiteaAccount,
    IntegrationGithubApp,
    IntegrationGitlabAccount,
    IntegrationPushDevice,
} from '@deployer/bff-contracts'

import {
    SWITCHABLE_TYPES,
    eventLabel,
    resolveReceives,
    unknownTypes,
} from '../event-catalog/event-catalog'

/** An ISO string from whatever a service sent: a Date, or the string it already was. */
export function toIso(value: string | Date): string {
    return new Date(value).toISOString()
}

/** A stored token has no app id: the fleet service stores the literal `pat` there. */
const TOKEN_APP_ID = 'pat'

export type GithubAppRow = {
    id: string
    name: string
    appId: string
    isActive: boolean
    createdAt: string
    updatedAt: string
}

export function toGithubApp(row: GithubAppRow): IntegrationGithubApp {
    const isToken = row.appId === TOKEN_APP_ID
    return {
        id: row.id,
        name: row.name,
        kind: isToken ? 'token' : 'app',
        appId: isToken ? null : row.appId,
        isActive: row.isActive,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type GitlabAccountRow = {
    id: string
    name: string
    url: string
    isActive: boolean
    webhookConfigured?: boolean
    webhookUrl?: string | null
    lastDelivery?: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl?: string | null
    createdAt: string
    updatedAt: string
}

export function toGitlabAccount(
    row: GitlabAccountRow
): IntegrationGitlabAccount {
    return {
        id: row.id,
        name: row.name,
        url: row.url,
        isActive: row.isActive,
        webhookConfigured: row.webhookConfigured ?? false,
        webhookUrl: row.webhookUrl ?? null,
        lastDelivery: row.lastDelivery ?? null,
        lastPreviewUrl: row.lastPreviewUrl ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type GiteaAccountRow = GitlabAccountRow & {
    username?: string | null
}

export function toGiteaAccount(row: GiteaAccountRow): IntegrationGiteaAccount {
    return {
        id: row.id,
        name: row.name,
        url: row.url,
        username: row.username ?? null,
        isActive: row.isActive,
        webhookConfigured: row.webhookConfigured ?? false,
        webhookUrl: row.webhookUrl ?? null,
        lastDelivery: row.lastDelivery ?? null,
        lastPreviewUrl: row.lastPreviewUrl ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type BitbucketAccountRow = IntegrationBitbucketAccount

/**
 * Fleet already answers the screen shape for a Bitbucket account; copy the
 * public fields explicitly so a future fleet row addition cannot leak through
 * the view by accident.
 */
export function toBitbucketAccount(
    row: BitbucketAccountRow
): IntegrationBitbucketAccount {
    return {
        id: row.id,
        name: row.name,
        workspace: row.workspace,
        username: row.username,
        authType: row.authType,
        isActive: row.isActive,
        status: row.status,
        webhookConfigured: row.webhookConfigured,
        webhookUrl: row.webhookUrl,
        lastDelivery: row.lastDelivery,
        lastPreviewUrl: row.lastPreviewUrl,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/** Where a GitHub App is installed from: its public page, by slug. */
export function githubInstallUrl(
    slug: string | null | undefined
): string | null {
    if (slug === null || slug === undefined || slug === '') return null
    return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`
}

/** The address GitHub calls: the public address with the webhook route. Null without one. */
export function inboundWebhookUrl(publicUrl: string | null): string | null {
    if (publicUrl === null || publicUrl.trim() === '') return null
    return `${publicUrl.trim().replace(/\/+$/, '')}/webhooks/github`
}

export type DeliveryRow = {
    id: string
    channelId: string
    channelName: string | null
    kind: 'alert' | 'test' | 'suppressed'
    eventType: string | null
    status: 'delivered' | 'failed' | 'suppressed'
    statusCode: number | null
    error: string | null
    attempts?: number
    createdAt: string | Date
}

export function toAttempt(row: DeliveryRow): IntegrationChannelAttempt {
    return {
        status: row.status,
        kind: row.kind,
        statusCode: row.statusCode,
        error: row.error,
        attempts: row.attempts ?? 1,
        at: toIso(row.createdAt),
    }
}

export function toDelivery(row: DeliveryRow): IntegrationDelivery {
    return {
        id: row.id,
        channelId: row.channelId,
        channelName: row.channelName,
        kind: row.kind,
        eventType: row.eventType,
        eventLabel: eventLabel(row.eventType),
        status: row.status,
        statusCode: row.statusCode,
        error: row.error,
        attempts: row.attempts ?? 1,
        createdAt: toIso(row.createdAt),
    }
}

/**
 * The newest attempt per channel.
 *
 * The ledger answers newest first, so the first row seen for a channel is its latest.
 */
export function latestAttempts(
    rows: readonly DeliveryRow[]
): Map<string, IntegrationChannelAttempt> {
    const latest = new Map<string, IntegrationChannelAttempt>()
    for (const row of rows) {
        if (!latest.has(row.channelId))
            latest.set(row.channelId, toAttempt(row))
    }
    return latest
}

/** Whether "no attempt" on a channel is a fact (see `integrationChannelsSchema`). */
export function attemptsState(
    read: { rows: readonly DeliveryRow[]; nextCursor: string | null } | null
): 'complete' | 'partial' | 'unavailable' {
    if (read === null) return 'unavailable'
    return read.nextCursor === null ? 'complete' : 'partial'
}

export type ChannelRow = {
    id: string
    kind: IntegrationChannel['kind']
    name: string
    maskedTarget: string | null
    config: IntegrationChannelConfig
    eventRules: readonly {
        type: string
        enabled: boolean
        minSeverity?: IntegrationChannelEventRule['minSeverity']
    }[]
    severityThreshold: IntegrationChannelEventRule['minSeverity']
    configured: boolean
    notConfiguredReason: string | null
    eventTypes: readonly string[]
    enabled: boolean
    createdAt: string | Date
    updatedAt: string | Date
}

/**
 * The events the channel will get after the explicit matrix rules are applied.
 *
 * `resolveReceives` answers the stored allow-list; a rule can then turn one
 * switchable event on or off without rewriting that list. The summary stays in
 * registry order so two reads of the same row are stable.
 */
function effectiveReceives(row: ChannelRow): string[] {
    const base = new Set(resolveReceives(row.eventTypes))
    for (const rule of row.eventRules) {
        if (!SWITCHABLE_TYPES.includes(rule.type)) continue
        if (rule.enabled) base.add(rule.type)
        else base.delete(rule.type)
    }
    return SWITCHABLE_TYPES.filter((type) => base.has(type))
}

export function toChannel(
    row: ChannelRow,
    lastAttempt: IntegrationChannelAttempt | null
): IntegrationChannel {
    // An attempt older than the last edit describes a target that has been replaced.
    const changedSinceAttempt =
        lastAttempt !== null &&
        new Date(row.updatedAt).getTime() > new Date(lastAttempt.at).getTime()
    return {
        id: row.id,
        name: row.name,
        kind: row.kind,
        enabled: row.enabled,
        maskedTarget: row.maskedTarget,
        config: row.config,
        eventRules: row.eventRules.map((rule) => ({
            type: rule.type,
            enabled: rule.enabled,
            minSeverity: rule.minSeverity ?? null,
        })),
        severityThreshold: row.severityThreshold,
        configured: row.configured,
        notConfiguredReason: row.notConfiguredReason,
        receives: effectiveReceives(row),
        allEvents: row.eventTypes.length === 0,
        unknownEventTypes: unknownTypes(row.eventTypes),
        lastAttempt,
        changedSinceAttempt,
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
    }
}

export type PushDeviceRow = {
    id: string
    endpoint: string
    deviceName: string | null
    userAgent: string | null
    isActive: boolean
    createdAt: string | Date
    lastUsedAt: string | Date | null
}

export function toPushDevice(row: PushDeviceRow): IntegrationPushDevice {
    return {
        id: row.id,
        endpoint: row.endpoint,
        name: row.deviceName,
        userAgent: row.userAgent,
        isActive: row.isActive,
        createdAt: toIso(row.createdAt),
        lastUsedAt: row.lastUsedAt === null ? null : toIso(row.lastUsedAt),
    }
}

/** The sources of `names` that did not answer, in the order the screen names them. */
export function failedSources<N extends string>(
    sections: readonly { name: string; ok: boolean }[],
    names: readonly N[]
): N[] {
    return names.filter((name) =>
        sections.some((section) => section.name === name && !section.ok)
    )
}

/** Sources whose read was refused (401/403), kept apart from "did not answer". */
export function deniedSources<N extends string>(
    sections: readonly { name: string; ok: boolean; denied?: boolean }[],
    names: readonly N[]
): N[] {
    return names.filter((name) =>
        sections.some(
            (section) =>
                section.name === name && !section.ok && section.denied === true
        )
    )
}
