import z from 'zod/v4'

/**
 * Node detail tab ↔ `?tab=` mapping.
 *
 * The tab lives in the URL so a node view is linkable and the browser back
 * button walks the tabs a user visited. Anything outside the list (stale
 * bookmark, typo) falls back to Overview instead of rendering an empty panel.
 */
export const NODE_TABS = [
    'overview',
    'capacity',
    'deployments',
    'fleet',
    'configuration',
] as const

export type NodeTab = (typeof NODE_TABS)[number]

export const DEFAULT_NODE_TAB: NodeTab = 'overview'

export function isNodeTab(value: unknown): value is NodeTab {
    return NODE_TABS.some((tab) => tab === value)
}

/**
 * `history: 'push'` is set by the caller: nuqs defaults to `replace`, which
 * would make the back button skip every tab the user opened.
 */
export const nodeTabSchema = z.object({
    tab: z.enum(NODE_TABS).default(DEFAULT_NODE_TAB),
})
