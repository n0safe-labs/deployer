import { Effect } from 'effect'

import { fromAbortable, runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import { ServiceTimeout, ServiceUnreachable } from '../errors'

import { normalizeErrorResponse } from './normalize-error-response'

export type ServiceFetchOptions = {
    readonly service: string
    readonly origin: string
    /** Headers for this request, read at call time: they carry the caller's credentials. */
    readonly headers: () => Record<string, string>
    /**
     * Deadline for ONE attempt, in milliseconds. A service that accepts the connection and never answers must not hold
     * the caller forever — the previous behaviour had no deadline at all, so a wedged replica hung the request.
     */
    readonly timeoutMs?: number
    /**
     * Extra attempts after a TRANSPORT failure, applied to idempotent methods only. A connection that never opened is
     * safe to replay for any method, but `fetch` reports a reset after the request was written the same way, so the
     * method is what decides. Never applied to POST/PATCH: a retried create is a duplicate row.
     */
    readonly retries?: number
}

/** 15 s, the ceiling the mesh door already uses for one remote call. */
export const DEFAULT_SERVICE_TIMEOUT_MS = 15_000
/** One extra attempt: enough for a restarting replica, few enough to keep a dead service's failure fast. */
export const DEFAULT_SERVICE_RETRIES = 1

/** Methods a transport failure may be replayed on. PUT/DELETE are idempotent by HTTP semantics; POST/PATCH are not. */
const IDEMPOTENT_METHODS = new Set([
    'GET',
    'HEAD',
    'OPTIONS',
    'TRACE',
    'PUT',
    'DELETE',
])

const reasonOf = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

const sameHeaders = (
    left: Record<string, string>,
    right: Record<string, string>
): boolean => {
    const keys = Object.keys(left)
    return (
        keys.length === Object.keys(right).length &&
        keys.every((key) => left[key] === right[key])
    )
}

/** The headers for one attempt, read now so a retry mints a fresh credential instead of replaying an expired one. */
const headersFor = (
    options: ServiceFetchOptions,
    init: RequestInit | undefined
): Effect.Effect<Record<string, string>, ServiceUnreachable> =>
    Effect.suspend(() => {
        try {
            return Effect.succeed({
                ...(init?.headers as Record<string, string> | undefined),
                ...options.headers(),
            })
        } catch (cause) {
            // A provider that cannot mint a claim (expired key, clock skew) is a failing dependency, not a defect:
            // letting it escape as a throw would reach the request boundary as a 500.
            return Effect.fail(
                new ServiceUnreachable({
                    service: options.service,
                    origin: options.origin,
                    reason: `could not prepare the credentials: ${reasonOf(cause)}`,
                })
            )
        }
    })

const fetchOnce = (
    options: ServiceFetchOptions,
    request: RequestInfo | URL,
    init: RequestInit | undefined,
    headers: Record<string, string>
): Effect.Effect<Response, ServiceUnreachable> =>
    fromAbortable(
        (signal) => {
            /**
             * MERGE, never replace.
             *
             * `fetch(request, { headers })` REPLACES the headers carried by a `Request`
             * object. oRPC's link puts `content-type: application/json` there, so passing
             * only the minted auth headers sent every delegated write untyped — the
             * service then parsed the body as an untyped blob (`{"name":"blob"}`, no
             * description), and every create/trigger through the BFF failed validation
             * with the field missing rather than with a content-type error.
             */
            const base: Record<string, string> =
                request instanceof Request
                    ? Object.fromEntries(
                          [...request.headers.entries()].filter(
                              ([, value]) => value !== ''
                          )
                      )
                    : {}
            const merged = { ...base, ...headers }
            if (
                merged['content-type'] === undefined &&
                typeof init?.body === 'string'
            ) {
                merged['content-type'] = 'application/json'
            }
            /**
             * ── KEEP THE CALLER'S SIGNAL ALIVE PAST THE HEADERS ─────────────────
             * `signal` here belongs to the EFFECT: it is aborted when the fiber is
             * interrupted, which is what ends a pending request. It is not aborted when
             * the effect SUCCEEDS, though — and for an SSE answer the effect succeeds as
             * soon as the response headers arrive while the body keeps streaming. Using
             * only the Fiber signal therefore detached a live stream from its caller:
             * aborting the request after it was opened left the socket reading.
             *
             * `AbortSignal.any` keeps both owners: the Fiber's signal ends one attempt,
             * and the caller's signal (oRPC passes it as `init.signal`) ends the response
             * body as well, including after this function has returned.
             */
            const callerSignal = init?.signal
            const attemptSignal =
                callerSignal === null || callerSignal === undefined
                    ? signal
                    : AbortSignal.any([signal, callerSignal])
            return fetch(request, {
                ...init,
                headers: merged,
                signal: attemptSignal,
            })
        },
        (cause) =>
            new ServiceUnreachable({
                service: options.service,
                origin: options.origin,
                reason: reasonOf(cause),
            })
    ).pipe(
        Effect.flatMap((response) =>
            Effect.promise(() => normalizeErrorResponse(response))
        )
    )

/**
 * One outgoing call to a service, as an Effect: the headers are read per attempt (not when the client was built),
 * interrupting the fiber aborts the request, a connection that fails before any response is a `ServiceUnreachable`, and a
 * request that outlives the deadline is a `ServiceTimeout`. A non-oRPC error answer (a guard's plain-text 401) is
 * rewritten into the oRPC error shape.
 *
 * ── TWO RETRIES, EACH SAFE FOR A DIFFERENT REASON ───────────────────────────
 * A transport failure is replayed only for an IDEMPOTENT method, because the request may already have been applied.
 * A `401` is replayed ONCE for any method, because the service rejected the credential before it ran anything — and only
 * when re-minting actually produced different headers, so an anonymous caller's 401 is not sent twice.
 */
export const callService = (
    options: ServiceFetchOptions,
    request: RequestInfo | URL,
    init?: RequestInit
): Effect.Effect<Response, ServiceUnreachable | ServiceTimeout> =>
    Effect.suspend(() => {
        const timeoutMs = options.timeoutMs ?? DEFAULT_SERVICE_TIMEOUT_MS
        const idempotent = IDEMPOTENT_METHODS.has(
            (init?.method ?? 'GET').toUpperCase()
        )
        let transportRetriesLeft = idempotent
            ? Math.max(0, options.retries ?? DEFAULT_SERVICE_RETRIES)
            : 0
        let credentialRetryLeft = true

        return Effect.gen(function* () {
            let headers = yield* headersFor(options, init)

            for (;;) {
                const outcome = yield* fetchOnce(
                    options,
                    request,
                    init,
                    headers
                ).pipe(
                    Effect.timeoutOrElse({
                        duration: timeoutMs,
                        orElse: () =>
                            Effect.fail(
                                new ServiceTimeout({
                                    service: options.service,
                                    origin: options.origin,
                                    timeoutMs,
                                })
                            ),
                    }),
                    Effect.map((response) => ({
                        ok: true as const,
                        response,
                    })),
                    Effect.catch((error) =>
                        Effect.succeed({ ok: false as const, error })
                    )
                )

                if (!outcome.ok) {
                    // Only a failed CONNECTION is replayed; a timeout may have reached the service and is failed as is.
                    if (
                        outcome.error instanceof ServiceUnreachable &&
                        transportRetriesLeft > 0
                    ) {
                        transportRetriesLeft -= 1
                        headers = yield* headersFor(options, init)
                        continue
                    }
                    return yield* Effect.fail(outcome.error)
                }

                const { response } = outcome

                if (response.status === 401 && credentialRetryLeft) {
                    credentialRetryLeft = false
                    const refreshed = yield* headersFor(options, init)
                    if (!sameHeaders(headers, refreshed)) {
                        headers = refreshed
                        continue
                    }
                }

                // A replica answering 503 is not processing the request; replaying a read costs one round trip.
                if (response.status === 503 && transportRetriesLeft > 0) {
                    transportRetriesLeft -= 1
                    headers = yield* headersFor(options, init)
                    continue
                }

                return response
            }
        })
    })

/**
 * `callService` as the `fetch` oRPC's link expects. The caller's own abort signal interrupts the
 * Effect, which aborts the request.
 */
export const makeServiceFetch =
    (options: ServiceFetchOptions) =>
    (request: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
        runPromiseUnwrapped(callService(options, request, init), {
            signal: init?.signal ?? undefined,
        })
