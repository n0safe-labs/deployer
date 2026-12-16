import { Context, Effect } from 'effect'

import type { ApiEnv } from '@deployer/env'
import { createGlobalModule } from '@deployer/nest-effect'
import { runbookSystemDispatchContract } from '@deployer/runtime-contracts/modules/automation'

import { EnvModule, EnvService } from '../../../config/env/env.module'
import { ServiceClient } from '../../../server/service-client/service-client'
import { PlatformSecret, type PlatformSecretShape } from '../auth/orpc/secrets'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '../auth/system-actor/system-actor'
import { DatabaseModule } from '../database/database.module'
import { DatabasePort } from '../database/storage'
import { EventConsumerRegistry } from '../events/consumers/event-consumer-registry'
import { EventsModule } from '../events/events.module'

import {
    AlertRuleRepository,
    type AlertRuleRepositoryShape,
} from './alert-control.repository'
import { builtInChannelAdapters } from './channels/adapters/adapters'
import { createEmailChannelAdapter } from './channels/email-adapter/email-adapter'
import { ChannelAdapterRegistry } from './channels/registry'
import { NotificationChannelsService } from './channels-service/channels-service'
import { NotificationControlRepository } from './control.repository'
import {
    NotificationDigest,
    notificationDigestLifecycle,
} from './digest/digest.service'
import { NotificationDispatcher } from './dispatcher/dispatcher'
import {
    NotificationEscalation,
    notificationEscalationLifecycle,
} from './on-call/escalation.service'
import { OnCallRepository } from './on-call/on-call.repository'
import { NotificationRepository } from './repository'

import type { NotificationControlRepositoryShape } from './control.repository'
import type { NotificationRepositoryShape } from './repository'

/** The consumer name a stuck notification pipeline is identified by in logs and lag. */
export const NOTIFICATION_CONSUMER_NAME = 'notifications.dispatch'

const notifyingConsumer = Symbol('shared/NotificationsConsumer')

/**
 * Notifications: channel adapters, the channel store and the outbox consumer.
 *
 * ── WHY THE CONSUMER IS REGISTERED AT BOOT ──────────────────────────────────
 * `EventConsumerRegistry` is a plain registry: a consumer that registers lazily would
 * miss every event dispatched before its first request. The provider runs when Nest
 * builds the module, which is the same point `EventsModule` registers `event.log`.
 *
 * ── WHY THE PUSH ADAPTER IS NOT HERE ────────────────────────────────────────
 * Web push needs the caller-specific VAPID keypairs and the push domain's rules, both
 * of which live in the identity service. Identity registers a `push` adapter into this
 * registry (see `push.module.ts`); a deployment without identity simply has no push
 * kind, and a push channel is recorded as an honest delivery failure.
 */
