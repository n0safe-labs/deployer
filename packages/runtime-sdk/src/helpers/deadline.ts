import { RuntimeAbortError, RuntimeTimeoutError } from '../errors'

export type WithTimeoutOptions = {
    readonly signal?: AbortSignal | undefined
    readonly operationId?: string | undefined
}

export type DeferredOperation<T> =
    Promise<T> | ((signal: AbortSignal) => Promise<T> | T)

function isAbortLike(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const value = error as { readonly code?: unknown; readonly name?: unknown }
    return value.code === 'ABORT_ERR' || value.name === 'AbortError'
}

function isTimeoutLike(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    return (error as { readonly name?: unknown }).name === 'TimeoutError'
}

/**
 * Run an operation under a local deadline and optional caller abort signal.
 *
 * The operation receives a combined signal so cooperative I/O can stop; even
 * an operation that ignores the signal is rejected promptly with
 * `RuntimeTimeoutError` or `RuntimeAbortError`.
 */
export async function withTimeout<T>(
    operation: DeferredOperation<T>,
    timeoutMs: number,
    options: WithTimeoutOptions = {}
): Promise<T> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        throw new TypeError('withTimeout: timeoutMs must be non-negative.')
    }
    const caller = options.signal
    if (caller?.aborted === true) {
        throw new RuntimeAbortError('The operation was aborted.')
    }

    const controller = new AbortController()
    const timeoutState = { fired: false }
    let timer: ReturnType<typeof setTimeout> | undefined
    let onCallerAbort: (() => void) | undefined
    let settled = false

    const cleanup = (): void => {
        if (timer !== undefined) {
            clearTimeout(timer)
            timer = undefined
        }
        if (caller !== undefined && onCallerAbort !== undefined) {
            caller.removeEventListener('abort', onCallerAbort)
        }
        onCallerAbort = undefined
    }

    const abortPromise = new Promise<never>((_resolve, reject) => {
        const fail = (error: Error): void => {
            if (settled) return
            settled = true
            cleanup()
            reject(error)
        }
        onCallerAbort = (): void => {
            controller.abort(caller?.reason)
            fail(new RuntimeAbortError('The operation was aborted.'))
        }
        caller?.addEventListener('abort', onCallerAbort, { once: true })
        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                timeoutState.fired = true
                controller.abort()
                fail(
                    new RuntimeTimeoutError(
                        `The operation did not complete within ${String(timeoutMs)}ms.`,
                        timeoutMs,
                        options.operationId
                    )
                )
            }, timeoutMs)
            const maybeUnref = (
                timer as unknown as { readonly unref?: () => void }
            ).unref
            maybeUnref?.call(timer)
        } else {
            // `0` disables the deadline, but the caller signal remains live.
            timer = undefined
        }
    })
    // The race below attaches the rejection handler; this prevents an
    // unhandled rejection if the operation resolves before an abort fires.
    abortPromise.catch(() => undefined)

    const run = async (): Promise<T> => {
        if (typeof operation === 'function') {
            return await operation(controller.signal)
        }
        return await operation
    }
    const result = run()
    result.catch(() => undefined)

    try {
        const value = await Promise.race([result, abortPromise])
        settled = true
        cleanup()
        return value
    } catch (error) {
        settled = true
        cleanup()
        if (timeoutState.fired || isTimeoutLike(error)) {
            throw new RuntimeTimeoutError(
                `The operation did not complete within ${String(timeoutMs)}ms.`,
                timeoutMs,
                options.operationId
            )
        }
        if (isAbortLike(error)) {
            throw new RuntimeAbortError('The operation was aborted.')
        }
        throw error
    }
}

/** Run an operation under a caller abort signal. */
export function withAbortSignal<T>(
    operation: DeferredOperation<T>,
    signal?: AbortSignal
): Promise<T> {
    if (signal === undefined) {
        return typeof operation === 'function'
            ? Promise.resolve().then(() =>
                  operation(new AbortController().signal)
              )
            : Promise.resolve(operation)
    }
    return withTimeout(operation, 0, { signal })
}
