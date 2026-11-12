import { Cause, Context, Effect, Stream } from 'effect'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import type { DockerError } from '@deployer/docker'
import { AppLogger } from '@n0safe-labs/logger'

import type { DockerRuntimeMeshRelayService } from '../mesh/docker-runtime-mesh-relay.service'

/** The mesh's runtime events as one stream. */
export type DockerRuntimeEventsStreamShape = {
    readonly observeEvents: () => Stream.Stream<DockerRuntimeEvent, DockerError>
}

/**
 * The mesh's runtime events, trace-logged.
 *
 * ── WHY THERE IS NO `ReplaySubject`, NO `Subscription` AND NO LIFECYCLE ─────
 * This held a `ReplaySubject(1)` and a live `Subscription` that only `onModuleInit` /
 * `onModuleDestroy` could start and stop. That is a subscription the service owns for the
 * PROCESS's lifetime, which means it outlives whatever asked for it, and the lifecycle hooks
 * are a second API on the service purely to manage it.
 *
 * `observeEvents()` is a Stream now: it is a description, so building it costs nothing, each
 * subscriber gets its own engine connection and its own trace counter, and the connection is
 * released when that subscriber is interrupted. Nothing to start, nothing to stop, no hooks.
 */
class DockerRuntimeEventsStreamImpl implements DockerRuntimeEventsStreamShape {
    private readonly debugLogger = new AppLogger('api')
        .scope('DockerRuntimeEventsStreamService')
        .createContextFilterLogger({
            defaultClassName: 'DockerRuntimeEventsStreamService',
            filterEnvVar: 'APP_DEBUG_CONTEXT_FILTER',
            channel: 'docker-runtime-events-stream',
        })

    constructor(
        private readonly relay: Pick<
            DockerRuntimeMeshRelayService,
            'observeRuntimeEvents'
        >
    ) {}

    /**
     * ── WHY THE TRACE COUNTER IS INSIDE THE STREAM ─────────────────────────
     * A counter shared by every subscriber would make "every hundredth event" a fact about
     * the process rather than about the stream being read — and it would keep counting
     * while nobody reads. `Stream.unwrap` allocates it per subscription, so each subscriber
     * sees `count == 1` for its first event.
     */
    observeEvents(): Stream.Stream<DockerRuntimeEvent, DockerError> {
        return Stream.unwrap(
            Effect.sync(() => ({ count: 0 })).pipe(
                Effect.map((counter) =>
                    this.relay.observeRuntimeEvents().pipe(
                        Stream.tap((event) => {
                            counter.count += 1
                            if (!shouldTrace(counter.count)) {
                                return Effect.void
                            }
                            return Effect.sync(() => {
                                this.debugLogger.debug('observeEvents', {
                                    phase: 'runtime_event_relayed',
                                    count: counter.count,
                                    source: event.source,
                                    action: event.action,
                                    actorId: event.actorId,
                                    eventId: event.eventId,
                                })
                            })
                        }),
                        // `tapCause` rather than `tapError`: a mesh stream reports a broken
                        // peer by reconnecting, so what can reach here is a defect, and a
                        // cause is what carries it — a typed handler would be dead code.
                        Stream.tapCause((cause) =>
                            Effect.sync(() => {
                                this.debugLogger.debug('observeEvents', {
                                    phase: 'runtime_event_relay_error',
                                    message: Cause.pretty(cause),
                                })
                            })
                        )
                    )
                )
            )
        )
    }
}

/** Trace the first events, then every hundredth. */
const shouldTrace = (count: number): boolean =>
    count <= 20 || count % 100 === 0

/** A `Context.Service`, so a consumer `yield*`s it instead of taking it in a constructor. */
export class DockerRuntimeEventsStreamService extends Context.Service<
    DockerRuntimeEventsStreamService,
    DockerRuntimeEventsStreamShape
>()('runtime/DockerRuntimeEventsStream') {
    static readonly live = DockerRuntimeEventsStreamImpl
}
