import type {
    NotificationChannelConfig,
    NotificationChannelEventRule,
    NotificationSeverity,
} from '@deployer/nest-schema/global/platform/notifications'

import type { ChannelKind } from './types'

export type {
    NotificationChannelConfig,
    NotificationChannelEventRule,
    NotificationSeverity,
} from '@deployer/nest-schema/global/platform/notifications'

/**
 * Credentials a channel may hold.
 *
 * The object is sealed as one JSON value in `notification_channels.secrets`;
 * no read response returns it. Fields are optional at the storage boundary so a
 * kind only carries the two or three it needs, but `CHANNEL_SPECS` makes the
 * required set explicit per kind.
 */
export type ChannelSecrets = {
    /** ntfy access token, or Gotify application token. */
    readonly token?: string
    /** Pushover user (recipient) key. */
    readonly userKey?: string
    /** Resend API key, or another Bearer API credential. */
    readonly apiKey?: string
    /** Lark bot signing secret (not the webhook URL). */
    readonly larkSecret?: string
    /**
     * Apprise destination URLs. They are credentials in their own right
     * (`pagerduty://token`, `mailto://user:pass@…`), so they are sealed with the
     * rest of the credentials and never part of a read.
     */
    readonly urls?: readonly string[]
}

export const CHANNEL_SECRET_FIELDS = [
    'token',
    'userKey',
    'apiKey',
    'larkSecret',
] as const

export type ChannelSecretField = (typeof CHANNEL_SECRET_FIELDS)[number]

/**
 * The name prefix of the personal email channel the dispatcher materializes for an
 * opted-in user (`user-email:<userId>`).
 *
 * It is a reserved managed namespace, not a channel an operator creates by hand: the
 * dispatcher owns the row's recipients from `notification_preferences`, and the regular
 * channel list excludes it so one person's address never appears as a shared channel.
 */
export const USER_EMAIL_CHANNEL_PREFIX = 'user-email:'

export function isUserManagedChannelName(name: string): boolean {
    return name.startsWith(USER_EMAIL_CHANNEL_PREFIX)
}

export type ChannelSpec = {
    readonly kind: ChannelKind
    readonly label: string
    /** Posts to an operator-supplied target URL (SSRF-guarded at send time). */
    readonly requiresTarget: boolean
    readonly requiredSecrets: readonly ChannelSecretField[]
    /** Non-secret config keys the adapter cannot work without. */
    readonly requiredConfig: readonly (keyof NotificationChannelConfig)[]
    /** True for a generic https webhook; false for a fixed vendor API. */
    readonly arbitraryTarget: boolean
}

