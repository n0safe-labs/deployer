import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    EmailSettings,
    EmailSettingsUpdate,
    EmailTestInput,
    EmailTestResult,
} from '@deployer/bff-contracts'
import type { ApiEnv } from '@deployer/env'
import { NotificationChannelInvalid } from '@deployer/shared/core/modules/notifications/errors'
import { isValidEmailAddress, normalizeRecipients, resolveSmtpConfig, sendSmtpMail } from '@deployer/shared/core/modules/notifications/channels/smtp/smtp'

import { NotificationRepository } from '../../notifications/remote/notification.repository'
import type { NotificationChannelRow } from '../../notifications/remote/types'
import type { NotificationRepositoryShape } from '../../notifications/remote/notification.repository'

import { EmailEnvPort } from '../email.ports'

const EMAIL_CHANNEL_NAME = 'Email alerts'

export type EmailSettingsServiceShape = {
    readonly status: () => Effect.Effect<
        EmailSettings,
        unknown,
        NotificationRepository | EmailEnvPort
    >
    readonly update: (
        input: EmailSettingsUpdate
    ) => Effect.Effect<
        EmailSettings,
        unknown,
        NotificationRepository | EmailEnvPort
    >
    readonly test: (
        input: EmailTestInput
    ) => Effect.Effect<
        EmailTestResult,
        unknown,
        NotificationRepository | EmailEnvPort
    >
}

const envSource = (
    env: Pick<Context.Service.Shape<typeof EmailEnvPort>, 'get'>
) => ({
    get: (key: string) => env.get(key as keyof ApiEnv),
})

function recipientsOf(channel: NotificationChannelRow | null): string[] {
    if (channel === null) return []
    return (channel.config.recipients ?? []).filter((address) =>
        isValidEmailAddress(address)
    )
}

function findChannel(
    channels: readonly NotificationChannelRow[]
): NotificationChannelRow | null {
    return (
        channels.find(
            (channel) =>
                channel.kind === 'email' &&
                (channel.name === EMAIL_CHANNEL_NAME ||
                    channel.scope === 'platform')
        ) ?? null
    )
}

function transportOf(
    config: ReturnType<typeof resolveSmtpConfig>
): EmailSettings['transport'] {
    if (config.status !== 'configured') return null
    return {
        host: config.config.host,
        port: config.config.port,
        secure: config.config.secure,
        starttls: config.config.starttls,
        from: config.config.from.address,
        replyTo: config.config.replyTo?.address ?? null,
    }
}

function lastDeliveryOf(
    row:
        | {
              readonly status: 'delivered' | 'failed' | 'suppressed'
              readonly statusCode: number | null
              readonly error: string | null
              readonly createdAt: Date
          }
        | undefined
): EmailSettings['lastDelivery'] {
    if (row === undefined) return null
    return {
        status: row.status,
        statusCode: row.statusCode,
        error: row.error,
        at: row.createdAt.toISOString(),
    }
}

function readSettings(
    repository: NotificationRepositoryShape,
    env: Pick<Context.Service.Shape<typeof EmailEnvPort>, 'get'>
): Effect.Effect<EmailSettings, unknown> {
    return Effect.gen(function* () {
        const config = resolveSmtpConfig(envSource(env))
        const channels = yield* repository.listChannels(null)
        const channel = findChannel(channels)
        const deliveries =
            channel === null
                ? []
                : yield* repository.listDeliveries({
                      limit: 1,
                      channelId: channel.id,
                      before: null,
                  })
        return {
            configured: config.status === 'configured',
            misconfigured: config.status === 'misconfigured',
            reason: config.status === 'configured' ? null : config.reason,
            transport: transportOf(config),
            from:
                config.status === 'configured'
                    ? config.config.from.address
                    : null,
            recipients: recipientsOf(channel),
            enabled: channel?.enabled ?? false,
            channelId: channel?.id ?? null,
            lastDelivery: lastDeliveryOf(deliveries[0]),
        }
    })
}

