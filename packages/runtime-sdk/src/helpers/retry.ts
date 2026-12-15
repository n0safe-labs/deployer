import {
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeTimeoutError,
    isRuntimeError,
} from '../errors'

export type RetryKind = 'read' | 'mutation'

export type RetryOptions = {
    readonly kind?: RetryKind | undefined
    /** Total attempts including the first (default 3). */
    readonly attempts?: number | undefined
    /** Alias for `attempts`; `attempts` wins when both are given. */
    readonly maxAttempts?: number | undefined
    readonly baseDelayMs?: number | undefined
    readonly maxDelayMs?: number | undefined
    readonly signal?: AbortSignal | undefined
    /** Required for mutation retries; an explicit caller idempotency key. */
    readonly idempotencyKey?: string | undefined
    readonly random?: (() => number) | undefined
    readonly sleep?: (
        delayMs: number,
        signal?: AbortSignal
    ) => Promise<void> | void
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_BASE_DELAY_MS = 250
const DEFAULT_MAX_DELAY_MS = 2_000

const NEVER_RETRY_CODES = new Set([
    'INVALID_ARGUMENT',
    'PERMISSION_DENIED',
    'NOT_FOUND',
    'FAILED_PRECONDITION',
])
const RETRYABLE_CODES = new Set([
    'RESOURCE_EXHAUSTED',
    'UNAVAILABLE',
    'DEADLINE_EXCEEDED',
])
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504])

/** Whether a normalized runtime error is safe to retry under the policy. */
export function isRetryableError(error: unknown): boolean {
    if (!isRuntimeError(error)) return false
    if (error instanceof RuntimeAbortError || error.kind === 'aborted') {
        return false
    }
    if (error.kind === 'network' || error instanceof RuntimeNetworkError) {
        return true
    }
    if (error.kind === 'timeout' || error instanceof RuntimeTimeoutError) {
        return true
    }
    if (error.code !== undefined && NEVER_RETRY_CODES.has(error.code)) {
        return false
    }
    const status = 'status' in error ? error.status : undefined
    if (status !== undefined && RETRYABLE_STATUSES.has(status)) return true
    if (
        error.code !== undefined &&
        RETRYABLE_CODES.has(error.code) &&
        (status === undefined || RETRYABLE_STATUSES.has(status))
    ) {
        return true
    }
    if (error.kind === 'http' && status === 503) return true
    return false
}

function abortError(): RuntimeAbortError {
    return new RuntimeAbortError('The retry operation was aborted.')
}

function defaultSleep(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted === true) return Promise.reject(abortError())
    return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        const onAbort = (): void => {
            clearTimeout(timer)
            reject(abortError())
        }
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

function retryAfterMs(error: unknown): number | undefined {
    if (error instanceof RuntimeHttpError) return error.retryAfterMs
    if (isRuntimeError(error) && error.kind === 'http') {
        const candidate = (error as unknown as { retryAfterMs?: unknown })
            .retryAfterMs
        if (typeof candidate === 'number') return candidate
    }
    return undefined
}

/**
 * Run an operation with bounded retries.
 *
 * Reads retry up to three attempts on network/timeout/429/502/503/504 and the
 * canonical `RESOURCE_EXHAUSTED`/`UNAVAILABLE`/`DEADLINE_EXCEEDED` codes;
 * mutations require an explicit idempotency key or throw before the first
 * attempt. Backoff is bounded exponential with full jitter, and a server
 * `retryAfterMs` is honored.
 */
export async function retry<T>(
    operation: (attempt: number) => Promise<T> | T,
    options: RetryOptions = {}
): Promise<T> {
    const kind = options.kind ?? 'read'
    if (kind === 'mutation') {
        const key = options.idempotencyKey?.trim() ?? ''
        if (key === '') {
            throw new TypeError(
                'Runtime SDK: retrying a mutation requires an explicit idempotencyKey.'
            )
        }
    }
    const attempts = options.attempts ?? options.maxAttempts ?? DEFAULT_ATTEMPTS
    if (!Number.isSafeInteger(attempts) || attempts < 1) {
        throw new TypeError('retry: attempts must be a positive integer.')
    }
    const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
    const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS
    if (
        !Number.isFinite(baseDelayMs) ||
        baseDelayMs < 0 ||
        !Number.isFinite(maxDelayMs) ||
        maxDelayMs < 0
    ) {
        throw new TypeError(
            'retry: delays must be non-negative finite numbers.'
        )
    }
    const random = options.random ?? Math.random
    const sleep = options.sleep ?? defaultSleep
    const signal = options.signal
    const aborted = (): boolean => signal?.aborted === true
    if (aborted()) throw abortError()

    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt++) {
        if (aborted()) throw abortError()
        try {
            return await operation(attempt)
        } catch (error) {
            lastError = error
            if (!isRetryableError(error)) throw error
            if (attempt >= attempts) throw error
            if (aborted()) throw abortError()

            const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1))
            const hint = retryAfterMs(error)
            const delay =
                hint !== undefined
                    ? Math.max(0, hint)
                    : Math.max(0, Math.floor(random() * cap))
            if (delay > 0 || options.sleep !== undefined) {
                try {
                    await sleep(delay, signal)
                } catch (sleepError) {
                    if (
                        sleepError instanceof RuntimeAbortError ||
                        (sleepError instanceof Error &&
                            sleepError.name === 'AbortError')
                    ) {
                        throw abortError()
                    }
                    throw sleepError
                }
            }
        }
    }
    throw lastError
}

export function retryRead<T>(
    operation: (attempt: number) => Promise<T> | T,
    options: Omit<RetryOptions, 'kind'> = {}
): Promise<T> {
    return retry(operation, { ...options, kind: 'read' })
}

export function retryMutation<T>(
    operation: (attempt: number) => Promise<T> | T,
    options: Omit<RetryOptions, 'kind'> = {}
): Promise<T> {
    return retry(operation, { ...options, kind: 'mutation' })
}
