import { Context, Effect } from 'effect'

import type {
    IntegrationChannelEventRuleInput,
    IntegrationChannelKind,
    IntegrationChannelSecrets,
    IntegrationChannels,
    IntegrationDeliveries,
    IntegrationPush,
    IntegrationPushTest,
    IntegrationSeverity,
} from '@deployer/bff-contracts'
import type { ApiEnv } from '@deployer/env'
import {
    pushContract,
    type NotificationChannelConfig,
} from '@deployer/identity-contracts'
import { resolveSmtpConfig } from '@deployer/shared/core/modules/notifications/index'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import {
    EVENT_CATALOG,
    SWITCHABLE_TYPES,
    filterFor,
} from '../event-catalog/event-catalog'
import {
    IntegrationsClientsPort,
    IntegrationsEnvPort,
} from '../integrations.clients.port'
import {
    IntegrationChannelMissingError,
    IntegrationNoEventsError,
} from '../integrations.errors'
import {
    attemptsState,
    failedSources,
    latestAttempts,
    toChannel,
    toDelivery,
    toPushDevice,
} from '../mappers/mappers'

/** How much of the ledger the channel list reads to find each channel's newest attempt. */
const ATTEMPT_WINDOW = 100

/** One page of the delivery log. */
const LOG_PAGE = 50

/**
 * Why an email channel is not sendable when the platform has no SMTP transport.
 *
 * Identity's own readiness only knows the stored recipients: it cannot see the
 * BFF's environment, so an email channel with recipients would read as
 * configured on a platform that cannot send mail at all. The channel list
 * therefore checks the same `resolveSmtpConfig` the email adapter uses and
 * names the missing setting instead of claiming sendability.
 */
const EMAIL_MISSING_SMTP_REASON =
    'Not configured: this platform has no SMTP transport (Settings → Email).'

const envSource = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): { readonly get: (key: string) => unknown } => ({
    get: (key: string) => env.get(key as keyof ApiEnv),
})

/**
 * The filter to store for a chosen set of events, or a refusal.
 *
 * `[]` is the API's "every event", so choosing nothing switchable must never reach it.
 */
function storedFilter(
    events: readonly string[]
): Effect.Effect<string[], IntegrationNoEventsError> {
    const chosen = SWITCHABLE_TYPES.filter((type) => events.includes(type))
    if (chosen.length === 0) {
        return Effect.fail(new IntegrationNoEventsError({ requested: events }))
    }
    return Effect.succeed(filterFor(chosen))
}

/**
 * The matrix the identity contract accepts: an explicit `null` threshold is
 * omitted, because "no threshold" is the absence of the key there.
 */
function storedEventRules(
    rules: Readonly<Record<string, IntegrationChannelEventRuleInput>>
): Record<string, { enabled: boolean; minSeverity?: IntegrationSeverity }> {
    return Object.fromEntries(
        Object.entries(rules).map(([type, rule]) => [
            type,
            {
                enabled: rule.enabled,
                ...(rule.minSeverity === null
                    ? {}
                    : { minSeverity: rule.minSeverity }),
            },
        ])
    )
}

/**
 * Notification channels, the delivery log and the caller's own push devices.
 *
 * ── WHY THE LIST JOINS THE LEDGER ───────────────────────────────────────────
 * A channel is never called "connected": the only thing known about it is what an
 * attempt actually answered. The list therefore reads the newest attempts alongside the
 * channels so each row can say "last attempt", and says whether a missing attempt is a
 * fact (`complete`), unknowable (`partial`) or unread (`unavailable`).
 *
 * ── WHY THE TARGET IS NEVER RETURNED ────────────────────────────────────────
 * A channel's address or secret is a credential. Identity returns a mask only; an edit
 * that omits the address keeps the stored one.
 */
