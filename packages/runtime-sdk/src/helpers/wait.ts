import { RuntimeAbortError, RuntimeTimeoutError } from '../errors'

export type WaitForOptions = {
    readonly timeoutMs?: number | undefined
    readonly pollIntervalMs?: number | undefined
    readonly signal?: AbortSignal | undefined
}

function sleepAbortable(
    delayMs: number,
    signal: AbortSignal | undefined
): Promise<void> {
    if (signal?.aborted === true) {
        return Promise.reject(new RuntimeAbortError('The wait was aborted.'))
    }
    return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        const onAbort = (): void => {
            clearTimeout(timer)
            reject(new RuntimeAbortError('The wait was aborted.'))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

/**
 * Poll a predicate until it returns true, bounded by a deadline. The runtime
 * SDK's server-side `discovery.wait` is preferred when available; this helper
 * is for callers that only have a read procedure.
 */
export async function waitFor(
    predicate: (signal: AbortSignal) => Promise<boolean> | boolean,
    options: WaitForOptions = {}
): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 30_000
    const pollIntervalMs = options.pollIntervalMs ?? 100
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        throw new TypeError('waitFor: timeoutMs must be non-negative.')
    }
    if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 0) {
        throw new TypeError('waitFor: pollIntervalMs must be non-negative.')
    }
    const controller = new AbortController()
    let callerAborted = options.signal?.aborted === true
    if (callerAborted) {
        throw new RuntimeAbortError('The wait was aborted.')
    }
    const onAbort = (): void => {
        callerAborted = true
        controller.abort()
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    let timedOut = false
    const isCallerAborted = (): boolean => callerAborted
    const isTimedOut = (): boolean => timedOut
    const timer =
        timeoutMs > 0
            ? setTimeout(() => {
                  timedOut = true
                  controller.abort()
              }, timeoutMs)
            : undefined
    try {
        for (;;) {
            if (isTimedOut()) {
                throw new RuntimeTimeoutError(
                    `Waiting did not complete within ${String(timeoutMs)}ms.`,
                    timeoutMs
                )
            }
            if (await predicate(controller.signal)) return
            if (isTimedOut()) {
                throw new RuntimeTimeoutError(
                    `Waiting did not complete within ${String(timeoutMs)}ms.`,
                    timeoutMs
                )
            }
            await sleepAbortable(pollIntervalMs, controller.signal)
        }
    } catch (error) {
        if (isTimedOut()) {
            throw new RuntimeTimeoutError(
                `Waiting did not complete within ${String(timeoutMs)}ms.`,
                timeoutMs
            )
        }
        if (isCallerAborted()) {
            throw new RuntimeAbortError('The wait was aborted.')
        }
        throw error
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
    }
}

export const waitForCondition = waitFor
