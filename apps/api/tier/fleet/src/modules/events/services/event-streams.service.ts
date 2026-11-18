import { Context, Effect } from 'effect'

import type { CoreEventStreamListInput } from '@deployer/fleet-contracts'
import {
    CoreEventSyncService,
    type CoreEventSyncServiceShape,
} from '@deployer/shared/core/modules/events/services/core-event-sync.service'

export type EventStreamsShape = {
    /** The stream registry, filtered/sorted/paged by the contract's list config. */
    readonly list: (
        input: CoreEventStreamListInput | undefined
    ) => ReturnType<CoreEventSyncServiceShape['listStreams']>
    readonly findById: (
        id: string
    ) => ReturnType<CoreEventSyncServiceShape['getStreamById']>
    /**
     * The live (pooled) or replayed stream of a definition.
     *
     * The subscription is owned by the returned stream: when the subscriber cancels, the pool
     * observes one fewer listener and closes the producer once nobody is left.
     */
    readonly stream: (input: {
        readonly id: string
        readonly replay: boolean
        readonly replayLimit?: number
    }) => Effect.Effect<
        ReturnType<CoreEventSyncServiceShape['streamSync']>,
        never,
        CoreEventSyncService
    >
}

/**
 * The core event streams, read from the registry the shared events module owns.
 *
 * No stream is invented here: `listStreams`/`getStreamById` read the stored definitions, and
 * `stream` asks the namespace adapter registered for the definition's namespace for its events.
 */
export class EventStreams extends Context.Service<
    EventStreams,
    EventStreamsShape
>()('fleet/EventStreams') {
    static readonly live = class EventStreamsImpl implements EventStreamsShape {
        /** The registry is a constructor collaborator: its operations need no Effect context. */
        constructor(private readonly sync: CoreEventSyncServiceShape) {}

        list(
            input: CoreEventStreamListInput | undefined
        ): ReturnType<EventStreamsShape['list']> {
            return this.sync.listStreams(input)
        }

        findById(id: string): ReturnType<EventStreamsShape['findById']> {
            return this.sync.getStreamById(id)
        }

        stream(input: {
            readonly id: string
            readonly replay: boolean
            readonly replayLimit?: number
        }): ReturnType<EventStreamsShape['stream']> {
            return Effect.succeed(this.sync.streamSync(input))
        }
    }
}
