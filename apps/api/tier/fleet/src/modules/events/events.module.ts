import { createModuleContext } from '@deployer/nest-effect'
import {
    CoreEventSyncService,
    type CoreEventSyncServiceShape,
} from '@deployer/shared/core/modules/events/services/core-event-sync.service'
import { EventsModule as CoreEventsModule } from '@deployer/shared/core/modules/events/events.module'

import { EventsController } from './events.controller'
import { EventStreams } from './services/event-streams.service'

/**
 * The `events` namespace: the stored stream definitions and the subscription to one of them.
 *
 * `CoreEventsModule` owns the registry (and the adapters that fill it); this module only binds
 * the three procedures to it.
 */
export class EventsModule extends createModuleContext(
    {
        imports: [CoreEventsModule],
        controllers: [EventsController],
        providers: [
            {
                provide: EventStreams,
                useFactory: (sync: CoreEventSyncServiceShape) =>
                    new EventStreams.live(sync),
                inject: [CoreEventSyncService],
            },
        ],
        exports: [EventStreams],
    },
    EventStreams
) {}
