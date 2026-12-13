import { Cause, Effect } from 'effect'

/**
 * Lift a Promise-returning call to a collaborator that is not on Effect yet.
 *
 * The failure is kept as thrown, and the `.effect()` boundary lets it through
 * unchanged so the host's interceptors translate it exactly as they always
 * did; the domain's own refusals are errors the boundary maps by kind.
 */
export function attempt<A>(run: () => Promise<A>): Effect.Effect<A, unknown> {
    return Effect.tryPromise({ try: run, catch: (cause) => cause })
}

/** Lift a synchronous call that may throw; same failure contract as `attempt`. */
export function attemptSync<A>(run: () => A): Effect.Effect<A, unknown> {
    return Effect.try({ try: run, catch: (cause) => cause })
}

/** What `recover` hands its handler: the failure, or the defect, as thrown. */
export function describeFailure(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * Run a step that must not fail its caller. A failure or a defect goes to
 * `onFailure` (with the value as thrown), which answers instead; an
 * interruption still interrupts.
 */
export function recover<A, E, R, B, R2 = never>(
    effect: Effect.Effect<A, E, R>,
    onFailure: (error: unknown) => Effect.Effect<B, never, R2>
): Effect.Effect<A | B, never, R | R2> {
    return Effect.catchCause(effect, (cause) =>
        Cause.hasInterrupts(cause)
            ? Effect.failCause(cause as Cause.Cause<never>)
            : onFailure(Cause.squash(cause))
    )
}

/** What `lift` makes of one method: a Promise or a plain return becomes an Effect, an Observable stays as it is. */
export type Lifted<T, Streams extends keyof T = never> = {
    readonly [K in keyof T]: K extends Streams
        ? T[K]
        : T[K] extends (...args: infer A) => infer R
          ? (...args: A) => Effect.Effect<Awaited<R>, unknown>
          : T[K]
}

/**
 * Lift a record of Promise-bodied (or throwing) methods to Effect-returning
 * ones; the failure stays as thrown, which is how the domain's refusals reach
 * the `.effect()` boundary. `streams` names the methods that return an RxJS
 * Observable synchronously: streaming is RxJS's surface, so those pass through
 * untouched.
 */
export function lift<
    T extends { readonly [K in keyof T]: (...args: never[]) => unknown },
    S extends keyof T = never,
>(impl: T, streams: readonly S[] = []): Lifted<T, S> {
    const out: Record<string, unknown> = {}
    for (const [name, fn] of Object.entries(impl) as [
        string,
        (...args: unknown[]) => unknown,
    ][]) {
        out[name] = (streams as readonly string[]).includes(name)
            ? fn
            : (...args: unknown[]) =>
                  attempt(
                      () =>
                          new Promise<unknown>((resolve) => {
                              resolve(fn(...args))
                          })
                  )
    }
    return out as Lifted<T, S>
}
