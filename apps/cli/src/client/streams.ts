import { Effect } from 'effect'

import { CliError } from '../runtime/output-errors/errors'

/**
 * What a contract procedure with an `observable()` / event-iterator output
 * returns. The BFF contract is observable-first, so the declared type is an
 * RxJS Observable; the OpenAPI link may hand back an AsyncIterable instead.
 * Both are consumed by the same helper rather than pinning the CLI to one
 * transport detail.
 */
export type ObservableLike<T> = {
    readonly subscribe: (observer: {
        readonly next: (value: T) => void
        readonly error: (error: unknown) => void
        readonly complete: () => void
    }) => { readonly unsubscribe: () => void }
}

export type StreamSource<T> = AsyncIterable<T> | ObservableLike<T>

type IteratorResultLike<T> = {
    readonly done?: boolean
    readonly value?: T
}

export function isAsyncIterable<T>(
    source: StreamSource<T>
): source is AsyncIterable<T> {
    return (
        typeof (source as AsyncIterable<T>)[Symbol.asyncIterator] === 'function'
    )
}

/**
 * Normalise an RxJS Observable to an AsyncIterable. The contract helper also
 * marks the output as observable, so a link without the observable plugin
 * yields the event iterator directly; that path is `isAsyncIterable`.
 */
function observableToAsyncIterable<T>(
    source: ObservableLike<T>
): AsyncIterable<T> {
    return {
        [Symbol.asyncIterator](): AsyncIterator<T> {
            const queue: T[] = []
            let completed = false
            let failure: { readonly error: unknown } | null = null
            let wake: (() => void) | null = null
            let subscription: { readonly unsubscribe: () => void } | null = null

            const notify = (): void => {
                if (wake !== null) {
                    const resume = wake
                    wake = null
                    resume()
                }
            }

            const start = (): void => {
                if (subscription !== null) return
                subscription = source.subscribe({
                    next: (value: T) => {
                        queue.push(value)
                        notify()
                    },
                    error: (error: unknown) => {
                        failure = { error }
                        notify()
                    },
                    complete: () => {
                        completed = true
                        notify()
                    },
                })
            }

            return {
                next: async (): Promise<IteratorResult<T>> => {
                    start()
                    while (
                        queue.length === 0 &&
                        !completed &&
                        failure === null
                    ) {
                        await new Promise<void>((resolve) => {
                            wake = resolve
                        })
                    }
                    if (failure !== null) {
                        const { error } = failure
                        failure = null
                        throw error
                    }
                    const value = queue.shift()
                    if (value === undefined) {
                        return Promise.resolve({ done: true, value: undefined })
                    }
                    return { done: false, value }
                },
                return: (): Promise<IteratorResult<T>> => {
                    subscription?.unsubscribe()
                    completed = true
                    notify()
                    return Promise.resolve({ done: true, value: undefined })
                },
            }
        },
    }
}

/**
 * Walk a stream until it ends, the caller stops it, or the Effect is
 * interrupted (SIGINT aborts the underlying request). `onItem` returns
 * `false` to stop after this item — the exec command uses it at its exit
 * marker so a shell that never closes does not hang the CLI.
 */
export function forEachStream<T>(
    source: StreamSource<T>,
    onItem: (item: T) => boolean
): Effect.Effect<void, CliError> {
    return Effect.tryPromise({
        try: async (signal) => {
            const iterable = isAsyncIterable(source)
                ? source
                : observableToAsyncIterable(source)
            const iterator = iterable[Symbol.asyncIterator]()
            const abort = (): void => {
                void iterator.return?.()
            }
            signal.addEventListener('abort', abort, { once: true })
            try {
                for (;;) {
                    if (signal.aborted) return
                    const next =
                        (await iterator.next()) as IteratorResultLike<T>
                    if (next.done === true) return
                    if (next.value === undefined) continue
                    if (!onItem(next.value)) return
                }
            } finally {
                signal.removeEventListener('abort', abort)
                await iterator.return?.()
            }
        },
        catch: (cause) =>
            new CliError({
                code: 'STREAM_FAILED',
                exitCode: 5,
                reason:
                    cause instanceof Error
                        ? cause.message
                        : 'the stream ended unexpectedly',
                cause,
            }),
    })
}
