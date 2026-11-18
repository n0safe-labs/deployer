/**
 * Node detail tab ↔ `?tab=` mapping (wave-3 REWORK §2.2: three tabs, not five).
 *
 * `?tab=` stays a query param because the tabs share one node and one address;
 * the values are the single authority — `route.info.ts` builds its search enum
 * from `NODE_TABS` so the URL schema and the strip cannot drift.
 */
export const NODE_TABS = ['workloads', 'capacity', 'settings'] as const

export type NodeTab = (typeof NODE_TABS)[number]

export const DEFAULT_NODE_TAB: NodeTab = 'workloads'

/**
 * The four tabs wave 2 shipped, mapped onto their replacements so an old
 * bookmark lands on the panel that now holds the fact instead of a blank one.
 * `deployments` merged into workloads; `fleet` (Swarm resources) too;
 * `configuration` became settings.
 */
const LEGACY_TABS: Readonly<Record<string, NodeTab>> = {
    workloads: 'workloads',
    capacity: 'capacity',
    settings: 'settings',
    overview: 'workloads',
    deployments: 'workloads',
    fleet: 'workloads',
    configuration: 'settings',
}

export function isNodeTab(value: unknown): value is NodeTab {
    return NODE_TABS.some((tab) => tab === value)
}

/** Canonical tab for a raw `?tab=` value; unknown or absent falls back to workloads. */
export function nodeTabFrom(value: string | null | undefined): NodeTab {
    if (value === null || value === undefined) return DEFAULT_NODE_TAB
    return LEGACY_TABS[value] ?? DEFAULT_NODE_TAB
}
