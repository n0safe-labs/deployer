import { createHmac } from 'node:crypto'

import { Effect } from 'effect'

import { postJson, retryOptionsOf } from '../http/http'
import { providerChannelAdapters } from '../providers/providers'

import type {
    ChannelAdapter,
    ChannelSendOptions,
    ChannelTarget,
    DeliveryOutcome,
    NotificationMessage,
} from '../../types'

const noTarget: DeliveryOutcome = {
    delivered: false,
    error: 'channel has no target URL',
}

/** Slack incoming webhook. `mrkdwn` is the format Slack renders in `text`. */
export const slackAdapter: ChannelAdapter = {
    kind: 'slack',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noTarget
            const link =
                message.link === null
                    ? ''
                    : `\n<${message.link}|Open in Deployer>`
            return postJson(
                target.url,
                {
                    text: `*${message.title}*\n${message.body}${link}`,
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/** Discord webhook, with an embed so the severity colour is visible in the channel. */
export const discordAdapter: ChannelAdapter = {
    kind: 'discord',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noTarget
            const color =
                message.severity === 'critical'
                    ? 0xd93025
                    : message.severity === 'resolved'
                      ? 0x1e8e3e
                      : 0xf9ab00
            return postJson(
                target.url,
                {
                    content: `**${message.title}**\n${message.body}`,
                    embeds: [
                        {
                            title: message.eventType,
                            description: message.body,
                            url: message.link ?? undefined,
                            color,
                            timestamp: message.occurredAt,
                        },
                    ],
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/**
 * The signature a receiver verifies: HMAC-SHA256 over `<timestamp>.<body>`.
 *
 * The timestamp is inside the signed material so a captured payload cannot be
 * replayed with a fresh timestamp.
 */
export function signWebhookPayload(
    secret: string,
    timestamp: string,
    body: string
): string {
    return createHmac('sha256', secret)
        .update(`${timestamp}.${body}`)
        .digest('hex')
}

/** Generic signed webhook (`OBS-014`). */
export const webhookAdapter: ChannelAdapter = {
    kind: 'webhook',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noTarget
            const payload = {
                eventId: message.eventId,
                eventType: message.eventType,
                severity: message.severity,
                title: message.title,
                text: message.body,
                resourceKey: message.resourceKey,
                projectId: message.projectId,
                occurredAt: message.occurredAt,
                link: message.link,
            }
            const timestamp = new Date().toISOString()
            // Signed over the exact bytes that are sent: `postJson` serializes `payload` once,
            // and the receiver HMACs the raw request body.
            const signature =
                target.signingSecret === null
                    ? null
                    : signWebhookPayload(
                          target.signingSecret,
                          timestamp,
                          JSON.stringify(payload)
                      )

            return postJson(
                target.url,
                payload,
                {
                    'x-deployer-event': message.eventType,
                    'x-deployer-timestamp': timestamp,
                    ...(signature === null
                        ? {}
                        : { 'x-deployer-signature': `sha256=${signature}` }),
                },
                retryOptionsOf(options)
            )
        }),
}

/**
 * The adapters the platform ships with. `push` is registered by the identity
 * service and `email` by the notifications module (it reads SMTP from env); the
 * vendor adapters beside the chat/webhook set share the same registry, HTTP
 * guard and delivery ledger — there is no second notification path.
 */
export const builtInChannelAdapters: readonly ChannelAdapter[] = [
    slackAdapter,
    discordAdapter,
    webhookAdapter,
    ...providerChannelAdapters,
]
