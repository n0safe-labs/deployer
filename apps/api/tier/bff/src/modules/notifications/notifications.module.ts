import { Effect } from 'effect'

import type { ApiEnv } from '@deployer/env'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import {
    AlertRuleRepository,
    ChannelAdapterRegistry,
    NotificationControlRepository,
    NotificationDispatcher,
    NotificationRepository,
    OnCallRepository,
    builtInChannelAdapters,
    createEmailChannelAdapter,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleRepositoryShape,
    NotificationControlRepositoryShape,
    NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { MaintenanceController } from './controllers/maintenance.controller'
import { NotificationAcksController } from './controllers/notification-acks.controller'
import { NotificationDigestsController } from './controllers/notification-digests.controller'
import { NotificationRoutesController } from './controllers/notification-routes.controller'
import { NotificationSettingsController } from './controllers/notification-settings.controller'
import { NotificationEnvPort } from './notifications.ports'
import { NotificationRouteRepository } from './repositories/notification-route.repository'
import { MaintenanceService } from './services/maintenance.service'
import {
    NOTIFICATION_ROUTE_CONSUMER_NAME,
    NotificationRouteConsumer,
} from './services/notification-route-consumer.service'
import { NotificationRouteDigestFlusher } from './services/notification-route-digest-flusher.service'
import { NotificationRoutesService } from './services/notification-route.service'
import { NotificationSettingsService } from './services/notification-settings.service'

import type { Context } from 'effect'

/** The provider that registers the routing consumer at boot; its value is only a marker. */
const notificationRouteConsumer = Symbol(
    'bff/NotificationRouteConsumerRegistration'
)

/**
 * Settings → Notifications and Alerts → Maintenance, Acknowledgements, Digests.
 *
 * The screens share the control repository (preferences, digest queue,
 * maintenance windows) but not a write path: preferences are self-scoped,
 * maintenance is a platform setting, and routing rules project into the shared
 * `alert_rules` layer.
 *
 * ── WHY THE DISPATCHER IS BUILT HERE ────────────────────────────────────────
 * A route digest is delivered by the SAME dispatcher the alert path uses: same
 * adapters, same maintenance/silence evaluation, same delivery ledger. Importing
 * `NotificationsModule` would register its outbox consumer and digest worker a
 * second time in this process; building the collaborators directly keeps only
 * this module's `notifications.route` consumer registered.
 *
 * ── WHY THE CONSUMER IS REGISTERED AT BOOT ─────────────────────────────────
 * `EventConsumerRegistry` is a plain registry: a consumer that registers lazily
 * would miss every event the outbox dispatches before its first request. The
 * provider runs when Nest builds the module. The core `EventsModule` is already
 * in the BFF graph (SetupModule → CoreReachabilityModule), and importing it here
 * makes that dependency explicit rather than relying on module-load order.
 */
export class NotificationsModule extends createModuleContext(
    {
        imports: [EnvModule, PlatformAuditModule, EventsModule],
        controllers: [
            NotificationSettingsController,
            MaintenanceController,
            NotificationRoutesController,
            NotificationAcksController,
            NotificationDigestsController,
        ],
        providers: [
            {
                provide: NotificationControlRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationControlRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: NotificationRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: NotificationRouteRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationRouteRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: OnCallRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new OnCallRepository.live(database),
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
                    adapters: Context.Service.Shape<
                        typeof ChannelAdapterRegistry
                    >,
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
                provide: NotificationEnvPort,
                useExisting: EnvService,
            },
            {
                provide: NotificationSettingsService,
                useClass: NotificationSettingsService.live,
            },
            {
                provide: MaintenanceService,
                useClass: MaintenanceService.live,
            },
            {
                provide: NotificationRoutesService,
                useClass: NotificationRoutesService.live,
            },
            {
                // The flusher owns its options (interval/clock/owner/batch/claim
                // TTL); useFactory keeps Nest from resolving the optional options
                // object as a class parameter.
                provide: NotificationRouteDigestFlusher,
                useFactory: () => new NotificationRouteDigestFlusher.live(),
            },
            serviceLifecycle(NotificationRouteDigestFlusher),
            {
                // The consumer's stores are constructor arguments, like the
                // dispatcher's: the outbox calls `handle` with no Effect context.
                provide: NotificationRouteConsumer,
                useFactory: (
                    routes: Context.Service.Shape<
                        typeof NotificationRouteRepository
                    >,
                    messages: NotificationRepositoryShape
                ) => new NotificationRouteConsumer.live(routes, messages),
                inject: [NotificationRouteRepository, NotificationRepository],
            },
            {
                // Binds the routing consumer to the outbox: every dispatched
                // envelope opens the deadlines/queues the matching routes ask for.
                // A failure rethrows, so the outbox row retries.
                provide: notificationRouteConsumer,
                useFactory: (
                    consumer: Context.Service.Shape<
                        typeof NotificationRouteConsumer
                    >,
                    consumers: Context.Service.Shape<
                        typeof EventConsumerRegistry
                    >
                ) => {
                    Effect.runSync(
                        consumers.register({
                            name: NOTIFICATION_ROUTE_CONSUMER_NAME,
                            handle: (event) => consumer.handle(event),
                        })
                    )
                    return { name: NOTIFICATION_ROUTE_CONSUMER_NAME }
                },
                inject: [NotificationRouteConsumer, EventConsumerRegistry],
            },
        ],
    },
    DatabasePort,
    NotificationEnvPort,
    PlatformAuditRepository,
    PlatformAuditService,
    NotificationControlRepository,
    NotificationRepository,
    NotificationRouteRepository,
    OnCallRepository,
    AlertRuleRepository,
    ChannelAdapterRegistry,
    NotificationDispatcher,
    NotificationRoutesService,
    NotificationRouteDigestFlusher
) {}
