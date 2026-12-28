import { Effect } from 'effect'

import { AppLifecycle, type AppLifecycleShape } from '@n0safe-labs/lifecycle'

import { resolveNodeId } from '@deployer/env'
import { EventLogUnavailable, type EventLogStoreShape } from '@deployer/events'
import {
    createGlobalModule,
    EffectHost,
    effectHostProvider,
    serviceLifecycle,
    ServiceLifecycleRunner,
    type EffectHostShape,
} from '@deployer/nest-effect'

import { GLOBAL_DATABASE_POOL } from '../database/database-connection'
import { DatabaseModule } from '../database/database.module'
import { BackgroundDatabasePort } from '../database/storage'
import {
    PlatformControlStore,
    type PlatformControlStoreShape,
} from '../platform-control/platform-control.store'

import { BaseEventService, CoreEventStreamPoolService } from './base/index'
import { OutboxEventBridge } from './bus/outbox-event-bridge.service'
import { PostgresEventBus } from './bus/postgres-event-bus.service'
import { EventConsumerCursorRepository } from './consumers/event-consumer-cursor.repository'
import { EventConsumerRegistry } from './consumers/event-consumer-registry'
import { OutboxConsumerCatchUp } from './consumers/outbox-consumer-catch-up.service'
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
import type { PostgresEventBusShape } from './bus/postgres-event-bus.service'
import type { EventConsumerCursorRepositoryShape } from './consumers/event-consumer-cursor.repository'
import type { EventConsumerRegistryShape } from './consumers/event-consumer-registry'
import type { OutboxConsumerCatchUpShape } from './consumers/outbox-consumer-catch-up.service'
import type { CoreEventStreamRepositoryShape } from './repositories/core-event-stream.repository'
import type { Context } from 'effect'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

/** The log repository as the journal's Effect store: a failure becomes an `EventLogUnavailable` carrying the original error. */
const asEventLogStore = (
    repository: CoreEventLogRepositoryShape,
    platform: PlatformControlStoreShape
): EventLogStoreShape => {
    const unavailable = (failure: {
        readonly message: string
        readonly cause?: unknown
    }) =>
        new EventLogUnavailable({
            reason: failure.message,
            cause: failure.cause ?? failure,
        })
    const withPlatform = <A, E>(
        effect: Effect.Effect<A, E, PlatformControlStore>
    ): Effect.Effect<A, E> =>
        effect.pipe(Effect.provideService(PlatformControlStore, platform))
    return {
        insertMany: (logs) =>
            withPlatform(
                Effect.mapError(repository.insertMany([...logs]), unavailable)
            ),
        findRecentByEventKey: (query) =>
            withPlatform(
                Effect.mapError(
                    repository.findRecentByEventKey(query),
                    unavailable
                )
            ),
        findRecentByEventName: (query) =>
            withPlatform(
                Effect.mapError(
                    repository.findRecentByEventName(query),
                    unavailable
                )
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
            useClass: CoreEventLogRepository.live,
        },
        {
            provide: CoreEventStreamRepository,
            useClass: CoreEventStreamRepository.live,
        },
        {
            // The outbox is a poller: it reads and reschedules rows on its own
            // cadence, so it uses the small background pool. `DatabasePort`
            // would put a retry backlog in front of user traffic.
            provide: LocalEventOutboxRepository,
            useFactory: (
                database: Context.Service.Shape<typeof BackgroundDatabasePort>
            ) => new LocalEventOutboxRepository.live(database),
            inject: [BackgroundDatabasePort],
        },
        {
            // Same pool as the outbox it reads and the dispatcher that calls it: consumer
            // catch-up is background work, never a request path.
            provide: EventConsumerCursorRepository,
            useFactory: (
                database: Context.Service.Shape<typeof BackgroundDatabasePort>
            ) => new EventConsumerCursorRepository.live(database),
            inject: [BackgroundDatabasePort],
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
            provide: PostgresEventBus,
            useFactory: (
                client: PgClientShape,
                outbox: LocalEventOutboxRepositoryShape
            ) => new PostgresEventBus.live(client, resolveNodeId(), outbox),
            inject: [GLOBAL_DATABASE_POOL, LocalEventOutboxRepository],
        },
        {
            provide: OutboxEventBridge,
            useFactory: (
                bus: PostgresEventBusShape,
                consumers: EventConsumerRegistryShape
            ) => new OutboxEventBridge.live(bus, consumers),
            inject: [PostgresEventBus, EventConsumerRegistry],
        },
        serviceLifecycle(OutboxEventBridge),
        {
            // No `serviceLifecycle` and no `run`: it is a method the dispatcher calls at the end of
            // its existing tick, so the platform keeps ONE outbox timer (`OBS-002`).
            provide: OutboxConsumerCatchUp,
            useFactory: (
                consumers: EventConsumerRegistryShape,
                outbox: LocalEventOutboxRepositoryShape,
                cursors: EventConsumerCursorRepositoryShape
            ) => new OutboxConsumerCatchUp.live(consumers, outbox, cursors),
            inject: [
                EventConsumerRegistry,
                LocalEventOutboxRepository,
                EventConsumerCursorRepository,
            ],
        },
        {
            provide: LocalEventOutboxDispatcherService,
            useFactory: (
                outbox: LocalEventOutboxRepositoryShape,
                lifecycle: AppLifecycleShape,
                consumers: EventConsumerRegistry['Service'],
                bus: PostgresEventBusShape,
                catchUp: OutboxConsumerCatchUpShape
            ) =>
                new LocalEventOutboxDispatcherService.live(
                    outbox,
                    lifecycle,
                    undefined,
                    consumers,
                    bus,
                    catchUp
                ),
            inject: [
                LocalEventOutboxRepository,
                AppLifecycle,
                EventConsumerRegistry,
                PostgresEventBus,
                OutboxConsumerCatchUp,
            ],
        },
        serviceLifecycle(LocalEventOutboxDispatcherService),
        {
            // Binds every event service to the log repository (was the module class's own constructor) — a provider is built at
            // bootstrap, the same point in boot — and stops them all at shutdown.
            provide: Symbol.for('shared/EventServicesLifecycle'),
            useFactory: (
                repository: CoreEventLogRepositoryShape,
                host: EffectHostShape,
                platform: PlatformControlStoreShape
            ) => {
                BaseEventService.configureEventLogStore(
                    asEventLogStore(repository, platform)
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
            inject: [CoreEventLogRepository, EffectHost, PlatformControlStore],
        },
    ],
    exports: [
        CoreEventLogRepository,
        CoreEventStreamRepository,
        LocalEventOutboxRepository,
        EventConsumerCursorRepository,
        OutboxConsumerCatchUp,
        CoreEventStreamPoolService,
        CoreEventSyncService,
        LocalEventOutboxDispatcherService,
        EventConsumerRegistry,
        PostgresEventBus,
    ],
})
