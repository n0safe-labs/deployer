/**
 * The contract types `session.events` as an Observable (the oRPC builder's
 * stream marker), while the browser link yields an AsyncIterable from the
 * event-iterator codec. This adapter accepts either shape and yields values.
 *
 * It is transport glue for the contract's stream type, not an SSE parser: the
 * oRPC link still owns the HTTP/SSE framing.
 */
interface ObservableLike<T> {
    subscribe(observer: {
        next: (value: T) => void
        error: (error: unknown) => void
        complete: () => void
    }): { unsubscribe?: () => void } | (() => void) | undefined
}

function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
    return (
        typeof value === 'object' &&
        value !== null &&
        Symbol.asyncIterator in value
    )
}

function isObservableLike<T>(value: unknown): value is ObservableLike<T> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'subscribe' in value &&
        typeof (value as { subscribe?: unknown }).subscribe === 'function'
    )
}

export async function* toAsyncIterable<T>(
    source: unknown
): AsyncGenerator<T, void, undefined> {
    if (isAsyncIterable<T>(source)) {
        for await (const value of source) yield value
        return
    }
    if (!isObservableLike<T>(source)) {
        throw new Error(
            'The setup session returned a stream this browser cannot read.'
        )
    }

    const queue: T[] = []
    let finished = false
    let failure: unknown = null
    let wake: (() => void) | null = null
    const signal = (): void => {
        wake?.()
        wake = null
    }

    const subscription = source.subscribe({
        next(value) {
            queue.push(value)
            signal()
        },
        error(error) {
            failure = error
            finished = true
            signal()
        },
        complete() {
            finished = true
            signal()
        },
    })

    const unsubscribe = (): void => {
        if (typeof subscription === 'function') {
            subscription()
        } else if (subscription !== undefined) {
            subscription.unsubscribe?.()
        }
    }

    try {
        for (;;) {
            if (queue.length > 0) {
                const value = queue.shift()
                if (value !== undefined) yield value
                continue
            }
            if (failure !== null)
                throw failure instanceof Error
                    ? failure
                    : new Error(
                          typeof failure === 'string'
                              ? failure
                              : 'The setup stream reported an error.'
                      )
            // Set from the subscription callbacks above; TypeScript narrows
            // the local to its initial value inside this loop.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- updated by subscription callbacks
            if (finished) return
            await new Promise<void>((resolve) => {
                wake = resolve
            })
        }
    } finally {
        unsubscribe()
    }
}