export const NotificationsModule = createGlobalModule({
    imports: [DatabaseModule, EventsModule, EnvModule],
    providers: [
        {
            provide: NotificationRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new NotificationRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: NotificationControlRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new NotificationControlRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: AlertRuleRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new AlertRuleRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: ChannelAdapterRegistry,
            useFactory: (env: EnvService) => {
                const registry = new ChannelAdapterRegistry.live()
                for (const adapter of builtInChannelAdapters)
                    Effect.runSync(registry.register(adapter))
                // SMTP is optional: the adapter is always registered so an `email`
                // channel reports a named not-configured result instead of a
                // missing-adapter failure.
                Effect.runSync(
                    registry.register(
                        createEmailChannelAdapter({
                            get: (key) => env.get(key as keyof ApiEnv),
                        })
                    )
                )
                return registry
            },
            inject: [EnvService],
        },
        {
            provide: NotificationDispatcher,
            useFactory: (
                repository: NotificationRepositoryShape,
                adapters: Context.Service.Shape<typeof ChannelAdapterRegistry>,
                control: NotificationControlRepositoryShape,
                alerts: AlertRuleRepositoryShape,
                secrets: PlatformSecretShape
            ) =>
                new NotificationDispatcher.live(
                    repository,
                    adapters,
                    undefined,
                    undefined,
                    undefined,
                    control,
                    alerts,
                    (input) => {
                        const triggerRunbooks = Effect.gen(function* () {
                            const secret = yield* secrets.get()
                            if (secret === null || secret === '') {
                                yield* Effect.logWarning(
                                    `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) skipped: platform secret unavailable`
                                )
                                return
                            }
                            const token = yield* Effect.try({
                                try: () =>
                                    signSystemActorClaim(
                                        {
                                            source: 'identity-notification-dispatcher',
                                            deliveryId: input.eventId,
                                            aud: 'runtime',
                                        },
                                        secret
                                    ),
                                catch: (cause) => cause,
                            }).pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `runbook dispatch for '${input.eventType}' skipped: system-actor claim could not be signed: ${String(cause)}`
                                    ).pipe(Effect.as(null))
                                )
                            )
                            if (token === null) return
                            const headers: Readonly<Record<string, string>> = {
                                [SYSTEM_ACTOR_HEADER]: token,
                            }
                            const services = new ServiceClient.live()
                            const client = services.clientForWithHeaders(
                                'runtime',
                                runbookSystemDispatchContract,
                                () => headers
                            )
                            yield* Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    await client({
                                        trigger: input.trigger,
                                        dedupeKey: input.dedupeKey,
                                        reason: input.reason,
                                        eventType: input.eventType,
                                        ...(input.projectId === null
                                            ? {}
                                            : { projectId: input.projectId }),
                                        ...(input.serviceId === null
                                            ? {}
                                            : {
                                                  serviceId: input.serviceId,
                                              }),
                                    })
                                },
                                catch: (cause) => cause,
                            }).pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) failed: ${String(cause)}`
                                    )
                                )
                            )
                        })
                        return triggerRunbooks.pipe(
                            Effect.provideService(PlatformSecret, secrets)
                        )
                    }
                ),
            inject: [
                NotificationRepository,
                ChannelAdapterRegistry,
                NotificationControlRepository,
                AlertRuleRepository,
                PlatformSecret,
            ],
        },
        {
            provide: NotificationChannelsService,
            useFactory: (
                repository: NotificationRepositoryShape,
                dispatcher: Context.Service.Shape<typeof NotificationDispatcher>
            ) => new NotificationChannelsService.live(repository, dispatcher),
            inject: [NotificationRepository, NotificationDispatcher],
        },
        {
            provide: OnCallRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new OnCallRepository.live(database),
            inject: [DatabasePort],
        },
        {
            // The escalation worker pages through the same dispatcher and adapters as
            // regular notifications. It lives beside the consumer so a deployment has
            // exactly one place that can page people.
            provide: NotificationEscalation,
            useFactory: (
                repository: Context.Service.Shape<typeof OnCallRepository>,
                dispatcher: Context.Service.Shape<
                    typeof NotificationDispatcher
                >,
                adapters: Context.Service.Shape<typeof ChannelAdapterRegistry>
            ) =>
                new NotificationEscalation.live(
                    repository,
                    dispatcher,
                    adapters
                ),
            inject: [
                OnCallRepository,
                NotificationDispatcher,
                ChannelAdapterRegistry,
            ],
        },
        notificationEscalationLifecycle(),
        {
            // Digests are a second lease on the same adapters/ledger. The worker runs
            // beside the outbox consumer so every install that can deliver an alert can
            // also deliver the email a person asked for.
            provide: NotificationDigest,
            useFactory: (
                control: NotificationControlRepositoryShape,
                dispatcher: Context.Service.Shape<typeof NotificationDispatcher>
            ) => new NotificationDigest.live(control, dispatcher),
            inject: [NotificationControlRepository, NotificationDispatcher],
        },
        notificationDigestLifecycle(),
        {
            // Binds the dispatcher to the outbox: every dispatched envelope reaches it. A
            // delivery failure rethrows, so the outbox row retries with its own backoff.
            provide: notifyingConsumer,
            useFactory: (
                dispatcher: Context.Service.Shape<
                    typeof NotificationDispatcher
                >,
                consumers: Context.Service.Shape<typeof EventConsumerRegistry>
            ) => {
                Effect.runSync(
                    consumers.register({
                        name: NOTIFICATION_CONSUMER_NAME,
                        handle: (event) => dispatcher.handle(event),
                    })
                )
                return { name: NOTIFICATION_CONSUMER_NAME }
            },
            inject: [NotificationDispatcher, EventConsumerRegistry],
        },
    ],
    exports: [
        NotificationRepository,
        NotificationControlRepository,
        AlertRuleRepository,
        ChannelAdapterRegistry,
        NotificationDispatcher,
        NotificationDigest,
        NotificationChannelsService,
        OnCallRepository,
        NotificationEscalation,
    ],
})
