import { z } from 'zod'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

/**
 * The pane grammar (`wave-3/39` P5): one secondary object, named in the URL.
 *
 * `?pane=<kind>:<id>` opens a second surface beside the primary one and
 * `?compare=<id>` names the object the primary compares against. Both are
 * typed here and written through nuqs — never through a second URL store — so
 * reload, Back and a pasted link keep the pair.
 */
export const PANE_KINDS = ['deployment', 'container', 'environment'] as const

export type PaneKind = (typeof PANE_KINDS)[number]

export interface PaneRef {
    kind: PaneKind
    /** The object id, verbatim. Empty ids are rejected. */
    id: string
}

export const paneQuerySchema = z.object({
    pane: z.string().default(''),
    compare: z.string().default(''),
})

export type PaneQuery = z.infer<typeof paneQuerySchema>

/** `<kind>:<id>` → `PaneRef`; an unknown kind or a missing half is null. */
export function parsePane(value: string | null | undefined): PaneRef | null {
    if (value === null || value === undefined || value === '') return null
    const at = value.indexOf(':')
    if (at <= 0 || at === value.length - 1) return null
    const kind = PANE_KINDS.find(
        (candidate) => candidate === value.slice(0, at)
    )
    if (kind === undefined) return null
    return { kind, id: value.slice(at + 1) }
}

/** Inverse of `parsePane`; the URL form is always `<kind>:<id>`. */
export function formatPane(ref: PaneRef): string {
    return `${ref.kind}:${ref.id}`
}

/** The URL-backed pane pair for a route that declares `pane` and `compare`. */
export function usePaneQuery() {
    const [params, setParams] = useSafeQueryParamStatesFromZod(
        paneQuerySchema,
        { history: 'push' }
    )

    return {
        /** The secondary object, or null when the surface is single-column. */
        pane: parsePane(params.pane),
        /** The object the primary compares with, or null for the page default. */
        compare: params.compare === '' ? null : params.compare,
        setPane: (next: PaneRef | null) => {
            setParams({ pane: next === null ? '' : formatPane(next) })
        },
        setCompare: (id: string | null) => {
            setParams({ compare: id ?? '' })
        },
    }
}
