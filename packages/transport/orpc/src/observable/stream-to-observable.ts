import { Cause, Effect, Stream } from 'effect'
import { Observable, type Subscriber } from 'rxjs'

import type { Context } from 'effect'

/**
 * A `Stream` as the RxJS `Observable` an oRPC `observable()` contract declares.
 *
 * WHY THIS BRIDGE EXISTS
 * The wire contract is chosen per CONTRACT (a procedure has one output type), and the browser cannot take
 * `effect` as a dependency, so eight procedures stay `Observable`-typed. Their PRODUCER should still be a
 * `Stream` — that is what gives interruption, scheduling and typed failures — so the conversion belongs
 * here, once, instead of in every service method.
 *
 * WHAT IT REPLACES
 * The pattern this deletes, repeated per endpoint:
 *
 *     const context = yield* Effect.context<...>()
 *     return new Observable((subscriber) => {
 *         const push = () => runPromiseUnwrapped(effect.pipe(Effect.provideContext(context)))
 *             .then((v) => subscriber.next(v))
 *             .catch((e) => { Effect.runFork(Effect.logWarning(...)) })
 *         push()
 *         const timer = setInterval(push, 10_000)
 *         return () => clearInterval(timer)
 *     })
 *
 * Four defects in that shape, all gone here: `setInterval` outlives a fiber interrupt (only unsubscribe
 * stops it), the context has to be re-supplied by hand on every run, a slow poll overlaps the next one, and
 * a failure is a fire-and-forget log instead of a value on the stream.
 *
 * LIFECYCLE
 * Subscribing starts ONE fiber that runs the stream; unsubscribing interrupts that fiber, so the stream's
 * finalizers run and its schedule stops with it. `R` is discharged here — the caller passes its context in,
 * so a service method no longer threads `provideContext` through each poll.
 */
export function streamToObservable<A, E>(
    stream: Stream.Stream<A, E>,
    options: { readonly onError?: (error: E) => void } = {}
): Observable<A> {
    return new Observable<A>((subscriber: Subscriber<A>) => {
        const fiber = Effect.runFork(
            Stream.runForEach(stream, (value) =>
                Effect.sync(() => {
                    subscriber.next(value)
                })
            ).pipe(
                Effect.catchCause((cause) =>
                    Effect.sync(() => {
                        // A stream failure arrives AFTER the handler returned, so it cannot pass through
                        // the `.effect()` error boundary. Report it where the consumer can see it.
                        //
                        // `Cause.squash` is typed `unknown` because a cause may hold a defect rather than a
                        // typed failure. The error channel's value IS the failure for a `Stream<A, E>` that
                        // fails through its type, which is the only case this bridge reports on.
                        const error = Cause.squash(cause) as E
                        if (options.onError !== undefined) options.onError(error)
                        subscriber.error(error)
                    })
                )
            )
        )

        return () => {
            // Interrupting runs the stream's finalizers — the schedule stops, the scope closes. This is
            // the property `setInterval` could not offer. `interruptUnsafe` is synchronous and returns
            // void: it signals the fiber, and finalization happens on the fiber's own run loop.
            fiber.interruptUnsafe()
        }
    })
}

/**
 * The `Stream` variant of the same bridge, for a producer that needs the ambient context captured by the
 * caller. `provide` is applied ONCE here rather than per poll.
 */
export function streamWithContext<A, E, R>(
    stream: Stream.Stream<A, E, R>,
    context: Context.Context<R>,
    options: { readonly onError?: (error: E) => void } = {}
): Observable<A> {
    return streamToObservable(
        Stream.provideContext(stream, context) as Stream.Stream<A, E>,
        options
    )
}
