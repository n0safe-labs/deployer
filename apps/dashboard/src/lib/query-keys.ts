/**
 * Query key conventions for queries that are NOT oRPC procedures (oRPC gives you
 * `orpc.<module>.<procedure>.queryOptions()` and `.key()` already; prefer those).
 *
 * Shape: `[scope, kind, ...params]`, general to specific, so `invalidateQueries({ queryKey:
 * queryKeys.scope('releases') })` refreshes every releases query, and a list key carries its
 * filters so each filter combination is cached on its own.
 */
export const queryKeys = {
    /** Everything under a scope: use for broad invalidation after a mutation. */
    scope: (scope: string) => [scope] as const,
    list: (scope: string, filters?: Readonly<Record<string, unknown>>) =>
        [scope, 'list', filters ?? {}] as const,
    detail: (scope: string, id: string) => [scope, 'detail', id] as const,
}
