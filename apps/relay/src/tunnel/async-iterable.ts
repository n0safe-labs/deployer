import type { Observable } from 'rxjs'

/**
 * The tunnel contract's event output is an event iterator on the wire but typed
 * as an observable by the contract helper. Accept either representation so the
 * relay does not depend on which one the oRPC client produced.
 */
export function asAsyncIterable<T>(source: unknown): AsyncIterable<T> {
    if (source === null || typeof source !== 'object') {
        throw new TypeError('Expected an async iterator or observable')
    }
    if (Symbol.asyncIterator in source) {
        return source as AsyncIterable<T>
    }
    if ('subscribe' in source) {
        return observableToAsyncIterable(source as Observable<T>)
    }
    throw new TypeError('Expected an async iterator or observable')
}

function describeFailure(value: unknown): string {
    if (typeof value === 'string') return value
    try {
        return JSON.stringify(value)
    } catch {
        return 'Unknown stream error'
    }
}

function observableToAsyncIterable<T>(source: Observable<T>): AsyncIterable<T> {
    return {
        [Symbol.asyncIterator](): AsyncIterator<T> {
            const queue: T[] = []
            let done = false
            let failure: unknown
            let wake: (() => void) | undefined

            const signal = (): void => {
                const resolve = wake
                wake = undefined
                resolve?.()
            }

            const subscription = source.subscribe({
                next: (value) => {
                    queue.push(value)
                    signal()
                },
                error: (error: unknown) => {
                    failure = error
                    done = true
                    signal()
                },
                complete: () => {
                    done = true
                    signal()
                },
            })

            const finish = (): void => {
                subscription.unsubscribe()
            }

            return {
                async next(): Promise<IteratorResult<T>> {
                    for (;;) {
                        const value = queue.shift()
                        if (value !== undefined) {
                            return { done: false, value }
                        }
                        if (failure !== undefined) {
                            const error = failure
                            failure = undefined
                            finish()
                            throw error instanceof Error
                                ? error
                                : new Error(describeFailure(error))
                        }
                        if (done) {
                            finish()
                            return { done: true, value: undefined }
                        }
                        await new Promise<void>((resolve) => {
                            wake = resolve
                        })
                    }
                },
                return(): Promise<IteratorResult<T>> {
                    finish()
                    done = true
                    signal()
                    return Promise.resolve({ done: true, value: undefined })
                },
            }
        },
    }
}
