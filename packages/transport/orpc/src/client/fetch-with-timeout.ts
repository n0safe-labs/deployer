/**
 * A bounded `fetch` for oRPC calls.
 *
 * ── THE PROBLEM THIS SOLVES ─────────────────────────────────────────────────
 * A plain `fetch` has NO timeout. When the ingress changes owner during the
 * setup→platform handover, an in-flight request opens a socket that is neither
 * answered nor closed: the client sits in `fetching` forever, TanStack Query
 * keeps it in `pending`, and the wizard's final screen waits on a promise that
 * can never settle. The setup container exits moments later, so nothing will
 * ever answer it. The operator sees a spinner with no error and no retry —
 * "stuck on the last screen".
 *
 * A socket that never resolves is indistinguishable from a slow one, so the
 * client has to impose the deadline itself. `AbortSignal.timeout` rejects with
 * `TimeoutError`, which TanStack treats as a FAILED query and retries, which is
 * exactly the behaviour wanted: the next attempt lands after the new ingress is
 * serving.
 *
 * ── WHY STREAMS ARE EXEMPT ──────────────────────────────────────────────────
 * The SSE progress stream is a request that is SUPPOSED to stay open. A blanket
 * timeout would abort every long provisioning run at the deadline — turning the
 * fix into a worse bug. Streams are therefore detected and left alone:
 *
 *   - the link passes its own `AbortSignal` (its lifecycle owns the connection),
 *   - the request accepts `text/event-stream`.
 *
 * The stream has its OWN liveness rule (`inactivityTimeoutMs` in
 * `@deployer/orpc-utils`), which is the correct one for it: a heartbeat every 3s
 * proves the socket alive, so silence — not elapsed time — is what kills it.
 *
 * ── WHY COMBINING SIGNALS RATHER THAN REPLACING THE SIGNAL ──────────────────
 * Replacing a caller's signal would break cancellation: an unmounted component
 * could no longer abort its own request. Combining keeps BOTH — the caller's
 * abort still works, and the deadline is added on top.
 *
 * ── WHY THE FALLBACKS EXIST ─────────────────────────────────────────────────
 * `AbortSignal.timeout` and `AbortSignal.any` are newer than some supported
 * runtimes (older 20.x Node among them); calling them unguarded throws there.
 * `timeoutSignal` and `combineSignals` below are the guarded forms, shared by
 * every SDK client so the fallback logic — including listener cleanup and
 * abort-reason forwarding — lives in exactly one place.
 */

/** Deadline for an ordinary oRPC call. Generous: a cold route can take seconds. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000

/** Headers whose presence means "this connection is meant to stay open". */
function isStreamingRequest(init: RequestInit | undefined): boolean {
    // The oRPC streaming plugin supplies its own signal. Respecting it as the
    // ownership marker is exact — a caller passing a signal for an ordinary call is
    // already opting into manual lifecycle management, so imposing a second
    // deadline on top would fight it.
    if (init?.signal !== undefined && init.signal !== null) return true
    const accept = new Headers(init?.headers).get('accept')
    return accept?.includes('text/event-stream') ?? false
}

/**
 * `fetch` with a deadline, used by every oRPC link.
 *
 * `timeoutMs` is per-call so a caller that genuinely waits longer (a long
 * mutation) can raise it without disabling the guard everywhere.
 *
 * ── WHY THE RETURN TYPE IS NOT `typeof fetch` ───────────────────────────────
 * Bun's global `fetch` carries extra static members (`preconnect`), and a plain
 * arrow function does not, so annotating this as `typeof fetch` fails:
 *
 *   Property 'preconnect' is missing in type '(…) => Promise<Response>'
 *     but required in type 'typeof fetch'
 *
 * oRPC's link option is typed `typeof fetch`, so the wrapper must BE that shape.
 * Bun's `fetch` carries a static `preconnect`, and a wrapper that only forwards
 * calls does not — hence the explicit return type below and the single
 * `Object.assign` that carries the original through untouched. `preconnect` is
 * a hint about a future connection, not a request, so bounding it would be
 * meaningless; forwarding the real one is the honest answer.
 */
