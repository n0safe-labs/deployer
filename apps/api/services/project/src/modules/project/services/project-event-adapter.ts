import { type Context, Effect, Stream } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import type { CoreEventSyncServiceShape } from '@deployer/shared/core/modules/events/services/core-event-sync.service'

import {
    streamProjectEvents,
    toStreamQueryInput,
    type SequencedProjectEvent,
} from './project-stream'

export const PROJECT_EVENT_REGISTRATION = Symbol('project:event-registration')

/** What the project stream needs when the bus subscribes: the app-wide context holds it. */
type ProjectStreamRequirement = Effect.Services<
    ReturnType<typeof streamProjectEvents>
>

/**
 * Publishes the project namespace on the core event bus.
 *
 * The bus speaks `Stream`s, so the adapter is a Stream: `Stream.unwrap` runs the domain
 * stream per subscription, and the module's provider registers it once at boot.
 *
 * ── WHY THE APP CONTEXT ─────────────────────────────────────────────────────
 * A namespace adapter is subscribed by whoever asks, in whatever context that is; the
 * project query needs `CoreEventSync`, the event service, the store and the database. The
 * app-wide context is the one that holds them (`host.context()`, the same source the old
 * `host.run` used), so the stream is provided with it instead of narrowing the bus's
 * subscription to this service's internals. A replay-read failure has no channel in the
 * adapter contract, so it dies on the subscriber's fiber — visible, not silently dropped.
 */
export function registerProjectEventAdapter(
    coreEventSync: CoreEventSyncServiceShape,
    host: Pick<EffectHostShape, 'context'>
): true {
    coreEventSync.registerNamespaceAdapter(
        'project',
        ({ definition, replay, replayLimit }) =>
            Stream.unwrap(
                Effect.flatMap(
                    Effect.promise(() => host.context()),
                    (appContext) => {
                        // The app-wide context is the one that holds these services; the
                        // stream declares what it needs, so the provision is checked here.
                        const context =
                            appContext as Context.Context<ProjectStreamRequirement>
                        return Effect.gen(function* () {
                            const events = yield* streamProjectEvents(
                                toStreamQueryInput(
                                    definition,
                                    replay,
                                    replayLimit
                                )
                            )
                            return events.pipe(Stream.provideContext(context))
                        }).pipe(Effect.provideContext(context))
                    }
                )
            ).pipe(Stream.orDie, Stream.map(toAdapterEvent))
    )
    return true
}

function toAdapterEvent(event: SequencedProjectEvent) {
    return {
        eventName: event.type,
        payload: event,
        replayed: event.replayed,
        emittedAt: event.emittedAt,
    }
}
