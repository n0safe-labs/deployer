import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The delivery transports the platform can actually send through today. */
export const notificationChannelKindSchema = z.enum([
    'slack',
    'discord',
    'webhook',
    'push',
    'email',
    'ntfy',
    'gotify',
    'pushover',
    'mattermost',
    'teams',
    'lark',
    'resend',
    'apprise',
])

export const notificationChannelScopeSchema = z.enum(['platform', 'project'])

export const notificationSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
    'resolved',
])

export const notificationChannelEventRuleSchema = z.object({
    enabled: z.boolean(),
    /** Overrides the channel-wide threshold for this event only. */
    minSeverity: notificationSeveritySchema.optional(),
})
export type NotificationChannelEventRule = z.output<
    typeof notificationChannelEventRuleSchema
>

/**
 * Transport-specific, NON-SECRET configuration.
 *
 * Every field is safe to return in a read. Credentials travel in `secrets`,
 * write-only, and the target URL is a credential of its own (stored sealed).
 */
export const notificationChannelConfigSchema = z.object({
    userIds: z.array(z.string().min(1)).max(500).optional(),
    recipients: z.array(z.string().min(1)).max(500).optional(),
    topic: z.string().trim().min(1).max(128).optional(),
    priority: z.number().int().min(-2).max(10).optional(),
    tags: z.array(z.string().min(1).max(64)).max(20).optional(),
    channel: z.string().trim().min(1).max(120).optional(),
    username: z.string().trim().min(1).max(120).optional(),
    from: z.string().trim().min(1).max(254).optional(),
    tag: z.string().trim().min(1).max(120).optional(),
    eventRules: z
        .record(z.string().min(1).max(120), notificationChannelEventRuleSchema)
        .optional(),
    severityThreshold: notificationSeveritySchema.nullable().optional(),
})
export type NotificationChannelConfig = z.output<
    typeof notificationChannelConfigSchema
>

/** Write-only credentials. A read never returns any of them. */
export const notificationChannelSecretsSchema = z.object({
    /** ntfy access token or Gotify application token. */
    token: z.string().min(1).max(1024).optional(),
    /** Pushover recipient key. */
    userKey: z.string().min(1).max(1024).optional(),
    /** Resend (or other Bearer API) key. */
    apiKey: z.string().min(1).max(1024).optional(),
    /** Lark bot signing secret. */
    larkSecret: z.string().min(1).max(1024).optional(),
    /**
     * Apprise destination URLs. They are credentials in their own right
     * (`pagerduty://token`, `mailto://user:pass@…`), so they are write-only and
     * never returned by a channel read.
     */
    urls: z.array(z.string().min(1).max(2048)).max(20).optional(),
})
export type NotificationChannelSecrets = z.output<
    typeof notificationChannelSecretsSchema
>

export const notificationChannelEventRuleViewSchema =
    notificationChannelEventRuleSchema.extend({
        type: z.string(),
    })
export type NotificationChannelEventRuleView = z.output<
    typeof notificationChannelEventRuleViewSchema
>

/**
 * A channel as a READ returns it.
 *
 * There is deliberately no `url`/`signingSecret`: the target is the credential, so
 * the service returns `maskedTarget` only (`OBS-013`). A caller that needs to change
 * it sends a new value; it can never read the old one back.
 */
