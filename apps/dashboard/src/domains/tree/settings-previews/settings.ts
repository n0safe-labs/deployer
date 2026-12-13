import { keyDef } from '../core/catalog'
import { chainOfNode, groupById, serviceById } from '../core/path'

import type {
    EnvKind,
    KeyMode,
    SettingEntry,
    SettingValue,
    TreeState,
} from '../core/types'

/**
 * Resolving a setting for a node.
 *
 * Levels run from the root down to the node. For `override` and `default` keys the nearest level
 * wins, unless some level enforced the key: then the HIGHEST enforcing level wins and nothing
 * below can change it. `merge` keys add up root to leaf. At one level, a value scoped to an
 * environment kind beats the unscoped one when resolving for that kind.
 */

export interface Layer {
    nodeId: string
    value: SettingValue
    envKind: EnvKind | null
    enforced: boolean
}

export interface Resolved {
    key: string
    mode: KeyMode
    value: SettingValue
    /** The node whose entry decided the value (the last contributor for a merge). */
    fromNodeId: string
    /** An ancestor enforced it, so this node cannot change it. */
    locked: boolean
    enforcedBy: string | null
    /** Every layer that took part, root first. */
    layers: Layer[]
}

/** Node ids from the root down to the node itself (groups, then the service when it is one). */
export function levelsOf(state: TreeState, nodeId: string): string[] {
    const chain = chainOfNode(state, nodeId).map((entry) => entry.id)
    return serviceById(state, nodeId) !== undefined ? [...chain, nodeId] : chain
}

/** An entry may hold only a restriction (`allow`) and no value: such an entry never takes part in resolution. */
export function hasValue(
    entry: SettingEntry
): entry is SettingEntry & { value: SettingValue } {
    const value = entry.value as SettingValue | null | undefined
    return value !== undefined && value !== null
}

/** The entries WITH A VALUE at one level for this key: a value scoped to the kind beats the unscoped one. */
export function entriesAt(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null
): SettingEntry[] {
    const here = state.settings.filter(
        (entry) =>
            entry.nodeId === nodeId && entry.key === key && hasValue(entry)
    )
    const scoped =
        envKind === null
            ? []
            : here.filter((entry) => entry.envKind === envKind)
    const plain = here.filter((entry) => entry.envKind === null)
    return scoped.length > 0 ? scoped : plain
}

export function mergeValues(
    a: SettingValue | undefined,
    b: SettingValue
): SettingValue {
    if (Array.isArray(b)) {
        const base = Array.isArray(a) ? a : []
        return [...base, ...b.filter((item) => !base.includes(item))]
    }
    if (typeof b === 'object')
        return {
            ...(typeof a === 'object' && !Array.isArray(a) ? a : {}),
            ...b,
        }
    return b
}

export function resolveSetting(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): Resolved | null {
    const def = keyDef(key)
    if (def === undefined) return null
    const layers: Layer[] = []
    for (const level of levelsOf(state, nodeId)) {
        for (const entry of entriesAt(state, level, key, envKind)) {
            if (hasValue(entry))
                layers.push({
                    nodeId: level,
                    value: entry.value,
                    envKind: entry.envKind,
                    enforced: entry.enforced,
                })
        }
    }
    if (layers.length === 0) return null
    const self = nodeId
    const enforcing = layers.find((layer) => layer.enforced)
    const enforcedBy =
        enforcing !== undefined && enforcing.nodeId !== self
            ? enforcing.nodeId
            : null
    if (def.mode === 'merge') {
        let value: SettingValue | undefined
        for (const layer of layers) value = mergeValues(value, layer.value)
        const last = layers.at(-1)
        if (last === undefined || value === undefined) return null
        return {
            key,
            mode: def.mode,
            value,
            fromNodeId: last.nodeId,
            locked: enforcedBy !== null,
            enforcedBy,
            layers,
        }
    }
    const decisive = enforcing ?? layers.at(-1)
    if (decisive === undefined) return null
    return {
        key,
        mode: def.mode,
        value: decisive.value,
        fromNodeId: decisive.nodeId,
        locked: enforcedBy !== null,
        enforcedBy,
        layers,
    }
}

