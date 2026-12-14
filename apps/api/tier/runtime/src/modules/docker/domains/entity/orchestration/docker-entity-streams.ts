import { Effect, Option, Stream } from 'effect'

import type {
    DockerEntityStreamChunk,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'
import type { DockerError } from '@deployer/docker'
import type { EffectHostShape } from '@deployer/nest-effect'
import type { DockerEntityStreamInput } from '@deployer/runtime-contracts/modules/docker/entity/shared'
import type { CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

import { DockerEntityDomainService } from './docker-entity-domain.service'
import { entityDebug } from './docker-entity-orchestrator.service'
import {
    coerceStreamChunk,
    type EntityChunkLog,
} from './entity-chunks/entity-chunks'
import {
    buildStreamFilter,
    eventMatchesFilter,
    poolKeyFor,
    type EntityFilterInput,
} from './entity-stream-rules/entity-stream-rules'

import type { DockerEntityCacheService } from './docker-entity-cache/docker-entity-cache.service'
import type { DockerRuntimeEventsStreamShape } from '../../../common/events/docker-runtime-events-stream/docker-runtime-events-stream.service'

/** The entity event stream a handler returns. */
export type DockerEntityStreamsShape = {
    readonly streamEntities: (
        input: DockerEntityStreamInput
    ) => Stream.Stream<DockerEntityStreamChunk, DockerError>
}

/** What the stream needs at construction; every field is a plain Nest provider except the host. */
export type DockerEntityStreamsDeps = {
    readonly host: EffectHostShape
    readonly events: Pick<DockerRuntimeEventsStreamShape, 'observeEvents'>
    readonly pool: CoreEventStreamPoolServiceShape
    readonly cache: DockerEntityCacheService
    readonly log: EntityChunkLog
}

const ENTITY_SOURCES = new Set<string>([
    'container',
    'image',
    'network',
    'volume',
])

/**
 * The event boundary of `docker.entity`: subscriptions are pooled per (kinds, actions)
 * tuple, each docker event invalidates the list cache, and enrichment runs the domain's
 * `enrichEvent`.
 */
export function entityStreamsOver({
    host,
    events,
    pool,
    cache,
    log,
}: DockerEntityStreamsDeps): DockerEntityStreamsShape {
    const createEntityStream = (
        filter: ReturnType<typeof buildStreamFilter>
    ): Stream.Stream<DockerEntityStreamChunk, DockerError> =>
        // The domain needs its own ports, which the app context holds — the stream is
        // built against it once, so every enrichment finds them (same reason the inspect
        // orchestrator goes through the host).
        events.observeEvents().pipe(
            Stream.tap((event: DockerRuntimeEvent) =>
                Effect.sync(() => {
                    // Invalidate the per-kind list cache on any docker event for that
                    // kind. The TTL is 2s, so this is a defensive optimization on top of
                    // the natural decay — but it matters when the same page holds a
                    // long-lived subscription and the list query fires at high frequency.
                    if (ENTITY_SOURCES.has(event.source)) {
                        cache.invalidate(
                            event.source as Parameters<
                                DockerEntityCacheService['invalidate']
                            >[0]
                        )
                    }
                })
            ),
            Stream.filter((event: DockerRuntimeEvent) =>
                eventMatchesFilter(event, filter)
            ),
            Stream.flatMap((event: DockerRuntimeEvent) =>
                Effect.flatMap(
                    Effect.promise(() => host.context()),
                    (context) =>
                        Effect.gen(function* () {
                            const domain = yield* DockerEntityDomainService
                            return yield* domain.enrichEvent(event)
                        }).pipe(Effect.provide(context))
                ).pipe(
                    // A failed enrichment drops THAT event rather than ending the stream:
                    // the next docker event is still worth showing.
                    Effect.tapError((error) =>
                        Effect.sync(() => {
                            log.debug('enrichEvent', {
                                phase: 'enrich_failed',
                                message:
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                            })
                        })
                    ),
                    Effect.option,
                    // `flatMap` over an Effect would give an Effect; `Stream.unwrap` is
                    // what turns "an effect that produces a stream" into the stream, and
                    // `Option` -> Stream is `match` because Effect 4 has no `fromOption`.
                    Effect.map((option) =>
                        Option.match(option, {
                            onNone: () => Stream.empty,
                            onSome: (chunk) =>
                                chunk === null
                                    ? Stream.empty
                                    : Stream.make(chunk),
                        })
                    ),
                    Stream.unwrap
                )
            )
        )

    return {
        streamEntities: (input) => {
            entityDebug('streamEntities', {
                kinds: input.kinds,
                actions: input.actions,
            })
            const filterInput: EntityFilterInput = {
                kinds: input.kinds,
                actions: input.actions,
            }
            return pool
                .observePooledStream<
                    DockerEntityStreamChunk,
                    DockerError,
                    never
                >(
                    poolKeyFor(filterInput),
                    () => createEntityStream(buildStreamFilter(filterInput)),
                    { bufferSize: 1 }
                )
                .pipe(
                    // ORPC validates output only on a synchronous return, not on each
                    // emission, so the producer coerces every chunk itself and drops the
                    // ones the contract rejects.
                    Stream.map((chunk) => coerceStreamChunk(chunk, log)),
                    Stream.filter(
                        (chunk): chunk is DockerEntityStreamChunk =>
                            chunk !== null
                    )
                )
        },
    }
}