export const CHANNEL_SPECS: Readonly<Record<ChannelKind, ChannelSpec>> = {
    slack: {
        kind: 'slack',
        label: 'Slack',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    discord: {
        kind: 'discord',
        label: 'Discord',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    webhook: {
        kind: 'webhook',
        label: 'Webhook',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    push: {
        kind: 'push',
        label: 'Web push',
        requiresTarget: false,
        requiredSecrets: [],
        requiredConfig: ['userIds'],
        arbitraryTarget: false,
    },
    email: {
        kind: 'email',
        label: 'Email (SMTP)',
        requiresTarget: false,
        requiredSecrets: [],
        requiredConfig: ['recipients'],
        arbitraryTarget: false,
    },
    ntfy: {
        kind: 'ntfy',
        label: 'ntfy',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: ['topic'],
        arbitraryTarget: true,
    },
    gotify: {
        kind: 'gotify',
        label: 'Gotify',
        requiresTarget: true,
        requiredSecrets: ['token'],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    pushover: {
        kind: 'pushover',
        label: 'Pushover',
        requiresTarget: false,
        requiredSecrets: ['token', 'userKey'],
        requiredConfig: [],
        arbitraryTarget: false,
    },
    mattermost: {
        kind: 'mattermost',
        label: 'Mattermost',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    teams: {
        kind: 'teams',
        label: 'Microsoft Teams',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
    lark: {
        kind: 'lark',
        label: 'Lark',
        requiresTarget: true,
        requiredSecrets: [],
        // The signing secret is optional: a bot webhook can be unsigned.
        requiredConfig: [],
        arbitraryTarget: true,
    },
    resend: {
        kind: 'resend',
        label: 'Resend',
        requiresTarget: false,
        requiredSecrets: ['apiKey'],
        requiredConfig: ['from', 'recipients'],
        arbitraryTarget: false,
    },
    apprise: {
        kind: 'apprise',
        label: 'Apprise',
        requiresTarget: true,
        requiredSecrets: [],
        requiredConfig: [],
        arbitraryTarget: true,
    },
}

/**
 * The transport half of a config, without the event governance.
 *
 * Governance travels in dedicated inputs so the server validates it once and a
 * caller cannot smuggle an unvalidated rule through the transport object.
 */
export function transportConfigOf(
    config: NotificationChannelConfig
): NotificationChannelConfig {
    const copy: NotificationChannelConfig = { ...config }
    delete copy.eventRules
    delete copy.severityThreshold
    // Apprise destinations are credentials; they live in `secrets`, never in the
    // readable config (old clients that send `config.urls` are ignored).
    delete copy.urls
    return copy
}

export const SECRET_LABELS: Readonly<Record<ChannelSecretField, string>> = {
    token: 'an access token',
    userKey: 'a user key',
    apiKey: 'an API key',
    larkSecret: 'a signing secret',
}

export function channelLabel(kind: ChannelKind): string {
    return CHANNEL_SPECS[kind].label
}

const hasText = (value: string | undefined): boolean =>
    value !== undefined && value.trim() !== ''

const configHas = (
    config: NotificationChannelConfig,
    key: keyof NotificationChannelConfig
): boolean => {
    const value = config[key]
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === 'string') return value.trim() !== ''
    if (typeof value === 'number') return Number.isFinite(value)
    return value !== undefined && value !== null
}

export type ChannelReadiness = {
    readonly configured: boolean
    /** What is missing, in the operator's words. Safe to render and log. */
    readonly missing: readonly string[]
    readonly reason: string | null
}

/**
 * Whether the channel has enough configuration to ATTEMPT a delivery.
 *
 * It deliberately says nothing about reachability: only a real send answers
 * that. A disabled channel can still be "configured"; the two facts are kept
 * separate so the screen can say "not configured" and "switched off" honestly.
 */
export function channelReadiness(input: {
    readonly kind: ChannelKind
    readonly target: string | null
    readonly config: NotificationChannelConfig
    readonly secrets: ChannelSecrets
}): ChannelReadiness {
    const spec = CHANNEL_SPECS[input.kind]
    const missing: string[] = []
    if (spec.requiresTarget && !hasText(input.target ?? undefined))
        missing.push('an https address')
    for (const field of spec.requiredSecrets)
        if (!hasText(input.secrets[field])) missing.push(SECRET_LABELS[field])
    for (const key of spec.requiredConfig)
        if (!configHas(input.config, key))
            missing.push(
                key === 'recipients'
                    ? 'at least one recipient'
                    : key === 'from'
                      ? 'a sender address'
                      : key === 'topic'
                        ? 'a topic'
                        : key === 'userIds'
                          ? 'at least one account id'
                          : key
            )
    const configured = missing.length === 0
    return {
        configured,
        missing,
        reason: configured
            ? null
            : `Not configured: add ${missing.join(', ')}.`,
    }
}

const severityRank = {
    info: 1,
    warning: 2,
    critical: 3,
} as const

/** A recovery is never silenced by a threshold: it is the message that closes an incident. */
export function meetsSeverityThreshold(
    severity: NotificationSeverity,
    threshold: NotificationSeverity | null | undefined
): boolean {
    if (threshold === null || threshold === undefined) return true
    if (severity === 'resolved') return true
    if (threshold === 'resolved') return false
    return severityRank[severity] >= severityRank[threshold]
}

/**
 * Whether a channel accepts one event.
 *
 * `eventTypes` is the stored allow-list (`[]` = everything). An explicit
 * `eventRules[type].enabled` wins over that list, which is what lets the matrix
 * turn ONE event on or off without rewriting the whole list. A rule or the
 * channel threshold can also raise the minimum severity.
 */
export function channelAcceptsEvent(
    channel: {
        readonly eventTypes: readonly string[]
        readonly config: NotificationChannelConfig
    },
    eventType: string,
    severity: NotificationSeverity
): boolean {
    const rule = channel.config.eventRules?.[eventType]
    if (rule !== undefined) {
        if (!rule.enabled) return false
    } else if (
        channel.eventTypes.length > 0 &&
        !channel.eventTypes.includes(eventType)
    ) {
        return false
    }

    const threshold = rule?.minSeverity ?? channel.config.severityThreshold
    return meetsSeverityThreshold(severity, threshold ?? null)
}

/** Parse the sealed JSON blob, treating a malformed or absent value as no credentials. */
export function parseChannelSecrets(stored: string | null): ChannelSecrets {
    if (stored === null || stored.trim() === '') return {}
    try {
        const parsed: unknown = JSON.parse(stored)
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
        )
            return {}
        const value = parsed as Record<string, unknown>
        return {
            ...(typeof value.token === 'string' && value.token !== ''
                ? { token: value.token }
                : {}),
            ...(typeof value.userKey === 'string' && value.userKey !== ''
                ? { userKey: value.userKey }
                : {}),
            ...(typeof value.apiKey === 'string' && value.apiKey !== ''
                ? { apiKey: value.apiKey }
                : {}),
            ...(typeof value.larkSecret === 'string' && value.larkSecret !== ''
                ? { larkSecret: value.larkSecret }
                : {}),
            ...(Array.isArray(value.urls)
                ? {
                      urls: value.urls.filter(
                          (url): url is string =>
                              typeof url === 'string' && url.trim() !== ''
                      ),
                  }
                : {}),
        }
    } catch {
        return {}
    }
}

/** The sealed value: only the present fields are written, so a patch can replace one. */
export function serializeChannelSecrets(
    secrets: ChannelSecrets
): string | null {
    const value: Record<string, string | readonly string[]> = {}
    for (const field of CHANNEL_SECRET_FIELDS) {
        const candidate = secrets[field]
        if (hasText(candidate)) value[field] = candidate ?? ''
    }
    const urls = (secrets.urls ?? []).filter((url) => url.trim() !== '')
    if (urls.length > 0) value.urls = urls
    return Object.keys(value).length === 0 ? null : JSON.stringify(value)
}

export type ChannelEventRuleView = NotificationChannelEventRule & {
    readonly type: string
}

/**
 * The per-event matrix as the contract transports it.
 *
 * Explicit rules are returned for every stored type, including a muted one, so
 * a client can render the switch without guessing the default. Unknown stored
 * types are preserved by the service read and filtered by the screen.
 */
export function eventRulesFor(
    config: NotificationChannelConfig
): ChannelEventRuleView[] {
    return Object.entries(config.eventRules ?? {}).map(([type, rule]) => ({
        type,
        ...rule,
    }))
}