export type FetchLike = typeof fetch

/**
 * The call signature only — what a caller can actually hand over.
 *
 * Separate from `FetchLike` because the two directions differ: a CALLER may pass
 * any `(input, init) => Promise<Response>` (an arrow wrapper around the global
 * is the normal case, and it has no `preconnect`), while the RETURN has to satisfy
 * oRPC's `typeof fetch`. Using one type for both made every caller fail to
 * compile; splitting them is what makes the wrapper usable and the result honest.
 */
export type FetchCall = (
    input: RequestInfo | URL,
    init?: RequestInit
) => Promise<Response>

/**
 * The narrow `(url, init)` shape the SDK clients accept from their callers.
 *
 * This is the shape oRPC itself calls a custom fetch with in practice — an
 * absolute URL string and a fully-built init — and it is byte-identical to the
 * `FetchLike` the BFF and Runtime SDKs each used to declare privately. Declaring
 * it once here keeps those public types from drifting while leaving `FetchLike`
 * (= `typeof fetch`) as the return shape of `fetchWithTimeout`.
 */
export type FetchLikeCall = (
    input: string,
    init: RequestInit
) => Promise<Response>

/**
 * The statics whose presence varies by runtime, read through one cast so the
 * guards below stay honest on runtimes where they do not exist yet.
 */
type AbortSignalStatics = {
    readonly any?: ((signals: AbortSignal[]) => AbortSignal) | undefined
    readonly timeout?: ((milliseconds: number) => AbortSignal) | undefined
}

const abortSignalStatics = (): AbortSignalStatics =>
    AbortSignal as unknown as AbortSignalStatics

/**
 * A signal that aborts after `ms`, on every runtime.
 *
 * Uses `AbortSignal.timeout` where it exists. The fallback is an
 * `AbortController` aborted by a timer with a `TimeoutError` DOMException
 * reason where `DOMException` is available (otherwise the same-named `Error`),
 * matching the observable behaviour callers classify on.
 */
export function timeoutSignal(ms: number): AbortSignal {
    const timeoutFactory = abortSignalStatics().timeout
    if (typeof timeoutFactory === 'function') return timeoutFactory(ms)

    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort(timeoutReason())
    }, ms)
    // A fallback deadline nobody may read must not hold a Node process open
    // for the whole timeout after everything else has finished.
    const maybeUnref = (
        timer as unknown as { readonly unref?: (() => void) | undefined }
    ).unref
    if (typeof maybeUnref === 'function') maybeUnref.call(timer)
    return controller.signal
}

function timeoutReason(): unknown {
    if (typeof DOMException !== 'undefined') {
        return new DOMException('The operation timed out.', 'TimeoutError')
    }
    const error = new Error('The operation timed out.')
    error.name = 'TimeoutError'
    return error
}

/**
 * Combine any number of signals into one, with an explicit cleanup.
 *
 * The single-signal and no-signal cases return the signal itself (or
 * `undefined`) untouched, so callers keep their reason identity and pay no
 * controller. With several signals the native `AbortSignal.any` is preferred;
 * the fallback forwards the first aborting signal's `reason` to one controller
 * and registers one listener per source.
 *
 * `cleanup()` removes exactly those fallback listeners. It is a no-op on the
 * native path, where `AbortSignal.any` owns its sources, and it is idempotent.
 * Callers must wire it: without it, a long-lived source (a client lifecycle
 * signal) accumulates one dead listener per call.
 */
