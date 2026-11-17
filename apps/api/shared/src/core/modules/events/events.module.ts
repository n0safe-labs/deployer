import { Effect } from 'effect'

import { AppLifecycle, type AppLifecycleShape } from '@n0safe-labs/lifecycle'

import { EventLogUnavailable, type EventLogStoreShape } from '@deployer/events'
import {
    createGlobalModule,
    EffectHost,
    effectHostProvider,
    serviceLifecycle,
    ServiceLifecycleRunner,
    type EffectHostShape,
} from '@deployer/nest-effect'

import { DatabaseModule } from '../database/database.module'
import { DatabasePort } from '../database/storage'

import { BaseEventService, CoreEventStreamPoolService } from './base/index'
import { EventConsumerRegistry } from './consumers/event-consumer-registry'
import { LocalEventOutboxDispatcherService } from './outbox/local-event-outbox-dispatcher.service'
import {
    LocalEventOutboxRepository,
    type LocalEventOutboxRepositoryShape,
} from './outbox/local-event-outbox.repository'
import {
    CoreEventLogRepository,
    type CoreEventLogRepositoryShape,
} from './repositories/core-event-log.repository'
import { CoreEventStreamRepository } from './repositories/core-event-stream.repository'
import { CoreEventSyncService } from './services/core-event-sync.service'

import type { CoreEventStreamPoolServiceShape } from './base/index'
import type { CoreEventStreamRepositoryShape } from './repositories/core-event-stream.repository'
import type { Context } from 'effect'

/** The log repository as the journal's Effect store: a failure becomes an `EventLogUnavailable` carrying the original error. */
const asEventLogStore = (
    repository: CoreEventLogRepositoryShape
): EventLogStoreShape => {
    const unavailable = (failure: {
        readonly message: string
        readonly cause?: unknown
    }) =>
        new EventLogUnavailable({
            reason: failure.message,
            cause: failure.cause ?? failure,
        })
    return {
        insertMany: (logs) =>
            Effect.mapError(repository.insertMany([...logs]), unavailable),
        findRecentByEventKey: (query) =>
            Effect.mapError(
                repository.findRecentByEventKey(query),
                unavailable
            ),
        findRecentByEventName: (query) =>
            Effect.mapError(
                repository.findRecentByEventName(query),
                unavailable
            ),
    }
}

/**
 * Global Events Module
 *
 * This module provides the base event infrastructure.
 * Feature-specific event services should be registered in their respective modules.
 */
export const EventsModule = createGlobalModule({
    imports: [DatabaseModule],
    providers: [
        effectHostProvider(),
        {
            provide: CoreEventLogRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new CoreEventLogRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: CoreEventStreamRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new CoreEventStreamRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: LocalEventOutboxRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new LocalEventOutboxRepository.live(database),
            inject: [DatabasePort],
        },
        {
            provide: CoreEventStreamPoolService,
            useClass: CoreEventStreamPoolService.live,
        },
        {
            provide: CoreEventSyncService,
            useFactory: (
                repository: CoreEventStreamRepositoryShape,
                streamPool: CoreEventStreamPoolServiceShape
            ) => new CoreEventSyncService.live(repository, streamPool),
            inject: [CoreEventStreamRepository, CoreEventStreamPoolService],
        },
        {
            provide: EventConsumerRegistry,
            useFactory: () => {
                const registry = new EventConsumerRegistry.live()
                // One built-in consumer so the dispatcher is never a no-op publisher: every dispatched event is logged.
                // Applications add their own named consumers with `registry.register(...)`.
                Effect.runSync(
                    registry.register({
                        name: 'event.log',
                        handle: (event) =>
                            Effect.logDebug(
                                `event ${event.eventType} (${event.eventId}) for ${event.aggregateType}/${event.aggregateId}`
                            ),
                    })
                )
                return registry
            },
        },
        {
            provide: LocalEventOutboxDispatcherService,
            useFactory: (
                outbox: LocalEventOutboxRepositoryShape,
                lifecycle: AppLifecycleShape,
                consumers: EventConsumerRegistry['Service']
            ) =>
                new LocalEventOutboxDispatcherService.live(
                    outbox,
                    lifecycle,
                    undefined,
                    consumers
                ),
            inject: [
                LocalEventOutboxRepository,
                AppLifecycle,
                EventConsumerRegistry,
            ],
        },
        serviceLifecycle(LocalEventOutboxDispatcherService),
        {
            // Binds every event service to the log repository (was the module class's own constructor) — a provider is built at
            // bootstrap, the same point in boot — and stops them all at shutdown.
            provide: Symbol.for('shared/EventServicesLifecycle'),
            useFactory: (
                repository: CoreEventLogRepositoryShape,
                host: EffectHostShape
            ) => {
                BaseEventService.configureEventLogStore(
                    asEventLogStore(repository)
                )
                return new ServiceLifecycleRunner(
                    'EventServices',
                    {
                        onModuleDestroy: () =>
                            Effect.sync(() => {
                                BaseEventService.disposeAll()
                            }),
                    },
                    host
                )
            },
            inject: [CoreEventLogRepository, EffectHost],
        },
    ],
    exports: [
        CoreEventLogRepository,
        CoreEventStreamRepository,
        LocalEventOutboxRepository,
        CoreEventStreamPoolService,
        CoreEventSyncService,
        LocalEventOutboxDispatcherService,
        EventConsumerRegistry,
    ],
})