class EmailSettingsServiceImpl implements EmailSettingsServiceShape {
    status(): ReturnType<EmailSettingsServiceShape['status']> {
        return Effect.gen(function* () {
            const repository = yield* NotificationRepository
            const env = yield* EmailEnvPort
            return yield* readSettings(repository, env)
        })
    }

    update(
        input: EmailSettingsUpdate
    ): ReturnType<EmailSettingsServiceShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* NotificationRepository
            const env = yield* EmailEnvPort
            const recipients = normalizeRecipients(input.recipients)
            const invalid = recipients.find(
                (recipient) => !isValidEmailAddress(recipient)
            )
            if (invalid !== undefined) {
                return yield* Effect.fail(
                    new NotificationChannelInvalid({
                        reason: `'${invalid}' is not a valid email address`,
                    })
                )
            }

            const channels = yield* repository.listChannels(null)
            const existing = findChannel(channels)
            if (existing === null) {
                yield* repository.createChannel({
                    scope: 'platform',
                    projectId: null,
                    kind: 'email',
                    name: EMAIL_CHANNEL_NAME,
                    target: null,
                    signingSecret: null,
                    secrets: {},
                    config: { recipients: [...recipients] },
                    eventTypes: [],
                    enabled: input.enabled,
                })
            } else {
                yield* repository.updateChannel(existing.id, {
                    config: {
                        ...existing.config,
                        recipients: [...recipients],
                    },
                    enabled: input.enabled,
                })
            }
            return yield* readSettings(repository, env)
        })
    }

    test(input: EmailTestInput): ReturnType<EmailSettingsServiceShape['test']> {
        return Effect.gen(function* () {
            const repository = yield* NotificationRepository
            const env = yield* EmailEnvPort
            const config = resolveSmtpConfig(envSource(env))
            if (config.status !== 'configured') {
                return {
                    delivered: false,
                    statusCode: null,
                    message: config.reason,
                }
            }

            const channels = yield* repository.listChannels(null)
            const channel = findChannel(channels)
            const stored = recipientsOf(channel)
            const requested = input.to === undefined ? null : input.to.trim()
            if (requested !== null && !isValidEmailAddress(requested)) {
                return {
                    delivered: false,
                    statusCode: null,
                    message: `'${requested}' is not a valid email address`,
                }
            }
            const recipients =
                requested === null ? stored : ([requested] as const)
            if (recipients.length === 0) {
                return {
                    delivered: false,
                    statusCode: null,
                    message:
                        'No recipients are configured. Add at least one address before sending a test.',
                }
            }

            const result = yield* Effect.tryPromise(() =>
                sendSmtpMail(config.config, {
                    to: [...recipients],
                    subject: 'Deployer email test',
                    text: 'This is a test notification from Deployer. If you can read it, SMTP delivery is configured correctly.',
                    html: '<p>This is a test notification from <strong>Deployer</strong>.</p><p>If you can read it, SMTP delivery is configured correctly.</p>',
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.succeed({
                        delivered: false,
                        statusCode: null,
                        error:
                            cause instanceof Error
                                ? cause.message
                                : 'The SMTP server did not answer',
                    })
                )
            )

            if (channel !== null) {
                yield* repository
                    .recordDelivery({
                        eventId: randomUUID(),
                        channelId: channel.id,
                        incidentId: null,
                        status: result.delivered ? 'delivered' : 'failed',
                        ...(result.statusCode === undefined ||
                        result.statusCode === null
                            ? {}
                            : { statusCode: result.statusCode }),
                        ...(result.error === undefined
                            ? {}
                            : { error: result.error }),
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `email test delivery could not be recorded: ${String(cause)}`
                            )
                        )
                    )
            }

            return {
                delivered: result.delivered,
                statusCode: result.statusCode ?? null,
                message: result.delivered
                    ? `Test email delivered to ${recipients.join(', ')}`
                    : (result.error ?? 'The SMTP server refused the message'),
            }
        })
    }
}

export class EmailSettingsService extends Context.Service<
    EmailSettingsService,
    EmailSettingsServiceShape
>()('bff/EmailSettingsService') {
    static readonly live = EmailSettingsServiceImpl
}
