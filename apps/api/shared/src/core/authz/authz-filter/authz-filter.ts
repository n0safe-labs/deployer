import { and, inArray, notInArray, type SQL } from 'drizzle-orm'
import { Context, Effect, Stream } from 'effect'

import type { Actor, Permission } from '@deployer/auth/authz'
import type { PermissionStore } from '@deployer/auth/permissions'

/**
 * The pushed-down access filter for lists, counts and streams (`SEC-058`).
 *
 * A list, its count and its stream must be narrowed by the SAME predicate, in SQL: filtering a page in memory gives a
 * wrong total and leaks the ids the caller may not see. This is that predicate, expressed once.
 *
 * What it decides from:
 * - a PLATFORM capability for the permission means every row is visible (no `WHERE` added);
 * - otherwise the caller supplies the scope ids the owning service says this actor may read (its own membership data —
 *   this package never reads another service's tables) and those become `column IN (…)`;
 * - deny scope ids are subtracted as `NOT IN`, and a deny always wins, mirroring `decide`.
 *
 * Fail-closed: no candidates with no platform grant is `none`, never an unfiltered query.
 */
export type AccessFilter =
    | { readonly kind: 'all' }
    | { readonly kind: 'none' }
    | { readonly kind: 'sql'; readonly where: SQL }

export type FilterRequest = {
    readonly actor: Actor
    readonly permission: Permission
    /** The column compared with the scope ids: the row's own id, or its owning scope's FK (`project_id`). */
    readonly column: SQL
    /** Scope ids the owning service says the actor may read, from its own membership data. */
    readonly candidates: readonly string[]
    /** Scope ids with an explicit deny: subtracted after the allow set, never overridden by it. */
    readonly denied?: readonly string[]
}

/** The predicate alone: the one place a list, its count and its stream agree. */
export function filterOf(
    platformPermissions: readonly string[],
    request: Omit<FilterRequest, 'actor'>
): AccessFilter {
    if (platformPermissions.includes(request.permission)) return { kind: 'all' }

    const allow = [...new Set(request.candidates)]
    if (allow.length === 0) return { kind: 'none' }

    const denied = [...new Set(request.denied ?? [])]
    const includes = inArray(request.column, allow)
    if (denied.length === 0) return { kind: 'sql', where: includes }

    // `NOT IN` with a NULL column excludes the row, which is the fail-closed direction; a deny is never overridden.
    const where = and(includes, notInArray(request.column, denied))
    if (where === undefined) throw new Error('[authz] empty deny predicate')
    return { kind: 'sql', where }
}

export type AuthzFilterShape = {
    /** Decide the filter for one list/count/stream. One capability read, no database call. */
    readonly filter: (request: FilterRequest) => Effect.Effect<AccessFilter>
    /**
     * Re-validate a stream while it runs: the check runs every `intervalMs` (60 s by default, as the design allows) and
     * the stream CLOSES when access is lost. The initial authorization is the procedure's `accessRequired`.
     */
    readonly revalidating: <A, E, R>(
        source: Stream.Stream<A, E, R>,
        check: () => Effect.Effect<boolean, never, R>,
        intervalMs?: number
    ) => Stream.Stream<A, E, R>
}

const REVALIDATE_INTERVAL_MS = 60_000

export class AuthzFilter extends Context.Service<
    AuthzFilter,
    AuthzFilterShape
>()('authz/AuthzFilter') {
    static readonly live = class AuthzFilterImpl implements AuthzFilterShape {
        constructor(private readonly store: PermissionStore) {}

        filter(request: FilterRequest): Effect.Effect<AccessFilter> {
            return this.store
                .capabilities(request.actor, {
                    kind: 'platform',
                })
                .pipe(
                    Effect.orDie,
                    Effect.map((capabilities) =>
                        filterOf(capabilities.permissions, request)
                    )
                )
        }

        revalidating<A, E, R>(
            source: Stream.Stream<A, E, R>,
            check: () => Effect.Effect<boolean, never, R>,
            intervalMs: number = REVALIDATE_INTERVAL_MS
        ): Stream.Stream<A, E, R> {
            return Stream.interruptWhen(
                source,
                Effect.gen(function* () {
                    for (;;) {
                        yield* Effect.sleep(intervalMs)
                        if (!(yield* check())) return
                    }
                })
            )
        }
    }
}