/** Every key with a value for this node, in catalog order. */
export function resolveAll(
    state: TreeState,
    nodeId: string,
    keys: readonly string[],
    envKind: EnvKind | null = null
): Resolved[] {
    return keys
        .map((key) => resolveSetting(state, nodeId, key, envKind))
        .filter((entry): entry is Resolved => entry !== null)
}

/** Structural equality for JSON values: key order does not matter. */
export function sameValue(a: SettingValue, b: SettingValue): boolean {
    if (a === b) return true
    if (typeof a !== typeof b) return false
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
            return false
        return a.every((item, index) =>
            sameValue(item, b[index] as SettingValue)
        )
    }
    if (typeof a === 'object') {
        const left = a as Record<string, unknown>
        const right = b as Record<string, unknown>
        const leftKeys = Object.keys(left)
        if (leftKeys.length !== Object.keys(right).length) return false
        return leftKeys.every(
            (key) =>
                Object.hasOwn(right, key) &&
                sameValue(left[key] as SettingValue, right[key] as SettingValue)
        )
    }
    return false
}

/**
 * Whether `next` still contains everything `inherited` set: a lower level may add, never remove.
 *
 * Compared by value, not reference: an enforced list of rows arrives as fresh objects on every
 * read, so `Array.includes` made it impossible to keep or edit.
 */
export function containsSettingValue(
    inherited: SettingValue,
    next: SettingValue
): boolean {
    if (Array.isArray(inherited)) {
        return (
            Array.isArray(next) &&
            inherited.every((item) =>
                next.some((candidate) => sameValue(item, candidate))
            )
        )
    }
    if (typeof inherited === 'object') {
        if (typeof next !== 'object' || Array.isArray(next)) return false
        return Object.entries(inherited).every(([key, value]) =>
            sameValue(value as SettingValue, next[key] as SettingValue)
        )
    }
    return inherited === next
}

const keepsValue = containsSettingValue

/** Why a write is refused, or null when it is allowed. */
export function validateWrite(
    state: TreeState,
    nodeId: string,
    key: string,
    value: SettingValue,
    envKind: EnvKind | null = null
): string | null {
    const def = keyDef(key)
    if (def === undefined) return 'Unknown setting.'
    if (
        groupById(state, nodeId) === undefined &&
        serviceById(state, nodeId) === undefined
    )
        return 'Unknown group or service.'
    if (
        def.type === 'choice' &&
        (typeof value !== 'string' || !(def.options ?? []).includes(value))
    )
        return 'Choose one of the listed values.'
    if (def.type === 'boolean' && typeof value !== 'boolean')
        return 'This setting is on or off.'
    if (def.type === 'string' && typeof value !== 'string') return 'Enter text.'
    const levels = levelsOf(state, nodeId)
    const above = levels.slice(0, -1)
    const locked = state.settings.find(
        (entry) =>
            entry.key === key &&
            entry.enforced &&
            above.includes(entry.nodeId) &&
            (entry.envKind === null || entry.envKind === envKind)
    )
    if (locked !== undefined) {
        const by = groupById(state, locked.nodeId)?.name ?? 'a group above'
        if (def.mode !== 'merge')
            return `${by} enforces this setting, so it cannot be changed here.`
        const inherited = resolveSetting(
            {
                ...state,
                settings: state.settings.filter((entry) =>
                    above.includes(entry.nodeId)
                ),
            },
            nodeId,
            key,
            envKind
        )
        if (inherited !== null && !keepsValue(inherited.value, value)) {
            return `${by} enforces this setting, so here you can add to it but not remove what it sets.`
        }
    }
    if (def.strictWhen !== undefined && value !== def.strictWhen) {
        const inherited = resolveSetting(
            {
                ...state,
                settings: state.settings.filter((entry) =>
                    above.includes(entry.nodeId)
                ),
            },
            nodeId,
            key,
            envKind
        )
        if (inherited !== null && inherited.value === def.strictWhen)
            return 'A group above sets this to the stricter value, so it can only be tightened here.'
    }
    return null
}
