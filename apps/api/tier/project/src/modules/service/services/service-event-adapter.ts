import { type Context, Effect, Stream } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import type { CoreEventSyncServiceShape } from '@deployer/shared/core/modules/events/services/core-event-sync.service'

import {
    ServiceService,
    type ServiceServiceShape,
} from './service/service.service'

export const SERVICE_EVENT_REGISTRATION = Symbol('service:event-registration')

/** What the service stream needs when the bus subscribes: the app-wide context holds it. */
type ServiceStreamRequirement =
    | Effect.Services<ReturnType<ServiceServiceShape['streamCoreAdapter']>>
    | ServiceService

/**
 * Publishes the service namespace on the core event bus.
 *
 * The bus speaks `Stream`s, so the adapter is a Stream: `Stream.unwrap` runs the domain
 * stream per subscription, and the module's provider registers it once at boot.
 *
 * The bus subscribes in whatever context its asker has, and the service query needs its own
 * services, so the stream is provided with the app-wide context (`host.context()`) — the
 * same source the old `host.run` used. A failure has no channel in the adapter contract, so
 * it dies on the subscriber's fiber rather than disappearing.
 */
export function registerServiceEventAdapter(
    coreEventSync: CoreEventSyncServiceShape,
    host: Pick<EffectHostShape, 'context'>
): true {
    coreEventSync.registerNamespaceAdapter(
        'service',
        ({ definition, replay, replayLimit }) =>
            Stream.unwrap(
                Effect.flatMap(
                    Effect.promise(() => host.context()),
                    (appContext) => {
                        const context =
                            appContext as Context.Context<ServiceStreamRequirement>
                        return Effect.gen(function* () {
                            const services = yield* ServiceService
                            const events = yield* services.streamCoreAdapter(
                                definition,
                                replay,
                                replayLimit
                            )
                            return events.pipe(Stream.provideContext(context))
                        }).pipe(Effect.provideContext(context))
                    }
                )
            ).pipe(Stream.orDie)
    )
    return true
}
