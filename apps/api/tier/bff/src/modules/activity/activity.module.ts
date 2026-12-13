import { Context, Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    NotificationControlRepository,
    type NotificationControlRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import type { EventConsumerRegistryShape } from '@/core/modules/events/consumers/event-consumer-registry'
import { EventConsumerRegistry } from '@/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@/core/modules/events/events.module'

import { AttentionItemRepository } from '../attention/repositories/attention-item.repository'
import { ScreenReadService } from '../shared/services/screen-read.service'

import { BffActivityController } from './controllers/activity.controller'
import { BffActivityService } from './services/activity.service'
import {
    WATCH_DELIVERY_CONSUMER_NAME,
    WatchDeliveryConsumer,
    type WatchDeliveryConsumerShape,
} from './services/watch-delivery.consumer'

import type { AttentionItemRepositoryShape } from '../attention/repositories/attention-item.repository'

/** The registration handle; the provider exists to run at boot, not to be injected. */
const watchDeliveryConsumerRegistration = Symbol(
    'bff/WatchDeliveryConsumerRegistration'
)

/**
 * Activity and watches at the edge, plus watch delivery (D05).
 *
 * ── WHY THE COLLABORATORS ARE DECLARED AGAIN HERE ───────────────────────────
 * The InboxModule precedent: `AttentionItemRepository` and the notification
 * control repository are stateless Effect services, redeclared here so this
 * module is assemblable on its own and imports no sibling module's consumer
 * registration a second time. The control repository is built exactly as
 * `NotificationsModule` builds it (database in the constructor).
 *
 * ── WHY REGISTRATION IS A PROVIDER ──────────────────────────────────────────
 * Same reason as the inbox consumer: Nest builds providers at bootstrap, the
 * only point early enough that no `project.activity.recorded` envelope is
 * missed. The factory binds the two repositories and the database into
 * `handle`, so the consumer yields the same instances the screens use.
 */
export class BffActivityModule extends createModuleContext(
    {
        imports: [EventsModule],
        controllers: [BffActivityController],
        providers: [
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: AttentionItemRepository,
                useClass: AttentionItemRepository.live,
            },
            {
                provide: NotificationControlRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationControlRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: WatchDeliveryConsumer,
                useClass: WatchDeliveryConsumer.live,
            },
            {
                provide: watchDeliveryConsumerRegistration,
                useFactory: (
                    consumer: WatchDeliveryConsumerShape,
                    repository: AttentionItemRepositoryShape,
                    control: NotificationControlRepositoryShape,
                    consumers: EventConsumerRegistryShape,
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => {
                    Effect.runSync(
                        consumers.register({
                            name: WATCH_DELIVERY_CONSUMER_NAME,
                            handle: (event) =>
                                consumer
                                    .handle(event)
                                    .pipe(
                                        Effect.provideService(
                                            AttentionItemRepository,
                                            repository
                                        ),
                                        Effect.provideService(
                                            NotificationControlRepository,
                                            control
                                        ),
                                        Effect.provideService(
                                            DatabasePort,
                                            database
                                        )
                                    ),
                        })
                    )
                    return { name: WATCH_DELIVERY_CONSUMER_NAME }
                },
                inject: [
                    WatchDeliveryConsumer,
                    AttentionItemRepository,
                    NotificationControlRepository,
                    EventConsumerRegistry,
                    DatabasePort,
                ],
            },
            { provide: BffActivityService, useClass: BffActivityService.live },
        ],
        exports: [BffActivityService, WatchDeliveryConsumer],
    },
    DatabasePort
) {}
