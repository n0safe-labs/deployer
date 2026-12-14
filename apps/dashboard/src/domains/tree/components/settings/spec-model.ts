import { availabilityOf } from '../../schema/availability'
import {
    levelsOf,
    resolveSetting,
    sameValue,
} from '../../settings-previews/settings'
import {
    ENV_KINDS,
    type EnvKind,
    type SettingValue,
    type TreeState,
} from '../../core/types'
import { formatValue } from '../provenance-chip'

import { EDITOR_KEYS } from './sections'

import type {
    Availability,
    Control,
    SchemaContext,
    SchemaOption,
    SettingSpec,
    SettingsSchema,
} from '../../schema/types'

/**
 * What the editor needs to know about a spec that the schema does not say by itself: which specs
 * the editor shows, how a value reads in words, and which kinds of environment differ.
 */

/** The specs the editor can show, in catalogue order. A catalogue key the schema has no spec for is left out. */
export function editorSpecs(schema: SettingsSchema): SettingSpec[] {
    const out: SettingSpec[] = []
    for (const def of EDITOR_KEYS) {
        const found = schema.specs.find((entry) => entry.key === def.key)
        if (found !== undefined) out.push(found)
    }
    return out
}

/** Availability of every spec that is not hidden on this node. */
export function availabilityMap(
    specs: readonly SettingSpec[],
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): Map<string, Availability> {
    const map = new Map<string, Availability>()
    for (const spec of specs) {
        const availability = availabilityOf(spec, state, nodeId, ctx)
        if (availability.state !== 'hidden') map.set(spec.key, availability)
    }
    return map
}

/** Every choice a control could ever offer on any node, to name a value that is no longer offered. */
function knownOptions(
    control: Control,
    ctx: SchemaContext
): readonly SchemaOption[] {
    if (control.type !== 'select' && control.type !== 'multiselect') return []
    const source = control.source
    switch (source.kind) {
        case 'static':
            return source.options
        case 'provider':
            return ctx.providers[source.provider]
        case 'regions':
            return ctx.regions
        case 'owners':
            return ctx.owners
        case 'roles':
            return ctx.roles
        default:
            return []
    }
}

export function optionLabel(
    spec: SettingSpec,
    ctx: SchemaContext,
    options: readonly SchemaOption[],
    value: string
): string {
    return (
        options.find((entry) => entry.value === value)?.label ??
        knownOptions(spec.control, ctx).find((entry) => entry.value === value)
            ?.label ??
        value
    )
}

const UNIT_WORDS = {
    m: ['minute', 'minutes'],
    h: ['hour', 'hours'],
    d: ['day', 'days'],
} as const

export function unitWord(unit: 'm' | 'h' | 'd', amount: number): string {
    return UNIT_WORDS[unit][amount === 1 ? 0 : 1]
}

/** A value as the person reads it: the option's name, the toggle's own words, the unit. */
export function describeValue(
    spec: SettingSpec,
    value: SettingValue | undefined,
    ctx: SchemaContext,
    options: readonly SchemaOption[] = []
): string {
    if (value === undefined) return 'Not set'
    const control = spec.control
    switch (control.type) {
        case 'toggle':
            if (typeof value === 'boolean')
                return value
                    ? (control.onLabel ?? 'On')
                    : (control.offLabel ?? 'Off')
            break
        case 'select':
            if (typeof value === 'string')
                return optionLabel(spec, ctx, options, value)
            break
        case 'multiselect':
            if (Array.isArray(value))
                return value.length === 0
                    ? 'None'
                    : value
                          .map((item) => optionLabel(spec, ctx, options, item))
                          .join(', ')
            break
        case 'number':
            if (typeof value === 'number')
                return control.unit === undefined
                    ? String(value)
                    : `${String(value)} ${control.unit}`
            break
        case 'duration': {
            const match =
                typeof value === 'string' ? /^(\d+)([mhd])$/.exec(value) : null
            if (match?.[1] !== undefined && match[2] !== undefined) {
                const amount = Number(match[1])
                return `${String(amount)} ${unitWord(match[2] as 'm' | 'h' | 'd', amount)}`
            }
            break
        }
        default:
            break
    }
    return formatValue(value)
}

export function short(text: string, max = 40): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * Kinds of environment whose value here differs from the "everywhere" value, with that value. This
 * is what the strip of kind glyphs on a collapsed row shows, even while the lens is "Everywhere".
 */
export function differingKinds(
    state: TreeState,
    nodeId: string,
    key: string
): { kind: EnvKind; value: SettingValue }[] {
    const base = resolveSetting(state, nodeId, key, null)
    const out: { kind: EnvKind; value: SettingValue }[] = []
    for (const kind of ENV_KINDS) {
        const scoped = resolveSetting(state, nodeId, key, kind)
        if (
            scoped !== null &&
            (base === null || !sameValue(scoped.value, base.value))
        )
            out.push({ kind, value: scoped.value })
    }
    return out
}

/** Columns of the compare matrix: kinds this node sees, plus any kind that already has a scoped value here or above. */
export function matrixKinds(
    state: TreeState,
    nodeId: string,
    visible: readonly EnvKind[],
    specs: readonly SettingSpec[]
): EnvKind[] {
    const keys = new Set(specs.map((spec) => spec.key))
    const levels = new Set(levelsOf(state, nodeId))
    const scoped = new Set<EnvKind>()
    for (const entry of state.settings) {
        if (
            entry.envKind !== null &&
            keys.has(entry.key) &&
            levels.has(entry.nodeId)
        )
            scoped.add(entry.envKind)
    }
    return ENV_KINDS.filter(
        (kind) => visible.includes(kind) || scoped.has(kind)
    )
}