export function combineSignals(
    ...signals: readonly (AbortSignal | undefined | null)[]
): { readonly signal: AbortSignal | undefined; readonly cleanup: () => void } {
    const defined = signals.filter(
        (signal): signal is AbortSignal =>
            signal !== undefined && signal !== null
    )
    if (defined.length === 0) return { signal: undefined, cleanup: noop }
    const [first] = defined
    if (defined.length === 1 && first !== undefined) {
        return { signal: first, cleanup: noop }
    }

    const anyFactory = abortSignalStatics().any
    if (typeof anyFactory === 'function') {
        return { signal: anyFactory([...defined]), cleanup: noop }
    }

    const controller = new AbortController()
    const registrations: {
        readonly signal: AbortSignal
        readonly listener: () => void
    }[] = []
    let cleaned = false
    const cleanup = (): void => {
        if (cleaned) return
        cleaned = true
        for (const { signal, listener } of registrations) {
            signal.removeEventListener('abort', listener)
        }
        registrations.length = 0
    }

    for (const signal of defined) {
        if (signal.aborted) {
            // Preserve the aborting source's reason, exactly as the native
            // combinator would surface it.
            controller.abort(signal.reason)
            cleanup()
            return { signal: controller.signal, cleanup }
        }
        const listener = (): void => {
            controller.abort(signal.reason)
        }
        signal.addEventListener('abort', listener, { once: true })
        registrations.push({ signal, listener })
    }
    return { signal: controller.signal, cleanup }
}

const noop = (): void => undefined

/**
 * The strict async-iterable check.
 *
 * `Symbol.asyncIterator in value` alone is not enough: an object can carry the
 * symbol as a non-function property. Requiring the method to be callable is
 * what keeps a look-alike container from being treated as a stream.
 */
export function isAsyncIterable<T>(
    value: unknown
): value is AsyncIterable<T> {
    return (
        typeof value === 'object' &&
        value !== null &&
        Symbol.asyncIterator in value &&
        typeof (value as AsyncIterable<T>)[Symbol.asyncIterator] ===
            'function'
    )
}

export type FetchWithTimeoutOptions = {
    /** Deadline for one call. Overrides the numeric `timeoutMs` argument. */
    readonly timeoutMs?: number | undefined
    /**
     * Return `true` for a call this deadline must not bound (a long-lived
     * stream). When absent, the historical default applies: a call carrying
     * its own signal, or one accepting `text/event-stream`, is exempt.
     */
    readonly exempt?: ((init?: RequestInit) => boolean) | undefined
    /** An extra signal combined with the deadline for every call. */
    readonly signal?: AbortSignal | undefined | null
}

export function fetchWithTimeout(
    fetchImpl: FetchCall,
    timeoutMs?: number,
    options?: Omit<FetchWithTimeoutOptions, 'timeoutMs'>
): FetchLike
export function fetchWithTimeout(
    fetchImpl: FetchCall,
    options?: FetchWithTimeoutOptions
): FetchLike
export function fetchWithTimeout(
    fetchImpl: FetchCall,
    timeoutOrOptions?: number | FetchWithTimeoutOptions,
    maybeOptions?: Omit<FetchWithTimeoutOptions, 'timeoutMs'>
): FetchLike {
    const numericTimeout =
        typeof timeoutOrOptions === 'number' ? timeoutOrOptions : undefined
    const fromObject =
        typeof timeoutOrOptions === 'object' && timeoutOrOptions !== null
            ? timeoutOrOptions
            : undefined
    const options: FetchWithTimeoutOptions = { ...fromObject, ...maybeOptions }
    const timeoutMs =
        options.timeoutMs ?? numericTimeout ?? DEFAULT_REQUEST_TIMEOUT_MS
    const exempt = options.exempt

    const bounded = (async (
        input: RequestInfo | URL,
        init?: RequestInit
    ): Promise<Response> => {
        // With no predicate the default is the historical stream check, so an
        // existing consumer sees byte-identical behaviour. A caller that
        // supplies a predicate (e.g. a `…Stream` name check) takes ownership
        // of the decision and its signals are combined instead of exempted.
        const isExempt =
            exempt === undefined
                ? isStreamingRequest(init)
                : exempt(init)
        if (isExempt) return fetchImpl(input, init)

        const { signal, cleanup } = combineSignals(
            timeoutSignal(timeoutMs),
            init?.signal,
            options.signal
        )
        try {
            return await fetchImpl(input, { ...init, signal })
        } finally {
            cleanup()
        }
    }) as FetchLike

    // Carries `preconnect` (and any future static member) through unchanged when the
    // input has one, so the result genuinely satisfies `typeof fetch` instead of
    // merely being asserted to. An arrow wrapper has none, which is fine: nothing in
    // the oRPC call path reads it.
    return Object.assign(bounded, fetchImpl)
}
