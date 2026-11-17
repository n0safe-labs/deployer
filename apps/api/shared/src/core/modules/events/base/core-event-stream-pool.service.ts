import { Context, Effect, Stream } from 'effect'

/**
 * One upstream per key, shared by every subscriber.
 *
 * ── WHY THIS IS A STREAM NOW ────────────────────────────────────────────────
 * The previous implementation hand-rolled reference counting over a `ReplaySubject`: create an entry on
 * the first subscriber, replay `bufferSize` values to late ones, unsubscribe the upstream when the last
 * leaves. `Stream.share` does all of that, and the failure modes the hand-rolled version had fall out of
 * it: the upstream is finalised when its scope closes, a failure interrupts instead of being copied onto
 * a subject already deleted from the map, and there is no window where `subscriberCount` disagrees with
 * the live subscriptions.
 *
 * The map stays because the KEY is the application's: `Stream.share` shares one stream VALUE across its
 * consumers, it does not know that two `streamFactory()` calls with the same key mean one upstream. That
 * is the only thing this service adds.
 */
export type ObservePooledStreamOptions = {
    /** How many values a late subscriber receives. `Stream.share`'s `replay`. */
    bufferSize?: number
    /** Renders a failure for the log. */
    onError?: (error: unknown) => string
}

export type CoreEventStreamPoolServiceShape = {
    /** The shared stream for `streamKey`, built on first use. */
    readonly observePooledStream: <T, E, R>(
        streamKey: string,
        streamFactory: () => Stream.Stream<T, E, R>,
        options?: ObservePooledStreamOptions
    ) => Stream.Stream<T, E, R>
}

const defaultErrorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

export class CoreEventStreamPoolService extends Context.Service<
    CoreEventStreamPoolService,
    CoreEventStreamPoolServiceShape
>()('shared/CoreEventStreamPoolService') {
    static readonly live = class CoreEventStreamPoolServiceImpl implements CoreEventStreamPoolServiceShape {
        /** The shared stream per key: subscribing twice to ONE `Stream` value gives two consumers of one upstream. */
        private readonly pooled = new Map<
            string,
            Stream.Stream<unknown, unknown, unknown>
        >()

        constructor(
            private readonly log: {
                readonly warn: (message: string) => void
            } = {
                warn: (message) => {
                    console.warn(message)
                },
            }
        ) {}

        observePooledStream<T, E, R>(
            streamKey: string,
            streamFactory: () => Stream.Stream<T, E, R>,
            options: ObservePooledStreamOptions = {}
        ): Stream.Stream<T, E, R> {
            const existing = this.pooled.get(streamKey)
            if (existing !== undefined) {
                return existing as Stream.Stream<T, E, R>
            }

            // `Stream.share` returns an EFFECT that yields the shared stream, because the upstream needs a
            // scope to live in. `Stream.unwrap` supplies that scope per consumer run, which is what makes
            // the upstream start on the first subscriber and stop when the last one leaves.
            const shared = Stream.unwrap(
                Stream.share(
                    streamFactory().pipe(
                        Stream.tapError((error) =>
                            Effect.sync(() => {
                                const message = options.onError
                                    ? options.onError(error)
                                    : defaultErrorMessage(error)
                                this.log.warn(
                                    `Pooled stream '${streamKey}' failed: ${message}`
                                )
                            })
                        )
                    ),
                    {
                        // What a late subscriber receives; `bufferSize` was the old name for it.
                        replay: Math.max(1, options.bufferSize ?? 1),
                        // Unbounded: a slow consumer must not make the pool drop events it has to replay.
                        capacity: Number.MAX_SAFE_INTEGER,
                    }
                )
            ) as Stream.Stream<unknown, unknown, unknown>

            this.pooled.set(streamKey, shared)
            return shared as Stream.Stream<T, E, R>
        }
    }
}
