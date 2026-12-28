/**
 * The fetch layer under Better Auth's session check.
 *
 * A hard load used to fire three `GET /api/auth/get-session` requests at once (the auth
 * gate, Better Auth's `useSession` hook and the first query), each taking 2.7–9.2s on the
 * slow path. This wrapper turns them into one request, bounds it, and hands every caller
 * its own copy of the answer, so one slow session check cannot hold the console hostage.
 */

import { createLogger } from '@/lib/system/logger'

const log = createLogger('session-fetch')

/** The part of `fetch` the wrapper needs; matches Better Auth's `customFetchImpl`. */
export type FetchLike = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface SessionFetchOptions {
    /** The fetch to call upstream, usually `globalThis.fetch.bind(globalThis)`. */
    fetchImpl: FetchLike
    /** Abort one attempt after this long. */
    timeoutMs?: number
    /** Wait this long before the one retry. */
    retryDelayMs?: number
    /** How long a successful answer may be reused. */
    cacheMs?: number
}

/** One session attempt may take this long before it is aborted. */
export const SESSION_FETCH_TIMEOUT_MS = 5_000
/** Pause between the first attempt and the single retry. */
export const SESSION_FETCH_RETRY_DELAY_MS = 250
/** A successful session answer is reused for this long. */
export const SESSION_FETCH_CACHE_MS = 500

const RETRYABLE_STATUSES = new Set([502, 503, 504])
const SESSION_PATH_SUFFIX = '/get-session'

/**
 * Wrap a fetch implementation with single-flight, a short cache, a timeout and one retry
 * for the session lookup only. Every other request passes straight through.
 */
export function createSessionFetch(options: SessionFetchOptions): FetchLike {
    const {
        fetchImpl,
        timeoutMs = SESSION_FETCH_TIMEOUT_MS,
        retryDelayMs = SESSION_FETCH_RETRY_DELAY_MS,
        cacheMs = SESSION_FETCH_CACHE_MS,
    } = options

    let cached: { url: string; storedAt: number; response: Response } | null =
        null
    const inflight = new Map<string, Promise<Response>>()

    async function request(
        url: string,
        input: string | URL | Request,
        init: RequestInit | undefined
    ): Promise<Response> {
        try {
            const response = await fetchWithRetry(input, init)
            // Only a real answer is cached: a 401 or a 5xx must stay visible to the
            // next caller so the gate can react (sign in, or retry).
            if (response.ok) {
                cached = { url, storedAt: Date.now(), response }
            }
            return response
        } finally {
            inflight.delete(url)
        }
    }

    async function fetchWithRetry(
        input: string | URL | Request,
        init: RequestInit | undefined
    ): Promise<Response> {
        const pathname = sessionPathOf(input)
        let attempt = 0
        for (;;) {
            attempt += 1
            try {
                const response = await fetchOnce(input, init)
                if (RETRYABLE_STATUSES.has(response.status)) {
                    if (attempt === 1) {
                        log.info('session fetch retry', {
                            pathname,
                            attempt,
                            retryDelayMs,
                            status: response.status,
                        })
                        await discard(response, pathname)
                        await delay(retryDelayMs)
                        continue
                    }
                    log.warn('session fetch failed', {
                        pathname,
                        attempts: attempt,
                        status: response.status,
                    })
                }
                return response
            } catch (error) {
                const errorName = errorNameOf(error)
                if (init?.signal?.aborted === true) {
                    log.debug('session fetch aborted', {
                        pathname,
                        attempt,
                        errorName,
                    })
                    throw error
                }
                if (attempt > 1) {
                    log.warn('session fetch failed', {
                        pathname,
                        attempts: attempt,
                        errorName,
                    })
                    throw error
                }
                // A dropped connection or a timeout deserves one more try; a caller
                // that walked away does not.
                log.info('session fetch retry', {
                    pathname,
                    attempt,
                    retryDelayMs,
                    errorName,
                })
                await delay(retryDelayMs)
            }
        }
    }

    function fetchOnce(
        input: string | URL | Request,
        init: RequestInit | undefined
    ): Promise<Response> {
        const timeout = AbortSignal.timeout(timeoutMs)
        const signal =
            init?.signal === undefined || init.signal === null
                ? timeout
                : AbortSignal.any([init.signal, timeout])
        return fetchImpl(input, { ...init, signal })
    }

    return async function sessionFetch(input, init) {
        if (!isSessionCheck(input, init)) {
            return fetchImpl(input, init)
        }
        const url = requestUrl(input)
        if (
            cached !== null &&
            cached.url === url &&
            Date.now() - cached.storedAt < cacheMs
        ) {
            return cached.response.clone()
        }
        let pending = inflight.get(url)
        if (pending === undefined) {
            pending = request(url, input, init)
            inflight.set(url, pending)
        }
        // Each caller reads its own body; the shared answer stays untouched so it can
        // be cloned again from the cache.
        return (await pending).clone()
    }
}

/** True for a GET whose path ends in Better Auth's session endpoint. */
function isSessionCheck(
    input: string | URL | Request,
    init: RequestInit | undefined
): boolean {
    const method = (
        init?.method ?? (isRequest(input) ? input.method : 'GET')
    ).toUpperCase()
    if (method !== 'GET') return false
    try {
        return new URL(requestUrl(input), 'http://localhost').pathname.endsWith(
            SESSION_PATH_SUFFIX
        )
    } catch {
        return false
    }
}

function requestUrl(input: string | URL | Request): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input.url
}

/** Only the endpoint pathname is safe to log; query strings and headers never are. */
function sessionPathOf(input: string | URL | Request): string {
    try {
        return new URL(requestUrl(input), 'http://localhost').pathname
    } catch {
        return SESSION_PATH_SUFFIX
    }
}

function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : typeof error
}

function isRequest(input: string | URL | Request): input is Request {
    return typeof input !== 'string' && !(input instanceof URL)
}

/** Release the body of an answer that is about to be replaced by a retry. */
async function discard(response: Response, pathname: string): Promise<void> {
    if (response.body === null) return
    try {
        await response.body.cancel()
    } catch (error) {
        // The body was already consumed or locked; there is nothing left to release.
        log.debug('session fetch discard failed', {
            pathname,
            errorName: errorNameOf(error),
        })
    }
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}
