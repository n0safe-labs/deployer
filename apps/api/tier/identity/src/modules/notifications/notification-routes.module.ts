import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import {
    NotificationRepository,
    NotificationsModule,
    type NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { NotificationRouteInternalController } from './controllers/notification-route-internal.controller'
import { NotificationRouteRepository } from './repositories/notification-route.repository'
import {
    NOTIFICATION_ROUTE_CONSUMER_NAME,
    NotificationRouteConsumer,
} from './services/notification-route-consumer.service'

import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { Context } from 'effect'
import type { NotificationRouteRepositoryShape } from './repositories/notification-route.repository'
import type { NotificationRouteConsumerShape } from './services/notification-route-consumer.service'

const notificationRouteConsumerRegistration = Symbol(
    'identity/NotificationRouteConsumerRegistration'
)

/** Identity owns the notification route, rule-link, ack and digest rows and consumes outbox events into them. */
export class NotificationRoutesDomainModule extends createModuleContext(
    {
        imports: [EventsModule, NotificationsModule],
        controllers: [NotificationRouteInternalController],
        providers: [
            {
                provide: NotificationRouteRepository,
                useClass: NotificationRouteRepository.live,
            },
            {
                provide: NotificationRouteConsumer,
                useFactory: (
                    routes: NotificationRouteRepositoryShape,
                    messages: NotificationRepositoryShape
                ) => new NotificationRouteConsumer.live(routes, messages),
                inject: [NotificationRouteRepository, NotificationRepository],
            },
            {
                provide: notificationRouteConsumerRegistration,
                useFactory: (
                    consumer: NotificationRouteConsumerShape,
                    consumers: EventConsumerRegistryShape,
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => {
                    Effect.runSync(
                        consumers.register({
                            name: NOTIFICATION_ROUTE_CONSUMER_NAME,
                            handle: (event) =>
                                consumer
                                    .handle(event)
                                    .pipe(
                                        Effect.provideService(
                                            DatabasePort,
                                            database
                                        )
                                    ),
                        })
                    )
                    return { name: NOTIFICATION_ROUTE_CONSUMER_NAME }
                },
                inject: [
                    NotificationRouteConsumer,
                    EventConsumerRegistry,
                    DatabasePort,
                ],
            },
        ],
    },
    DatabasePort
) {}
