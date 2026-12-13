import { KEYS, SECTIONS } from '../../core/catalog'
import { hasValue } from '../../settings-previews/settings'
import { formatValue } from '../provenance-chip'

import type {
    KeyDef,
    SectionId,
    SettingEntry,
    TreeState,
} from '../../core/types'

/** The overview ("Customised here") is not a catalog section; it is the default view. */
export const OVERVIEW = 'overview'

export type SectionParam = SectionId | typeof OVERVIEW

/** Sections that have their own tab on the group view, so the editor leaves them out. */
const OWN_TAB: ReadonlySet<SectionId> = new Set<SectionId>([
    'environments',
    'previews',
    'statusPage',
])

export const EDITOR_SECTIONS = SECTIONS.filter(
    (section) =>
        !OWN_TAB.has(section.id) &&
        KEYS.some((def) => def.section === section.id)
)

export const EDITOR_KEYS: readonly KeyDef[] = KEYS.filter(
    (def) => !OWN_TAB.has(def.section)
)

/** Shown as "Most changed" when nothing is customised yet. */
export const SUGGESTED_SECTIONS: readonly SectionId[] = [
    'ownership',
    'releases',
    'network',
]

export function parseSection(raw: string | null | undefined): SectionParam {
    if (raw === null || raw === undefined) return OVERVIEW
    return EDITOR_SECTIONS.some((section) => section.id === raw)
        ? (raw as SectionId)
        : OVERVIEW
}

export function sectionName(id: SectionId): string {
    return SECTIONS.find((section) => section.id === id)?.label ?? id
}

export function keysInSection(id: SectionId): KeyDef[] {
    return EDITOR_KEYS.filter((def) => def.section === id)
}

/**
 * Settings written on this node itself, for the sections this editor shows. `visible` (the keys the
 * schema shows on this node) drops values of settings that are hidden here.
 */
export function ownEntries(
    state: TreeState,
    nodeId: string,
    visible?: ReadonlySet<string>
): SettingEntry[] {
    // An entry that only narrows (`allow`) holds no value: it is not "set here".
    return state.settings.filter(
        (entry) =>
            entry.nodeId === nodeId &&
            hasValue(entry) &&
            EDITOR_KEYS.some((def) => def.key === entry.key) &&
            (visible === undefined || visible.has(entry.key))
    )
}

export interface SectionStat {
    id: SectionId
    label: string
    hint: string
    /** Distinct settings with a value set here. */
    setHere: number
    enforcedHere: boolean
}

export function sectionStats(
    state: TreeState,
    nodeId: string,
    visible?: ReadonlySet<string>
): SectionStat[] {
    const own = ownEntries(state, nodeId, visible)
    return EDITOR_SECTIONS.map((section) => {
        const keys = new Set(keysInSection(section.id).map((def) => def.key))
        const here = own.filter((entry) => keys.has(entry.key))
        return {
            id: section.id,
            label: section.label,
            hint: section.hint,
            setHere: new Set(here.map((entry) => entry.key)).size,
            enforcedHere: here.some((entry) => entry.enforced),
        }
    })
}

export function matchesQuery(def: KeyDef, needle: string): boolean {
    return (
        def.label.toLowerCase().includes(needle) ||
        def.hint.toLowerCase().includes(needle)
    )
}

export function matchesSpec(
    spec: { label: string; hint: string },
    needle: string
): boolean {
    return (
        spec.label.toLowerCase().includes(needle) ||
        spec.hint.toLowerCase().includes(needle)
    )
}

/** A value on one line, cut to `max` characters, for labels and chips. */
export function shortValue(
    value: Parameters<typeof formatValue>[0],
    max = 40
): string {
    const text = formatValue(value)
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