export const notificationChannelSchema = z.object({
    id: z.uuid(),
    scope: notificationChannelScopeSchema,
    projectId: z.uuid().nullable(),
    kind: notificationChannelKindSchema,
    name: z.string(),
    maskedTarget: z.string().nullable(),
    /** Non-secret configuration; no credential is ever part of a read. */
    config: notificationChannelConfigSchema,
    /** Explicit matrix rules, including muted events. */
    eventRules: z.array(notificationChannelEventRuleViewSchema),
    /** Channel-wide minimum severity; null means every level. */
    severityThreshold: notificationSeveritySchema.nullable(),
    /** Enough configuration to attempt a send. Reachability is only a test's answer. */
    configured: z.boolean(),
    notConfiguredReason: z.string().nullable(),
    /** Empty means every notifiable event type. */
    eventTypes: z.array(z.string()),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type NotificationChannel = z.output<typeof notificationChannelSchema>

const channelBodySchema = z.object({
    scope: notificationChannelScopeSchema,
    /** Required when `scope` is `project`; refused for a platform channel. */
    projectId: z.uuid().optional(),
    kind: notificationChannelKindSchema,
    name: z.string().min(1).max(80),
    /** Slack/Discord/webhook/ntfy/Gotify/... target. Must be https. */
    url: z.url().optional(),
    /** HMAC secret for the generic `webhook` kind. */
    signingSecret: z.string().min(16).max(256).optional(),
    /** Write-only credentials; omitted fields keep their stored value on update. */
    secrets: notificationChannelSecretsSchema.optional(),
    /** Transport-specific non-secret configuration (`topic`, `from`, `priority`, …). */
    config: notificationChannelConfigSchema
        .omit({ eventRules: true, severityThreshold: true })
        .optional(),
    /** `push` kind: the accounts whose devices receive the notification. */
    userIds: z.array(z.string().min(1)).max(500).optional(),
    /** `email` / `resend` kinds: the non-secret addresses that receive the notification. */
    recipients: z.array(z.string().min(1)).max(500).optional(),
    /** The per-event × per-channel matrix. Omitted on update keeps the stored rules. */
    eventRules: z
        .record(z.string().min(1).max(120), notificationChannelEventRuleSchema)
        .optional(),
    /** Channel-wide minimum severity; null clears it. */
    severityThreshold: notificationSeveritySchema.nullable().optional(),
    eventTypes: z.array(z.string().min(1)).max(20).optional(),
    enabled: z.boolean().optional(),
})

const channelOps = standard.zod(
    notificationChannelSchema,
    'notificationChannel'
)

/**
 * Delivery configuration is a PLATFORM capability, not a project one, even for a
 * project-scoped channel: it decides where the platform makes outbound requests, so a
 * project role that can edit a project must not be able to point it at an arbitrary
 * host. The one exception is `push`, whose recipients are named explicitly.
 */
const channelsAccess = access({ permission: 'push:stats' })

/** Every channel visible to the caller (platform + one project, when given). */
export const listNotificationChannelsContract = channelOps
    .list()
    .path('/channels')
    .input(z.object({ projectId: z.uuid().optional() }))
    .output(z.object({ channels: z.array(notificationChannelSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

/** Create a channel. The secret is write-only. */
export const createNotificationChannelContract = channelOps
    .create()
    .path('/channels')
    .input((b) => b.body(channelBodySchema))
    .output(notificationChannelSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

/** Edit a channel. Omitting `url`/`signingSecret` leaves the stored secret untouched. */
export const updateNotificationChannelContract = channelOps
    .patch()
    .path('/channels/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(
                channelBodySchema
                    .omit({ scope: true, projectId: true })
                    .partial()
            )
    )
    .output(notificationChannelSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

export const deleteNotificationChannelContract = channelOps
    .delete()
    .path('/channels/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

/** The outcome of a real send, not a stored "verified" flag. */
export const testNotificationChannelOutputSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().int().optional(),
    error: z.string().optional(),
})

/** Send a test notification through the channel's adapter now. */
export const testNotificationChannelContract = channelOps
    .create()
    .path('/channels/{id}/test')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(testNotificationChannelOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

/**
 * One attempt, as stored. `kind` separates a real alert from a test and from a
 * suppression: the ledger of "why didn't I get paged" needs all three.
 */
export const notificationDeliverySchema = z.object({
    id: z.uuid(),
    channelId: z.uuid(),
    channelName: z.string().nullable(),
    kind: z.enum(['alert', 'test', 'suppressed']),
    /** Null for a test: it belongs to no incident and therefore no event. */
    eventType: z.string().nullable(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    /** HTTP attempts inside the adapter's bounded budget. */
    attempts: z.number().int().nonnegative(),
    createdAt: z.coerce.date(),
})

export type NotificationDelivery = z.output<typeof notificationDeliverySchema>

/** The delivery ledger: cursor-paged, optionally narrowed to one channel. */
export const listNotificationDeliveriesContract = channelOps
    .list()
    .path('/channels/deliveries')
    .input(
        z.object({
            channelId: z.uuid().optional(),
            /** Opaque keyset cursor from the previous page's `nextCursor`. */
            cursor: z.string().max(120).optional(),
            limit: z.number().int().min(1).max(100).optional(),
        })
    )
    .output(
        z.object({
            deliveries: z.array(notificationDeliverySchema),
            nextCursor: z.string().nullable(),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(channelsAccess)
    .build()

export const notificationChannelsContract = oc.router({
    list: listNotificationChannelsContract,
    create: createNotificationChannelContract,
    update: updateNotificationChannelContract,
    delete: deleteNotificationChannelContract,
    test: testNotificationChannelContract,
    deliveries: listNotificationDeliveriesContract,
})
