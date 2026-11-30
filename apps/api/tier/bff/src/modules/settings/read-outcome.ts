import { Effect } from 'effect'

/**
 * Where a read failed, split by what the operator can do about it.
 *
 * ── WHY TWO LISTS AND NOT ONE ───────────────────────────────────────────────
 * "The service did not answer" is fixed by trying again. "This account may not read it" is
 * fixed by someone else. Folding both into one `notChecked` would tell a person without the
 * capability to retry, forever.
 */
export type ReadOutcomes<Name extends string> = {
    notChecked: Name[]
    denied: Name[]
}

export function newOutcomes<Name extends string>(): ReadOutcomes<Name> {
    return { notChecked: [], denied: [] }
}

/**
 * Is this the service saying "you may not"?
 *
 * The typed client raises an oRPC error: its `code` is `FORBIDDEN` and its `status` is 403.
 * Either is enough, so a transport that only keeps one still classifies. Anything else
 * (unreachable, timeout, a 500) is a failure to read, not a refusal.
 */
export function isForbidden(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as { code?: unknown; status?: unknown }
    return candidate.code === 'FORBIDDEN' || candidate.status === 403
}

/**
 * Read one source, or `null` when it fails, recording which kind of failure it was.
 *
 * The error channel becomes `never`, so a composer needs no error type; the REASON lands in
 * `outcomes`, which is what the payload's `notChecked` and `denied` are built from. A
 * failed source is `null`, never a default: an unreadable list and an empty list are
 * different facts.
 */
export function attempt<Name extends string, A, E, R>(
    outcomes: ReadOutcomes<Name>,
    name: Name,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            if (isForbidden(error)) outcomes.denied.push(name)
            else outcomes.notChecked.push(name)
            return Effect.succeed(null)
        },
        onSuccess: (value) => Effect.succeed(value),
    })
}
