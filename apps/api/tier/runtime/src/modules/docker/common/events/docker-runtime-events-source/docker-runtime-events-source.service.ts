import { Logger } from '@nestjs/common'
import { Duration, Effect, Schedule, Stream } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { type DockerRuntimeEvent } from '@deployer/contracts-entities'
import type { DockerEngineShape, DockerError } from '@deployer/docker'
import type { DockerRuntimeEventsStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/runtime/shared'
import { AbstractDomainEventStreamService } from '@deployer/shared/core/modules/events/base/index'
import { type CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

import { isRuntimeEventFilterNode } from '../../runtime/runtime-event-filter'

import {
    buildGetEventsOptions,
    mapDockerEvent,
    formatError,
    extractFastPathFilters,
    type StreamQuery,
} from '../docker-event-mapping/docker-event-mapping'

/**
 * One second, doubled per attempt, capped at ten: the bound the error retry always had,
 * now shared by the reopen that follows a normal close.
 */
const boundedBackoff = (): Schedule.Schedule<Duration.Duration> =>
    Schedule.exponential(Duration.seconds(1)).pipe(
        Schedule.modifyDelay(({ duration }) =>
            Effect.succeed(Duration.min(duration, Duration.seconds(10)))
        )
    )

export class DockerRuntimeEventsSourceService extends AbstractDomainEventStreamService {
    protected readonly streamDomain = 'docker'
    private readonly logger = new Logger(DockerRuntimeEventsSourceService.name)

    constructor(
        private readonly dockerEngine: DockerEngineShape,
        streamPool: CoreEventStreamPoolServiceShape,
        /** Injected by a spec to keep the reconnect delay short. */
        private readonly reconnectSchedule: Schedule.Schedule<unknown> = boundedBackoff()
    ) {
        super(streamPool)
    }

    /**
     * The engine's events, one live connection per subscriber.
     *
     * ── WHY THIS IS A STREAM AND NOT AN OBSERVABLE ──────────────────────────
     * The body used to `Effect.runFork` a Stream into an RxJS `Observable` purely so
     * `retry(...)` and `share()` could be applied to it — an Effect stream wrapped in a
     * second streaming library to get two operators the first one has natively. Here
     * `retry` is `Stream.retry` with the same exponential ceiling, so the fork, the
     * manual interrupt in the teardown, and the whole RxJS surface go away.
     *
     * ── WHY THIS DOES NOT USE THE SHARED POOL ───────────────────────────────
     * `observeDomainPooledStream` caches the FIRST shared run under the stream key. When
     * that run ends — the daemon closes the events connection, or the last subscriber
     * leaves and `Stream.share` closes its scope — the cached value is terminal: every
     * later subscriber gets an already-finished stream (`emitted: 0`) and the reconnect
     * above never runs for it. A Docker events source therefore owns one connection per
     * subscriber; sharing becomes safe again once the pool can evict and rebuild a
     * finished entry.
     */
    stream(
        query: DockerRuntimeEventsStreamQueryInput
    ): Stream.Stream<DockerRuntimeEvent, DockerError> {
        const rawQuery = isRecord(query) ? query : {}
        const filter = isRuntimeEventFilterNode(rawQuery.filter)
            ? rawQuery.filter
            : undefined
        const fastPath = extractFastPathFilters(filter)

        const streamQuery: StreamQuery = {
            since:
                typeof rawQuery.since === 'string' ? rawQuery.since : undefined,
            until:
                typeof rawQuery.until === 'string' ? rawQuery.until : undefined,
            sources: fastPath.sources,
            actions: fastPath.actions,
        }

        return this.createRetryableStream(streamQuery)
    }

    /**
     * The engine's stream, kept alive across BOTH ways it can end.
     *
     * ── WHY THE DELAY IS A SCHEDULE ─────────────────────────────────────────
     * The RxJS version returned a `timer(delayMs)` per failure, which meant the delay
     * lived in a second scheduler. `Schedule.exponential` owns it here, with an upper
     * bound: an engine that stays down must not push the retry interval past ten seconds,
     * or a recovered engine would sit idle behind a long sleep.
     *
     * ── WHY A NORMAL END IS ALSO A RECONNECT ────────────────────────────────
     * The daemon closes an idle `GET /events` connection cleanly, so the engine stream
     * can finish with a success and no typed failure. That completion used to be
     * terminal: the pool cached the finished stream, every later subscriber got a stream
     * that had already ended (`emitted: 0`), and the SSE endpoint reported an error. A
     * normal end is therefore treated like a disconnect — `Stream.repeat` re-runs the
     * whole stream on the same bounded backoff — while `Stream.retry` keeps handling the
     * typed failures, so the two cases keep their own log lines.
     *
     * ── WHY CANCELLATION STILL WINS ─────────────────────────────────────────
     * `Stream.repeat` runs one scope per iteration and propagates anything that is not a
     * normal completion (`failCause`); the delay is an interruptible `Effect.sleep`. A
     * subscriber that stops pulling tears the scope down, which cancels a pending sleep
     * and the engine connection, and no further iteration is started. `Stream.onEnd`
     * (not `onExit`) is the close log because it runs only when the pull itself reaches a
     * successful end, never when the subscriber walks away mid-stream.
     */
    private createRetryableStream(
        query: StreamQuery
    ): Stream.Stream<DockerRuntimeEvent, DockerError> {
        return this.createDockerEventsStream(query).pipe(
            // The RETRY is what the log line is about, so the tap goes on the failures
            // feeding it rather than on the schedule: `tapError` sees the disconnect and
            // names it, then `retry` re-subscribes on the bounded exponential delay.
            Stream.tapError((error) =>
                Effect.sync(() => {
                    this.logger.warn(
                        `Docker event stream disconnected (${formatError(
                            error
                        )}). Retrying on a bounded backoff.`
                    )
                })
            ),
            Stream.retry(this.reconnectSchedule),
            Stream.onEnd(
                Effect.sync(() => {
                    this.logger.log(
                        'Docker event stream closed normally (the daemon closed the connection). Reopening on a bounded backoff.'
                    )
                })
            ),
            Stream.repeat(this.reconnectSchedule)
        )
    }

    /**
     * The engine's own event stream.
     *
     * A disconnect is reported as a typed failure by the engine stream itself, so there is
     * nothing to convert: the failure reaches `Stream.retry` above, and an interruption of
     * the subscriber releases the engine connection without a teardown callback.
     */
    private createDockerEventsStream(
        query: StreamQuery
    ): Stream.Stream<DockerRuntimeEvent, DockerError> {
        const getEventsOptions = buildGetEventsOptions(query)

        // `Stream.suspend` runs per actual subscription, so the request is logged once
        // per engine connection — not once per subscriber or stream description.
        return Stream.suspend(() => {
            this.logger.log(
                `[docker-runtime-sse] stream request -> since=${query.since ?? ''} until=${query.until ?? ''} sources=${JSON.stringify(query.sources ?? [])} actions=${JSON.stringify(query.actions ?? [])}`
            )
            this.logger.log(
                `[docker-runtime-sse] docker.getEvents options=${JSON.stringify(getEventsOptions)}`
            )

            return this.dockerEngine.events
                .stream(getEventsOptions)
                .pipe(Stream.map(mapDockerEvent))
        })
    }
}
