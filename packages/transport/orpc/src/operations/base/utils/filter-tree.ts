/**
 * Filter-tree composition.
 *
 * Contract filters are `{ field: { operator, value } }` objects with optional
 * `_and`/`_or` nesting. These helpers compose or translate them WITHOUT
 * touching SQL: the repository builder (`listBuilder`) is still the only place
 * a filter becomes a query.
 *
 * The same helpers are used in two places:
 * - the BFF translates its narrow screen input into a service filter;
 * - a service adding its own scope (tenant/project/owner) to a caller's filter
 *   before calling a peer service.
 */

/** The logical shape every contract filter satisfies. */
export type FilterNode = {
    _and?: readonly object[]
    _or?: readonly object[]
}

/**
 * AND-compose filters.
 *
 * Later operands can only narrow the result: a caller's filter is never
 * replaced by the scope a service adds. `_and`-only operands are flattened so
 * repeated composition does not produce a deep artificial tree.
 */
export function mergeFilters<TFilter extends object>(
    ...filters: (TFilter | undefined | null)[]
): TFilter | undefined {
    const present = filters.filter(
        (filter): filter is TFilter =>
            filter != null && Object.keys(filter).length > 0
    )

    if (present.length === 0) return undefined
    if (present.length === 1) return present[0]

    const flattened = present.flatMap((filter) => {
        // A pure `_and` node is redundant once we are already inside an AND.
        const node = filter as { _and?: TFilter[] }
        return Object.keys(filter).length === 1 && node._and
            ? node._and
            : [filter]
    })

    return { _and: flattened } as TFilter
}

/** What a screen field may produce: one node, several ANDed nodes, or nothing. */
export type ScreenFilterResult<TServiceFilter> =
    TServiceFilter | TServiceFilter[] | undefined

/**
 * Translate a screen's own filter fields into a service filter.
 *
 * Only the fields the screen declares exist on `TScreen`, so a client cannot
 * send a service operator the screen does not expose. Adding a field to the
 * screen input without mapping it is harmless (it is ignored); mapping a field
 * the screen does not declare is a type error.
 */
export type ScreenFilterMapping<TScreen, TServiceFilter> = {
    [K in keyof TScreen]?: (
        value: NonNullable<TScreen[K]>
    ) => ScreenFilterResult<TServiceFilter>
}

export function mapScreenFilters<
    TScreen extends object,
    TServiceFilter extends object,
>(
    screenInput: TScreen,
    mapping: ScreenFilterMapping<TScreen, TServiceFilter>
): TServiceFilter | undefined {
    const nodes: TServiceFilter[] = []

    for (const [key, value] of Object.entries(screenInput)) {
        if (value === undefined) continue
        const translate = mapping[key as keyof TScreen]
        if (!translate) continue

        const result = translate(value as never)
        if (result === undefined) continue
        if (Array.isArray(result)) nodes.push(...result)
        else nodes.push(result)
    }

    return mergeFilters(...nodes)
}
