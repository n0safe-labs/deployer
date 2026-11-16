import { Data, Effect, Ref } from 'effect'

/**
 * A dependency that does not exist yet.
 *
 * The orchestrator boots before the platform does, so anything it will only be
 * able to reach once Postgres (or auth) exists cannot be a constructor argument:
 * injecting it would make the boot authority depend on what it releases. The
 * injected value is therefore this handle. Until `install` is called, `get`
 * fails with a clear, typed reason — never `undefined`, never a silent no-op —
 * and the caller can decide to wait instead of crashing.
 */
export class ServiceNotReady extends Data.TaggedError('ServiceNotReady')<{
    readonly service: string
    readonly reason: string
}> {}

export type LateService<A> = {
    /** The implementation, or `ServiceNotReady` when it has not been installed. */
    readonly get: () => Effect.Effect<A, ServiceNotReady>
    /** Replace the default with the real implementation. Idempotent. */
    readonly install: (value: A) => Effect.Effect<void>
    readonly isInstalled: () => Effect.Effect<boolean>
}

/**
 * Build the placeholder. It is inert: no I/O, no retries, no hidden state beyond
 * the slot the real implementation lands in.
 */
export function makeLateService<A>(
    service: string,
    reason: string
): Effect.Effect<LateService<A>> {
    return Effect.map(
        Ref.make<{ readonly value: A } | null>(null),
        (slot) => ({
            get: () =>
                Effect.flatMap(Ref.get(slot), (current) =>
                    current === null
                        ? Effect.fail(new ServiceNotReady({ service, reason }))
                        : Effect.succeed(current.value)
                ),
            install: (value) => Ref.set(slot, { value }),
            isInstalled: () => Effect.map(Ref.get(slot), (s) => s !== null),
        })
    )
}
