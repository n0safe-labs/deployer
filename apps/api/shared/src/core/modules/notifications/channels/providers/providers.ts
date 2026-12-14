import { createHmac } from 'node:crypto'

import { Effect } from 'effect'

import { postForm, postJson, retryOptionsOf } from '../http/http'

import type {
    ChannelAdapter,
    ChannelSendOptions,
    ChannelTarget,
    DeliveryOutcome,
    NotificationMessage,
} from '../../types'

const noUrl: DeliveryOutcome = {
    delivered: false,
    error: 'channel has no target URL',
    attempts: 0,
}

const notConfigured = (reason: string): DeliveryOutcome => ({
    delivered: false,
    error: `not configured: ${reason}`,
    attempts: 0,
})

const withLink = (message: NotificationMessage): string =>
    message.link === null ? message.body : `${message.body}\n\n${message.link}`

const escaped = (value: string): string =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')

/**
 * ntfy.
 *
 * The operator configures the server origin (sealed as `target`, so it passes
 * the SSRF guard) and the topic (non-secret config). An access token is sent as
 * `Authorization: Bearer` and never appears in a read.
 */
export const ntfyAdapter: ChannelAdapter = {
    kind: 'ntfy',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            const topic = target.config.topic?.trim() ?? ''
            if (topic === '') return notConfigured('an ntfy topic is required')
            let url: URL
            try {
                url = new URL(target.url)
            } catch {
                return { delivered: false, error: 'target is not a valid URL' }
            }
            const last = url.pathname.split('/').filter(Boolean).pop() ?? ''
            if (last !== topic)
                url.pathname = `${url.pathname.replace(/\/+$/, '')}/${topic}`

            const priority =
                target.config.priority ??
                (message.severity === 'critical'
                    ? 5
                    : message.severity === 'warning'
                      ? 4
                      : 3)
            return postJson(
                url.toString(),
                {
                    title: message.title,
                    message: withLink(message),
                    priority,
                    ...(target.config.tags === undefined
                        ? {}
                        : { tags: [...target.config.tags] }),
                    ...(message.link === null ? {} : { click: message.link }),
                },
                {
                    Markdown: 'yes',
                    ...(target.secrets.token === undefined
                        ? {}
                        : {
                              authorization: `Bearer ${target.secrets.token}`,
                          }),
                },
                retryOptionsOf(options)
            )
        }),
}

/** Gotify: an application token travels in the query, the server origin is the sealed target. */
export const gotifyAdapter: ChannelAdapter = {
    kind: 'gotify',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            const token = target.secrets.token?.trim() ?? ''
            if (token === '')
                return notConfigured('a Gotify application token is required')
            let url: URL
            try {
                url = new URL(target.url)
            } catch {
                return { delivered: false, error: 'target is not a valid URL' }
            }
            if (!url.pathname.replace(/\/+$/, '').endsWith('/message'))
                url.pathname = `${url.pathname.replace(/\/+$/, '')}/message`
            const priority =
                target.config.priority ??
                (message.severity === 'critical'
                    ? 8
                    : message.severity === 'warning'
                      ? 5
                      : 3)
            return postJson(
                url.toString(),
                {
                    title: message.title,
                    message: withLink(message),
                    priority,
                },
                // Gotify's header form keeps the token out of the URL, so a
                // transport error cannot echo it through the query string.
                { 'x-gotify-key': token },
                retryOptionsOf(options)
            )
        }),
}

/**
 * Pushover.
 *
 * The endpoint is fixed, so no operator URL is involved. Pushover requires BOTH
 * an application token and the recipient's user key, which is why the channel
 * store gained a multi-field sealed credential instead of reusing one column.
 */
