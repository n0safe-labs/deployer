import { Effect } from 'effect'

import type { ApiEnv } from '@deployer/env'
import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '../../../config/env/env.module'
import { ServiceClients } from '../../../server/service-client/service-client'
import { PlatformSecret } from '../auth/orpc/secrets'
import { DatabaseModule } from '../database/database.module'
import { DatabasePort } from '../database/storage'
import { EventConsumerRegistry } from '../events/consumers/event-consumer-registry'
import { EventsModule } from '../events/events.module'
import { PeerReads } from '../peer-reads/peer-reads'

import {
    AlertRuleRepository,
    type AlertRuleRepositoryShape,
} from './alert-control.repository'
import { builtInChannelAdapters } from './channels/adapters/adapters'
import { createEmailChannelAdapter } from './channels/email-adapter/email-adapter'
import { ChannelAdapterRegistry } from './channels/registry'
import { NotificationChannelsService } from './channels-service/channels-service'
import { NotificationControlRepository } from './control.repository'
import { NotificationDigest } from './digest/digest.service'
import { NotificationDispatcher } from './dispatcher/dispatcher'
import { NotificationEscalation } from './on-call/escalation.service'
import { OnCallRepository } from './on-call/on-call.repository'
import { NotificationRepository } from './repository'

import type { NotificationControlRepositoryShape } from './control.repository'
import type { NotificationRepositoryShape } from './repository'
import type { PlatformSecretShape } from '../auth/orpc/secrets'
import type { ServiceClientRegistry } from '../../../server/service-client/service-client'
import type { Context } from 'effect'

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
                database: Context.Service.Shape<typeof DatabasePort>,
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new NotificationRepository.live(
                    database,
                    new PeerReads(services, secrets, 'svc-identity')
                ),
            inject: [DatabasePort, ServiceClients, PlatformSecret],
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
                alerts: AlertRuleRepositoryShape
            ) =>
                new NotificationDispatcher.live(
                    repository,
                    adapters,
                    undefined,
                    undefined,
                    undefined,
                    control,
                    alerts
                ),
            inject: [
                NotificationRepository,
                ChannelAdapterRegistry,
                NotificationControlRepository,
                AlertRuleRepository,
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
            // The escalation path pages through the same dispatcher and adapters
            // as regular notifications. Its periodic lifecycle runs as the
            // standalone identity worker queue job
            // `identity.notifications.escalation`, not a module loop.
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
        {
            // Digests are a second lease on the same adapters/ledger. Their
            // periodic lifecycle runs as the standalone identity worker queue job
            // `identity.notifications.digest`, not a module loop.
            provide: NotificationDigest,
            useFactory: (
                control: NotificationControlRepositoryShape,
                dispatcher: Context.Service.Shape<typeof NotificationDispatcher>
            ) => new NotificationDigest.live(control, dispatcher),
            inject: [NotificationControlRepository, NotificationDispatcher],
        },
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
