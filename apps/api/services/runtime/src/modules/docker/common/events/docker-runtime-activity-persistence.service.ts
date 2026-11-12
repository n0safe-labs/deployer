import { Cause, Context, Effect, Stream } from 'effect'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import { AppLogger } from '@n0safe-labs/logger'
import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerRuntimeActivities } from '../../repositories/runtime/docker-runtime-activities'

/**
 * What one write needs: the repository AND the services its own operations read.
 *
 * ── WHY BOTH ────────────────────────────────────────────────────────────────
 * `yield* DockerRuntimeActivities` needs the repository in the context; the repository's
 * `persist` then needs the database. Declaring only the repository's own requirements
 * leaves THE TAG itself unprovided, so the program compiles and then dies at the first
 * event with "Service not found".
 */
type ActivityRequirements =
    | DockerRuntimeActivities
    | DockerRuntimeActivitiesRequirements

import type { DockerRuntimeActivitiesRequirements } from '../../repositories/runtime/docker-runtime-activities'
import type { DockerRuntimeEventsStreamShape } from './docker-runtime-events-stream.service'

/**
 * Persists every runtime event while it is started.
 *
 * ── WHY `onModuleInit` DECLARES ITS REQUIREMENTS ────────────────────────────
 * The writer needs the activity repository, which lives in the app's Effect
 * context. Naming it in the shape is what makes `host.fork` receive a program whose
 * environment is honest — and `fork` runs it on the app runtime, which provides exactly
 * this. Hiding it behind a cast would make the service compile while failing at the first
 * event.
 */
export type DockerRuntimeActivityPersistenceShape = {
    readonly onModuleInit: () => Effect.Effect<
        void,
        never,
        ActivityRequirements
    >
    readonly onModuleDestroy: () => Effect.Effect<void>
}

/**
 * Writes every runtime event to the activity table for as long as the service runs.
 *
 * ── WHY THERE IS NO RxJS AND NO `concatMap` ─────────────────────────────────
 * The events source is a Stream, so the whole body is `Stream.runForEach` and the
 * lifecycle holds ONE interrupt function instead of an RxJS `Subscription`.
 *
 * ── WHY `runForEach` KEEPS THE SEQUENTIALITY THE OLD CODE NEEDED ─────────────
 * `concatMap` existed to prevent pool exhaustion: a burst of events fired concurrent
 * inserts and timed out the 20-connection pool. `runForEach` runs its effect once per
 * element, in order, awaiting each — the same guarantee, and it is the default rather than
 * an operator someone has to remember to keep.
 */
class DockerRuntimeActivityPersistenceImpl implements DockerRuntimeActivityPersistenceShape {
    private readonly debugLogger = new AppLogger('api')
        .scope('DockerRuntimeActivityPersistenceService')
        .createContextFilterLogger({
            defaultClassName: 'DockerRuntimeActivityPersistenceService',
            filterEnvVar: 'APP_DEBUG_CONTEXT_FILTER',
            channel: 'docker-runtime-activity-persistence',
        })

    /**
     * Held across the two lifecycle calls: `onModuleDestroy` calls it, which is what stops
     * the stream and closes the engine connection it held.
     */
    private stop: (() => Promise<void>) | null = null

    constructor(
        private readonly events: Pick<
            DockerRuntimeEventsStreamShape,
            'observeEvents'
        >,
        // The FULL host, not a `Pick<'fork'>`: narrowing a generic method through `Pick`
        // instantiates it at its constraints, which pins `R` to `never` and rejects a
        // program that needs a service.
        private readonly host: EffectHostShape
    ) {}

    onModuleInit(): Effect.Effect<
        void,
        never,
        ActivityRequirements
    > {
        return Effect.sync(() => {
            if (this.stop !== null) return
            // `EffectHost.fork` is the capability for exactly this: a long-lived program that
            // needs the app's services, with the fiber owned by the host so the shutdown is
            // one call rather than a fiber this service has to keep.
            this.stop = this.host.fork(
                'docker-runtime-activity-persistence',
                this.events.observeEvents().pipe(
                    Stream.runForEach((event) => this.persist(event)),
                    // The stream's failure is typed away by `persist`, so what is left can
                    // only be a defect. `catchCause` observes it without pretending it was
                    // recoverable — swallowing it here would hide why the loop stopped.
                    Effect.catchCause((cause) =>
                        Effect.sync(() => {
                            this.debugLogger.debug(
                                'runtime_event_stream_failed',
                                { message: Cause.pretty(cause) }
                            )
                        })
                    )
                )
            )
        })
    }

    onModuleDestroy(): Effect.Effect<void> {
        return Effect.promise(async () => {
            const running = this.stop
            this.stop = null
            await running?.()
        })
    }

    /**
     * One event, written.
     *
     * A failed insert must not end the persistence loop: the next event is still worth
     * writing, and the failure is recorded WITH the event that caused it.
     */
    private persist(
        event: DockerRuntimeEvent
    ): Effect.Effect<void, never, ActivityRequirements> {
        return Effect.gen(function* () {
            const activities = yield* DockerRuntimeActivities
            yield* activities.persist(event)
        }).pipe(
            Effect.catch((error) =>
                Effect.sync(() => {
                    this.debugLogger.debug('persist_runtime_activity_failed', {
                        message:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        source: event.source,
                        action: event.action,
                        eventId: event.eventId,
                    })
                })
            )
        )
    }
}

/** A `Context.Service`, so a consumer `yield*`s it instead of taking it in a constructor. */
export class DockerRuntimeActivityPersistenceService extends Context.Service<
    DockerRuntimeActivityPersistenceService,
    DockerRuntimeActivityPersistenceShape
>()('runtime/DockerRuntimeActivityPersistence') {
    static readonly live = DockerRuntimeActivityPersistenceImpl
}