export const pushoverAdapter: ChannelAdapter = {
    kind: 'pushover',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            const token = target.secrets.token?.trim() ?? ''
            const userKey = target.secrets.userKey?.trim() ?? ''
            if (token === '' || userKey === '')
                return notConfigured(
                    'a Pushover application token and user key are required'
                )
            const priority =
                target.config.priority ??
                (message.severity === 'critical'
                    ? 1
                    : message.severity === 'warning'
                      ? 0
                      : -1)
            const fields: Record<string, string> = {
                token,
                user: userKey,
                title: message.title,
                message: withLink(message),
                priority: String(priority),
            }
            if (message.link !== null) {
                fields.url = message.link
                fields.url_title = 'Open in Deployer'
            }
            return postForm(
                'https://api.pushover.net/1/messages.json',
                fields,
                {},
                retryOptionsOf(options)
            )
        }),
}

/** Mattermost incoming webhook: Markdown in `text`, optional channel/username overrides. */
export const mattermostAdapter: ChannelAdapter = {
    kind: 'mattermost',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            return postJson(
                target.url,
                {
                    text: `**${message.title}**\n${withLink(message)}`,
                    ...(target.config.channel === undefined
                        ? {}
                        : { channel: target.config.channel }),
                    ...(target.config.username === undefined
                        ? {}
                        : { username: target.config.username }),
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/** Microsoft Teams: the Workflows webhook shape (adaptive card wrapped in a message). */
export const teamsAdapter: ChannelAdapter = {
    kind: 'teams',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            const fact = (title: string, value: string) => ({
                type: 'FactSet',
                facts: [{ title, value }],
            })
            return postJson(
                target.url,
                {
                    type: 'message',
                    attachments: [
                        {
                            contentType:
                                'application/vnd.microsoft.card.adaptive',
                            contentUrl: null,
                            content: {
                                $schema:
                                    'http://adaptivecards.io/schemas/adaptive-card.json',
                                type: 'AdaptiveCard',
                                version: '1.4',
                                body: [
                                    {
                                        type: 'TextBlock',
                                        size: 'Medium',
                                        weight: 'Bolder',
                                        text: message.title,
                                        wrap: true,
                                    },
                                    {
                                        type: 'TextBlock',
                                        text: message.body,
                                        wrap: true,
                                    },
                                    fact('Event', message.eventType),
                                    fact('Severity', message.severity),
                                    fact('Occurred', message.occurredAt),
                                    ...(message.link === null
                                        ? []
                                        : [
                                              {
                                                  type: 'ActionSet',
                                                  actions: [
                                                      {
                                                          type: 'Action.OpenUrl',
                                                          title: 'Open in Deployer',
                                                          url: message.link,
                                                      },
                                                  ],
                                              },
                                          ]),
                                ],
                            },
                        },
                    ],
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/**
 * Lark (Feishu) bot webhook.
 *
 * With a signing secret, Lark requires `timestamp` and `sign` beside the card:
 * `base64(HMAC-SHA256(key = "<timestamp>\n<secret>", data = ""))`.
 */
export const larkAdapter: ChannelAdapter = {
    kind: 'lark',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            const secret =
                target.secrets.larkSecret ?? target.signingSecret ?? ''
            const timestamp = String(Math.floor(Date.now() / 1000))
            const sign =
                secret === ''
                    ? null
                    : createHmac('sha256', `${timestamp}\n${secret}`)
                          .update('')
                          .digest('base64')
            const template =
                message.severity === 'critical'
                    ? 'red'
                    : message.severity === 'warning'
                      ? 'orange'
                      : message.severity === 'resolved'
                        ? 'green'
                        : 'blue'
            return postJson(
                target.url,
                {
                    msg_type: 'interactive',
                    ...(sign === null ? {} : { timestamp, sign }),
                    card: {
                        config: { wide_screen_mode: true },
                        header: {
                            template,
                            title: {
                                tag: 'plain_text',
                                content: message.title,
                            },
                        },
                        elements: [
                            {
                                tag: 'div',
                                text: {
                                    tag: 'lark_md',
                                    content: message.body,
                                },
                            },
                            ...(message.link === null
                                ? []
                                : [
                                      {
                                          tag: 'action',
                                          actions: [
                                              {
                                                  tag: 'button',
                                                  type: 'primary',
                                                  text: {
                                                      tag: 'plain_text',
                                                      content:
                                                          'Open in Deployer',
                                                  },
                                                  url: message.link,
                                              },
                                          ],
                                      },
                                  ]),
                        ],
                    },
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/**
 * Resend's email API.
 *
 * This is a SECOND email transport, not a second notification system: it is a
 * registered adapter beside SMTP, and the dispatcher chooses by the channel's
 * kind. The SMTP settings screen keeps owning the environment-configured
 * transport; a `resend` channel carries its own sealed API key.
 */
export const resendAdapter: ChannelAdapter = {
    kind: 'resend',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            const apiKey = target.secrets.apiKey?.trim() ?? ''
            const from = target.config.from?.trim() ?? ''
            const recipients =
                target.recipients.length > 0
                    ? target.recipients
                    : (target.config.recipients ?? [])
            if (apiKey === '')
                return notConfigured('a Resend API key is required')
            if (from === '')
                return notConfigured('a sender address is required')
            if (recipients.length === 0)
                return notConfigured('at least one recipient is required')

            const text = [
                message.title,
                '',
                message.body,
                '',
                `Event: ${message.eventType}`,
                `Severity: ${message.severity}`,
                `Occurred: ${message.occurredAt}`,
                ...(message.link === null
                    ? []
                    : [`Open in Deployer: ${message.link}`]),
            ].join('\n')
            const html = [
                `<!doctype html><html><body>`,
                `<h2>${escaped(message.title)}</h2>`,
                `<p>${escaped(message.body).replaceAll('\n', '<br>')}</p>`,
                ...(message.link === null
                    ? []
                    : [
                          `<p><a href="${escaped(message.link)}">Open in Deployer</a></p>`,
                      ]),
                `<p><small>Event: ${escaped(message.eventType)}<br>Severity: ${escaped(
                    message.severity
                )}<br>Occurred: ${escaped(message.occurredAt)}</small></p>`,
                `</body></html>`,
            ].join('')

            return postJson(
                'https://api.resend.com/emails',
                {
                    from,
                    to: recipients,
                    subject: message.title,
                    text,
                    html,
                },
                { authorization: `Bearer ${apiKey}` },
                retryOptionsOf(options)
            )
        }),
}

/**
 * Apprise's notification API.
 *
 * An Apprise endpoint either carries a configured key in its path or accepts the
 * destination URLs in the body. Both shapes are real; the adapter sends the
 * explicit URLs when the operator configured any.
 */
export const appriseAdapter: ChannelAdapter = {
    kind: 'apprise',
    send: (
        target: ChannelTarget,
        message: NotificationMessage,
        options?: ChannelSendOptions
    ) =>
        Effect.promise(async (): Promise<DeliveryOutcome> => {
            if (target.url === null) return noUrl
            // Destination URLs are credentials for Apprise, so they live in the
            // sealed blob rather than the readable config. `config.urls` is only a
            // read-through for a row written before that move; writes drop it and
            // reads never return it.
            const urls = target.secrets.urls ?? target.config.urls ?? []
            const type: 'info' | 'success' | 'warning' | 'failure' =
                message.severity === 'resolved'
                    ? 'success'
                    : message.severity === 'critical'
                      ? 'failure'
                      : message.severity === 'warning'
                        ? 'warning'
                        : 'info'
            return postJson(
                target.url,
                {
                    ...(urls.length === 0 ? {} : { urls: [...urls] }),
                    ...(target.config.tag === undefined
                        ? {}
                        : { tag: target.config.tag }),
                    title: message.title,
                    body: withLink(message),
                    type,
                },
                {},
                retryOptionsOf(options)
            )
        }),
}

/** The vendor adapters this module registers at boot. `push` is identity's. */
export const providerChannelAdapters: readonly ChannelAdapter[] = [
    ntfyAdapter,
    gotifyAdapter,
    pushoverAdapter,
    mattermostAdapter,
    teamsAdapter,
    larkAdapter,
    resendAdapter,
    appriseAdapter,
]
