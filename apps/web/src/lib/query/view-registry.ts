import type { z } from 'zod'

type AnyListSchema = z.ZodObject<z.ZodRawShape>

/** A saved view is a named filter map, never a page (`wave-4/22 §3.4`). */
export interface SavedView {
    slug: string
    label: string
    /** The params behind the slug, e.g. `{ status: 'failed', from: '-7d' }`. */
    params: Record<string, string>
}

export const MAX_PINNED_VIEWS = 5

export interface ViewRegistry {
    list: readonly SavedView[]
    /** Slugs offered as chips above the table, in order. At most 5. */
    pinned: readonly string[]
}

export interface ResolvedView<S extends AnyListSchema> {
    view: SavedView
    /** Only the keys the list's schema accepts, coerced to their types. */
    params: Partial<z.infer<S>>
}

/**
 * One slug, one param set, for every user. Duplicate slugs keep the first;
 * pins that name no view are dropped; pins past the limit are dropped.
 */
export function defineViews(
    list: readonly SavedView[],
    pinned: readonly string[] = []
): ViewRegistry {
    const seen = new Set<string>()
    const views = list.filter((view) => {
        if (seen.has(view.slug)) return false
        seen.add(view.slug)
        return true
    })
    return {
        list: views,
        pinned: [...new Set(pinned)]
            .filter((slug) => seen.has(slug))
            .slice(0, MAX_PINNED_VIEWS),
    }
}

export function findView(
    registry: ViewRegistry,
    slug: string
): SavedView | undefined {
    return registry.list.find((view) => view.slug === slug)
}

/** `{ status: 'failed', from: '-7d' }` → `status=failed&from=-7d`. */
export function serializeViewParams(params: Record<string, string>): string {
    return new URLSearchParams(params).toString()
}

export function parseViewParams(search: string): Record<string, string> {
    return Object.fromEntries(new URLSearchParams(search))
}

const RELATIVE_UNITS: Record<string, number> = {
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
}

/**
 * `-7d`, `-24h`, `-2w` → an ISO instant, relative to `now`. A saved view pins
 * the *window*, not the moment it was authored: every reader of `?view=last-24h`
 * gets the last 24 hours (AUDIT F2 — a link that shows a different range per
 * browser is not shareable).
 *
 * Returns `null` for anything else, so the caller can keep an absolute value.
 */
export function relativeInstant(
    value: string,
    now: number = Date.now()
): string | null {
    const match = /^-(\d+)([hdw])$/.exec(value)
    if (match === null) return null
    const [, amount = '', unit = ''] = match
    const span = RELATIVE_UNITS[unit]
    if (span === undefined) return null
    return new Date(now - Number(amount) * span).toISOString()
}

/**
 * Resolve a `?view=` slug against the list's schema. Unknown slug, or a param
 * map the schema rejects, → `null` so the caller renders "view not found"
 * with the plain filters instead of an empty list.
 */
export function resolveView<S extends AnyListSchema>(
    registry: ViewRegistry,
    slug: string,
    schema: S
): ResolvedView<S> | null {
    const view = findView(registry, slug)
    if (!view) return null

    // `ZodRawShape` values are declared as the core `$ZodType`; the classic
    // `ZodType` (the one with `safeParse`) is the narrowed view of them.
    const shape = schema.shape as Record<string, z.ZodType>
    const next: Record<string, unknown> = {}
    for (const [key, raw] of Object.entries(view.params)) {
        const field = shape[key]
        if (!field) continue
        const direct = field.safeParse(raw)
        if (direct.success) {
            next[key] = direct.data
            continue
        }
        // A boolean facet (`attention=true`) arrives as a string from the URL.
        if (raw === 'true' || raw === 'false') {
            const boolean = field.safeParse(raw === 'true')
            if (boolean.success) next[key] = boolean.data
            continue
        }
        // A numeric extension (`minFailed=1`) arrives as a string from the URL.
        const numeric = field.safeParse(Number(raw))
        if (numeric.success) next[key] = numeric.data
    }

    const parsed = schema.partial().safeParse(next)
    if (!parsed.success) return null

    // Only the keys the view names. `partial()` still fills schema defaults,
    // and merging a default over the operator's current filter would silently
    // drop it (AUDIT F2).
    const params: Partial<z.infer<S>> = {}
    for (const key of Object.keys(next)) {
        Object.assign(params, {
            [key]: parsed.data[key],
        })
    }
    return { view, params }
}