class NotificationsServiceImpl {
    channels() {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const env = yield* IntegrationsEnvPort
            const push = clients.effectFor('identity', pushContract)
            const sections: Section[] = []

            const [list, ledger] = yield* Effect.all(
                [
                    optional(sections, 'channels', push.channels.list({})),
                    optional(
                        sections,
                        'attempts',
                        push.channels.deliveries({ limit: ATTEMPT_WINDOW })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const latest = latestAttempts(ledger?.deliveries ?? [])
            // The same resolver the email adapter sends through: when it is not
            // `configured`, an email channel cannot attempt a send even if its
            // recipients are stored, so it must not read as configured.
            const smtpConfigured =
                resolveSmtpConfig(envSource(env)).status === 'configured'
            const view: IntegrationChannels = {
                channels: (list?.channels ?? []).map((channel) => {
                    const mapped = toChannel(
                        channel,
                        latest.get(channel.id) ?? null
                    )
                    if (channel.kind === 'email' && !smtpConfigured) {
                        return {
                            ...mapped,
                            configured: false,
                            notConfiguredReason: EMAIL_MISSING_SMTP_REASON,
                        }
                    }
                    return mapped
                }),
                events: [...EVENT_CATALOG],
                attempts:
                    list === null
                        ? 'unavailable'
                        : attemptsState(
                              ledger === null
                                  ? null
                                  : {
                                        rows: ledger.deliveries,
                                        nextCursor: ledger.nextCursor,
                                    }
                          ),
                notChecked: failedSources(sections, [
                    'channels',
                    'attempts',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    createChannel(input: {
        kind: IntegrationChannelKind
        name: string
        url?: string | undefined
        signingSecret?: string | undefined
        secrets?: IntegrationChannelSecrets | undefined
        config?: NotificationChannelConfig | undefined
        userIds?: string[] | undefined
        recipients?: string[] | undefined
        eventRules?:
            | Readonly<Record<string, IntegrationChannelEventRuleInput>>
            | undefined
        severityThreshold?: IntegrationSeverity | null | undefined
        events: string[]
        enabled: boolean
    }) {
        return Effect.gen(function* () {
            const eventTypes = yield* storedFilter(input.events)
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const created = yield* push.channels.create({
                // Platform channels see every project; a project's own channels are not offered here.
                scope: 'platform',
                kind: input.kind,
                name: input.name,
                eventTypes,
                enabled: input.enabled,
                ...(input.url === undefined ? {} : { url: input.url }),
                ...(input.signingSecret === undefined
                    ? {}
                    : { signingSecret: input.signingSecret }),
                ...(input.secrets === undefined
                    ? {}
                    : { secrets: input.secrets }),
                ...(input.config === undefined ? {} : { config: input.config }),
                ...(input.userIds === undefined
                    ? {}
                    : { userIds: input.userIds }),
                ...(input.recipients === undefined
                    ? {}
                    : { recipients: input.recipients }),
                ...(input.eventRules === undefined
                    ? {}
                    : {
                          eventRules: storedEventRules(input.eventRules),
                      }),
                ...(input.severityThreshold === undefined
                    ? {}
                    : { severityThreshold: input.severityThreshold }),
            })
            return {
                id: created.id,
                name: created.name,
                kind: created.kind,
                enabled: created.enabled,
            }
        })
    }

    updateChannel(
        id: string,
        input: {
            kind?: IntegrationChannelKind | undefined
            name?: string | undefined
            url?: string | undefined
            signingSecret?: string | undefined
            secrets?: IntegrationChannelSecrets | undefined
            config?: NotificationChannelConfig | undefined
            userIds?: string[] | undefined
            recipients?: string[] | undefined
            eventRules?:
                | Readonly<Record<string, IntegrationChannelEventRuleInput>>
                | undefined
            severityThreshold?: IntegrationSeverity | null | undefined
            events?: string[] | undefined
            enabled?: boolean | undefined
        }
    ) {
        return Effect.gen(function* () {
            const eventTypes =
                input.events === undefined
                    ? undefined
                    : yield* storedFilter(input.events)
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const updated = yield* push.channels.update({
                params: { id },
                body: {
                    ...(input.kind === undefined ? {} : { kind: input.kind }),
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.url === undefined ? {} : { url: input.url }),
                    ...(input.signingSecret === undefined
                        ? {}
                        : { signingSecret: input.signingSecret }),
                    ...(input.secrets === undefined
                        ? {}
                        : { secrets: input.secrets }),
                    ...(input.config === undefined
                        ? {}
                        : { config: input.config }),
                    ...(input.userIds === undefined
                        ? {}
                        : { userIds: input.userIds }),
                    ...(input.recipients === undefined
                        ? {}
                        : { recipients: input.recipients }),
                    ...(input.eventRules === undefined
                        ? {}
                        : {
                              eventRules: storedEventRules(input.eventRules),
                          }),
                    ...(input.severityThreshold === undefined
                        ? {}
                        : { severityThreshold: input.severityThreshold }),
                    ...(eventTypes === undefined ? {} : { eventTypes }),
                    ...(input.enabled === undefined
                        ? {}
                        : { enabled: input.enabled }),
                },
            })
            return {
                id: updated.id,
                name: updated.name,
                kind: updated.kind,
                enabled: updated.enabled,
            }
        })
    }

    deleteChannel(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            yield* push.channels.delete({ params: { id } })
            return { id }
        })
    }

    /**
     * A real send through the channel's adapter. Identity writes the attempt to the
     * ledger before it answers, so the result survives a reload.
     */
    testChannel(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            // The service's test procedure is typed with the channel as its body (it ignores
            // it and sends a test), so the stored channel is read and passed along.
            const list = yield* push.channels.list({})
            const channel = list.channels.find((entry) => entry.id === id)
            if (channel === undefined) {
                return yield* new IntegrationChannelMissingError({
                    channelId: id,
                })
            }
            const result = yield* push.channels.test({
                params: { id },
                body: channel,
            })
            return {
                delivered: result.delivered,
                statusCode: result.statusCode ?? null,
                error: result.error ?? null,
                at: new Date().toISOString(),
            }
        })
    }

    deliveries(input: {
        channelId?: string | undefined
        cursor?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const page = yield* push.channels.deliveries({
                limit: LOG_PAGE,
                ...(input.channelId === undefined
                    ? {}
                    : { channelId: input.channelId }),
                ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
            })
            const view: IntegrationDeliveries = {
                deliveries: page.deliveries.map(toDelivery),
                nextCursor: page.nextCursor,
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    pushDevices() {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const sections: Section[] = []

            const [key, subscriptions] = yield* Effect.all(
                [
                    optional(sections, 'key', push.getPublicKey({})),
                    optional(sections, 'devices', push.getSubscriptions({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            // No VAPID keypair answers with an empty key: push is not set up, which is
            // a fact about the platform and not a read failure.
            const publicKey =
                key === null || key.publicKey === '' ? null : key.publicKey
            const view: IntegrationPush = {
                publicKey,
                configured: key === null ? null : publicKey !== null,
                devices: (subscriptions?.subscriptions ?? []).map(toPushDevice),
                notChecked: failedSources(sections, [
                    'key',
                    'devices',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    subscribePush(input: {
        endpoint: string
        p256dh: string
        auth: string
        deviceName?: string | undefined
        userAgent?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const subscribed = yield* push.subscribe({
                endpoint: input.endpoint,
                keys: { p256dh: input.p256dh, auth: input.auth },
                ...(input.deviceName === undefined
                    ? {}
                    : { deviceName: input.deviceName }),
                ...(input.userAgent === undefined
                    ? {}
                    : { userAgent: input.userAgent }),
            })
            return { id: subscribed.id, deviceName: subscribed.deviceName }
        })
    }

    unsubscribePush(endpoint: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const done = yield* push.unsubscribe({ endpoint })
            return { removed: done.success }
        })
    }

    testPush() {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const push = clients.effectFor('identity', pushContract)
            const result = yield* push.sendTestNotification({})
            const view: IntegrationPushTest = {
                configured: result.configured,
                sent: result.success,
                failed: result.failed,
                total: result.total,
                reason: result.reason ?? null,
            }
            return view
        })
    }
}

export type NotificationsServiceShape = NotificationsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class NotificationsService extends Context.Service<
    NotificationsService,
    NotificationsServiceShape
>()('bff/NotificationsService') {
    static readonly live = NotificationsServiceImpl
}
