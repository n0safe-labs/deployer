import { Logger } from '@nestjs/common'
import { Duration, Effect, Schedule, Stream } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { type DockerRuntimeEvent } from '@deployer/contracts-entities'
import type { DockerEngineShape, DockerError } from '@deployer/docker'
import type { DockerRuntimeEventsStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/runtime/shared'
import { AbstractDomainEventStreamService } from '@deployer/shared/core/modules/events/base/index'
import { type CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

import { isRuntimeEventFilterNode } from '../runtime/runtime-event-filter'

import {
    buildGetEventsOptions,
    buildStreamPoolKey,
    mapDockerEvent,
    formatError,
    extractFastPathFilters,
    type StreamQuery,
} from './docker-event-mapping'

export class DockerRuntimeEventsSourceService extends AbstractDomainEventStreamService {
    protected readonly streamDomain = 'docker'
    private readonly logger = new Logger(DockerRuntimeEventsSourceService.name)

    constructor(
        private readonly dockerEngine: DockerEngineShape,
        streamPool: CoreEventStreamPoolServiceShape
    ) {
        super(streamPool)
    }

    /**
     * The engine's events, with a per-reader retry and sharing over the pool.
     *
     * ── WHY THIS IS A STREAM AND NOT AN OBSERVABLE ──────────────────────────
     * The body used to `Effect.runFork` a Stream into an RxJS `Observable` purely so
     * `retry(...)` and `share()` could be applied to it — an Effect stream wrapped in a
     * second streaming library to get two operators the first one has natively. Here
     * `retry` is `Stream.retry` with the same exponential ceiling, and sharing is what the
     * POOL already does (`observeDomainPooledStream`), so the fork, the manual interrupt
     * in the teardown, and the whole RxJS surface go away.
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

        this.logger.log(
            `[docker-runtime-sse] stream request -> since=${streamQuery.since ?? ''} until=${streamQuery.until ?? ''} sources=${JSON.stringify(streamQuery.sources ?? [])} actions=${JSON.stringify(streamQuery.actions ?? [])}`
        )

        return this.observeDomainPooledStream(
            buildStreamPoolKey(streamQuery),
            () => this.createRetryableStream(streamQuery)
        )
    }

    /**
     * The engine's stream, retried on a disconnect.
     *
     * ── WHY THE DELAY IS A SCHEDULE ─────────────────────────────────────────
     * The RxJS version returned a `timer(delayMs)` per failure, which meant the delay
     * lived in a second scheduler. `Schedule.exponential` owns it here, with an upper
     * bound: an engine that stays down must not push the retry interval past ten seconds,
     * or a recovered engine would sit idle behind a long sleep.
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
            Stream.retry(
                Schedule.exponential(Duration.seconds(1)).pipe(
                    Schedule.modifyDelay(({ duration }) =>
                        Effect.succeed(
                            Duration.min(duration, Duration.seconds(10))
                        )
                    )
                )
            )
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

        this.logger.log(
            `[docker-runtime-sse] docker.getEvents options=${JSON.stringify(getEventsOptions)}`
        )

        return this.dockerEngine.events
            .stream(getEventsOptions)
            .pipe(Stream.map(mapDockerEvent))
    }
}
