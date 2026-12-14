import { BUNDLED_PAGES } from '../../../schema/default-schema'

import type {
    Availability,
    SettingSpec,
    SettingsPage,
    SettingsSchema,
} from '../../../schema/types'

/**
 * The pages of the settings screen. The platform serves them with the settings
 * (`SettingsSchema.pages`); the bundled copy is the fallback. A page is a short, task-shaped list of
 * settings. A page with nothing to show on this node disappears, so a service sees about five.
 */

/** The first page: what is customised here, what is locked above, what is unavailable. */
export const OVERVIEW_PAGE = 'overview'

export interface VisiblePage {
    id: string
    label: string
    description: string
    /** The settings shown on this node, in the page's order. */
    specs: SettingSpec[]
}

/** The pages this node shows: filtered by the kind of node and by what the schema hides on it. */
export function pagesFor(
    schema: SettingsSchema,
    isGroup: boolean,
    specs: readonly SettingSpec[],
    availability: ReadonlyMap<string, Availability>
): VisiblePage[] {
    const pages: readonly SettingsPage[] = schema.pages ?? BUNDLED_PAGES
    const kind = isGroup ? 'group' : 'service'
    const byKey = new Map(specs.map((spec) => [spec.key, spec]))
    const out: VisiblePage[] = []
    for (const page of pages) {
        if (page.appliesTo !== undefined && !page.appliesTo.includes(kind))
            continue
        const shown: SettingSpec[] = []
        for (const key of page.keys) {
            const spec = byKey.get(key)
            if (spec !== undefined && availability.has(key)) shown.push(spec)
        }
        if (shown.length > 0)
            out.push({
                id: page.id,
                label: page.label,
                description: page.description,
                specs: shown,
            })
    }
    return out
}

/**
 * The page named by `?section=`. It is a page id; an old link that names a catalogue section
 * ("ownership") lands on the page that holds a setting of that section. Anything else is the overview.
 */
export function parsePage(
    raw: string | null | undefined,
    pages: readonly VisiblePage[]
): string {
    if (raw === null || raw === undefined || raw === OVERVIEW_PAGE)
        return OVERVIEW_PAGE
    if (pages.some((page) => page.id === raw)) return raw
    return (
        pages.find((page) => page.specs.some((spec) => spec.section === raw))
            ?.id ?? OVERVIEW_PAGE
    )
}

/** The page that holds a setting, to jump to it from the overview or from search. */
export function pageOf(
    pages: readonly VisiblePage[],
    key: string
): VisiblePage | undefined {
    return pages.find((page) => page.specs.some((spec) => spec.key === key))
}

/** The page before or after `current` in tab order (the overview first), or null at the ends. */
export function neighbourPage(
    pages: readonly VisiblePage[],
    current: string,
    step: 1 | -1
): string | null {
    const order = [OVERVIEW_PAGE, ...pages.map((page) => page.id)]
    const index = order.indexOf(current)
    if (index === -1) return null
    return order[index + step] ?? null
}
