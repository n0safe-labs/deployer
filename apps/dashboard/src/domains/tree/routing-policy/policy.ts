import { groupById, pathOfNode, serviceById } from '../core/path'
import { baseOptionsOf } from '../schema/availability'
import { BUNDLED_SCHEMA, specOf } from '../schema/default-schema'
import {
    entriesAt,
    hasValue,
    levelsOf,
    mergeValues,
} from '../settings-previews/settings'

import type { SchemaContext, SettingSpec } from '../schema/types'
import type { Allow, EnvKind, SettingValue, TreeState } from '../core/types'

/**
 * Narrowing: a group restricts WHICH CHOICES are available for itself and everything below it.
 * One mechanism for every select, multiselect, number and duration (a toggle is locked instead).
 *
 *   allowed set = universe ∩ every `allow` from the root down to the node, the node's own included.
 *
 * Restrictions only intersect, never replace and never widen. An environment-scoped `allow` is
 * intersected with the unscoped ones, so scoping can never escape a restriction. A value that falls
 * outside the allowed set is a violation, and a violation ALWAYS blocks deploys (no audit mode).
 *
 * Pure and deterministic: the same tree, schema context and node always give the same answer.
 * See docs/architecture/drafts/01-inheritance-and-narrowing.md.
 */

// ── legacy provider allow-lists ──────────────────────────────────────────────

/**
 * Before narrowing was general, `providers.allow.<kind>` were list settings. Each one is now read
 * as an `allow` on the key that consumes that provider kind. Entries are not migrated here: the
 * legacy keys keep working wherever they are stored.
 */
export const LEGACY_ALLOW_KEYS: Readonly<Record<string, string>> = {
    'providers.allow.dns': 'domains.dnsProvider',
    'providers.allow.registry': 'providers.registry',
    'providers.allow.git': 'providers.gitHost',
    'providers.allow.secrets': 'providers.secretManager',
    'providers.allow.notification': 'operations.alertChannel',
}

// ── types ────────────────────────────────────────────────────────────────────

export interface Range {
    min?: number
    max?: number
}

interface Step {
    nodeId: string
    allow: Allow
}

/** What the allows alone say (no universe): used to check stored values, which may be retired options. */
export interface Constraint {
    /** Intersection of every `values` allow, or null when none narrows by values. */
    values: string[] | null
    /** Intersection of every `range` allow, or null when none narrows by range. */
    range: Range | null
    /** The allows that took part, root first. */
    steps: Step[]
    /** The restrictions leave nothing. */
    empty: boolean
}

export interface AllowedSet {
    /** select, multiselect, toggle: universe ∩ allows (toggle values are 'true' and 'false'). Null for number and duration. */
    values: string[] | null
    /** number and duration (minutes): the effective range. Null when no level narrows it. */
    range: Range | null
    /** At least one level narrows this setting. */
    limited: boolean
    /** Limited, and nothing is left. */
    empty: boolean
    /** The groups whose allow took part, root first. */
    limitedBy: { nodeId: string; groupName: string }[]
    /** For each universe value that is excluded, the node whose allow excludes it first (root first). */
    excludedBy: Record<string, string>
}

export type PolicyStatus =
    'ok' | 'defaulted-by-policy' | 'needs-choice' | 'blocked' | 'violation'

export interface Effective {
    /** Effective value, after policy. Null when nothing is set or chosen. */
    value: SettingValue | null
    /** What the deciding layer holds before policy is applied. */
    storedValue: SettingValue | null
    status: PolicyStatus
    allowed: AllowedSet
    source: {
        kind: 'enforced' | 'set' | 'default' | 'policy' | 'none'
        nodeId: string | null
    }
}

export interface Violation {
    /** The group or service that holds the value. */
    nodeId: string
    nodeName: string
    key: string
    label: string
    /** Null when the value is unscoped. */
    envKind: EnvKind | null
    offending: string[]
    /** The group whose restriction causes it. */
    policyNodeId: string
    policyName: string
    message: string
}

export interface Rung {
    nodeId: string
    groupName: string
    value?: SettingValue
    enforced: boolean
    allow?: Allow
    status: 'winner' | 'overridden' | 'skipped' | 'narrowed'
}

// ── helpers ──────────────────────────────────────────────────────────────────

export function nameOfNode(state: TreeState, nodeId: string): string {
    return (
        groupById(state, nodeId)?.name ??
        serviceById(state, nodeId)?.name ??
        nodeId
    )
}

/** Minutes of a duration such as `90m`, `24h`, `7d`; null when it is not one. */
export function durationMinutes(value: string): number | null {
    const match = /^(\d+)([mhd])$/.exec(value)
    if (match === null) return null
    const unit = match[2]
    return Number(match[1]) * (unit === 'm' ? 1 : unit === 'h' ? 60 : 1440)
}

export function formatMinutes(minutes: number): string {
    if (minutes % 1440 === 0) return `${String(minutes / 1440)}d`
    if (minutes % 60 === 0) return `${String(minutes / 60)}h`
    return `${String(minutes)}m`
}

function intersectRange(a: Range | null, b: Range): Range {
    const mins = [a?.min, b.min].filter(
        (entry): entry is number => entry !== undefined
    )
    const maxs = [a?.max, b.max].filter(
        (entry): entry is number => entry !== undefined
    )
    const out: Range = {}
    if (mins.length > 0) out.min = Math.max(...mins)
    if (maxs.length > 0) out.max = Math.min(...maxs)
    return out
}

function rangeEmpty(range: Range): boolean {
    return (
        range.min !== undefined &&
        range.max !== undefined &&
        range.min > range.max
    )
}

function fold(steps: Step[]): Constraint {
    let values: string[] | null = null
    let range: Range | null = null
    for (const step of steps) {
        if (step.allow.kind === 'values') {
            const list = step.allow.values
            values =
                values === null
                    ? [...list]
                    : values.filter((entry) => list.includes(entry))
        } else {
            range = intersectRange(range, step.allow)
        }
    }
    return {
        values,
        range,
        steps,
        empty:
            (values !== null && values.length === 0) ||
            (range !== null && rangeEmpty(range)),
    }
}

/** The allows found at one level that apply when resolving for `envScope`. */
function allowsAt(
    state: TreeState,
    level: string,
    nodeId: string,
    key: string,
    envScope: EnvKind | null
): Allow[] {
    const out: Allow[] = []
    for (const entry of state.settings) {
        if (entry.nodeId !== level) continue
        if (entry.envKind !== null && entry.envKind !== envScope) continue
        if (
            entry.key === key &&
            entry.allow !== undefined &&
            entry.allow !== null
        )
            out.push(entry.allow)
        const list = entry.value as SettingValue | null | undefined
        if (!Array.isArray(list)) continue
        // A legacy list narrows its consumer key from its own level down...
        if (LEGACY_ALLOW_KEYS[entry.key] === key)
            out.push({ kind: 'values', values: [...list] })
        // ...and the list itself can only pick from what the levels ABOVE allow.
        else if (
            entry.key === key &&
            LEGACY_ALLOW_KEYS[key] !== undefined &&
            level !== nodeId
        )
            out.push({ kind: 'values', values: [...list] })
    }
    return out
}

/**
 * Every restriction on a key from the root down to the node (the node's own level included unless
 * `includeSelf` is false, which is how an editor learns what the levels ABOVE allow). Environment
 * scoping intersects: unscoped allows and the ones of `envScope` all apply.
 */
export function constraintOf(
    state: TreeState,
    nodeId: string,
    key: string,
    envScope: EnvKind | null = null,
    includeSelf = true
): Constraint {
    const levels = levelsOf(state, nodeId)
    const scope = includeSelf ? levels : levels.slice(0, -1)
    const steps: Step[] = []
    for (const level of scope)
        for (const allow of allowsAt(state, level, nodeId, key, envScope))
            steps.push({ nodeId: level, allow })
    return fold(steps)
}

/** The values of a value (toggle, select) as strings, or null when it has no such form. */
function asText(value: SettingValue): string | null {
    return typeof value === 'string' || typeof value === 'boolean'
        ? String(value)
        : null
}

/** The part of `value` that a constraint excludes (empty when it is permitted). */
function offendingOf(
    constraint: Constraint,
    spec: SettingSpec,
    value: SettingValue
): string[] {
    const control = spec.control
    switch (control.type) {
        case 'toggle':
        case 'select': {
            const text = asText(value)
            if (constraint.values === null || text === null) return []
            return constraint.values.includes(text) ? [] : [text]
        }
        case 'multiselect': {
            if (constraint.values === null || !Array.isArray(value)) return []
            const list = constraint.values
            return value.filter((item) => !list.includes(item))
        }
        case 'number': {
            if (constraint.range === null || typeof value !== 'number')
                return []
            return inRange(constraint.range, value) ? [] : [String(value)]
        }
        case 'duration': {
            if (constraint.range === null || typeof value !== 'string')
                return []
            const minutes = durationMinutes(value)
            return minutes === null || inRange(constraint.range, minutes)
                ? []
                : [value]
        }
        default:
            return []
    }
}

function inRange(range: Range, value: number): boolean {
    return (
        (range.min === undefined || value >= range.min) &&
        (range.max === undefined || value <= range.max)
    )
}

/** The first level (root first) whose allow alone excludes the value. */
export function excludingStep(
    constraint: Constraint,
    spec: SettingSpec,
    value: SettingValue
): { nodeId: string; allow: Allow } | null {
    for (const step of constraint.steps) {
        if (offendingOf(fold([step]), spec, value).length > 0) return step
    }
    return null
}

/** Whether the allows permit this value. */
export function permits(
    constraint: Constraint,
    spec: SettingSpec,
    value: SettingValue
): boolean {
    return offendingOf(constraint, spec, value).length === 0
}

function universeOf(
    spec: SettingSpec,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): string[] | null {
    const type = spec.control.type
    if (type === 'toggle') return ['true', 'false']
    if (type === 'select' || type === 'multiselect')
        return baseOptionsOf(spec, state, nodeId, ctx)
            .filter((option) => !option.disabled)
            .map((option) => option.value)
    return null
}

// ── allowed set ──────────────────────────────────────────────────────────────

/**
 * The allowed set for a setting on a node: the universe (options of the schema source, minus the
 * ones its own rules disable) intersected with every `allow` on the lineage, the node's own level
 * included. Pass `includeSelf: false` to get what the levels above allow (what an editor may offer).
 */
export function allowedSet(
    state: TreeState,
    nodeId: string,
    spec: SettingSpec,
    ctx: SchemaContext,
    envScope: EnvKind | null = null,
    options: { includeSelf?: boolean } = {}
): AllowedSet {
    const constraint = constraintOf(
        state,
        nodeId,
        spec.key,
        envScope,
        options.includeSelf ?? true
    )
    const universe = universeOf(spec, state, nodeId, ctx)
    const limitedBy = [
        ...new Map(
            constraint.steps.map((step) => [
                step.nodeId,
                {
                    nodeId: step.nodeId,
                    groupName: nameOfNode(state, step.nodeId),
                },
            ])
        ).values(),
    ]
    let values: string[] | null = null
    let range: Range | null = null
    const excludedBy: Record<string, string> = {}
    if (universe !== null) {
        const narrowing = constraint.values
        values =
            narrowing === null
                ? universe
                : universe.filter((entry) => narrowing.includes(entry))
        for (const entry of universe) {
            const step = constraint.steps.find(
                (candidate) =>
                    candidate.allow.kind === 'values' &&
                    !candidate.allow.values.includes(entry)
            )
            if (step !== undefined) excludedBy[entry] = step.nodeId
        }
    } else {
        range = constraint.range
    }
    const limited = constraint.steps.length > 0
    const empty =
        limited &&
        (universe !== null ? (values ?? []).length === 0 : constraint.empty)
    return { values, range, limited, empty, limitedBy, excludedBy }
}

// ── resolution ───────────────────────────────────────────────────────────────

interface ValueLayer {
    nodeId: string
    value: SettingValue
    enforced: boolean
}

function valueLayers(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null
): ValueLayer[] {
    const out: ValueLayer[] = []
    for (const level of levelsOf(state, nodeId)) {
        for (const entry of entriesAt(state, level, key, envKind))
            if (hasValue(entry))
                out.push({
                    nodeId: level,
                    value: entry.value,
                    enforced: entry.enforced,
                })
    }
    return out
}

interface Pick {
    winner: ValueLayer | null
    /** The winner is the node's own value and the policy excludes it. */
    violation: boolean
    skipped: ValueLayer[]
    enforcing: ValueLayer | undefined
}

/**
 * Steps 3 and 4 of the resolution: enforced-highest first, else nearest first; the first layer the
 * allowed set permits wins. A layer held by the node itself is never replaced silently: it stays
 * in effect and is reported. An inherited one that is excluded is skipped.
 */
function pick(
    layers: ValueLayer[],
    nodeId: string,
    spec: SettingSpec,
    constraint: Constraint
): Pick {
    const enforcing = layers.find((layer) => layer.enforced)
    const nearest = [...layers].reverse()
    const order =
        enforcing === undefined
            ? nearest
            : [enforcing, ...nearest.filter((layer) => layer !== enforcing)]
    const skipped: ValueLayer[] = []
    for (const layer of order) {
        if (permits(constraint, spec, layer.value))
            return { winner: layer, violation: false, skipped, enforcing }
        if (layer.nodeId === nodeId)
            return { winner: layer, violation: true, skipped, enforcing }
        skipped.push(layer)
    }
    return { winner: null, violation: false, skipped, enforcing }
}

/**
 * The value a setting has on a node, after policy. Order: enforced-highest, else nearest set, else
 * the spec default, else the sole allowed choice, else unset. A layer outside the allowed set is
 * skipped when inherited and kept (as a violation) when it is the node's own. Statuses:
 *
 *   ok                   a permitted value, or nothing set and nothing narrowing
 *   defaulted-by-policy  the policy replaced an excluded value: the default, or the sole allowed choice
 *   needs-choice         a policy narrows and nothing permitted is set: the person must choose
 *   blocked              the allowed set is empty
 *   violation            the node's own value is outside the allowed set (it still applies, deploys are refused)
 */
export function effectiveValue(
    state: TreeState,
    nodeId: string,
    spec: SettingSpec,
    ctx: SchemaContext,
    envKind: EnvKind | null = null
): Effective {
    const allowed = allowedSet(state, nodeId, spec, ctx, envKind)
    const constraint = constraintOf(state, nodeId, spec.key, envKind)
    const layers = valueLayers(state, nodeId, spec.key, envKind)
    const raw = layers.find((layer) => layer.enforced) ?? layers.at(-1)
    const storedValue = raw?.value ?? null
    if (allowed.empty)
        return {
            value: null,
            storedValue,
            status: 'blocked',
            allowed,
            source: { kind: 'none', nodeId: null },
        }

    if (spec.mode === 'merge' && layers.length > 0) {
        let merged: SettingValue | undefined
        for (const layer of layers) merged = mergeValues(merged, layer.value)
        const own = layers.find((layer) => layer.nodeId === nodeId)
        const violation =
            own !== undefined && !permits(constraint, spec, own.value)
        const last = layers.at(-1)
        return {
            value: merged ?? null,
            storedValue: merged ?? null,
            status: violation ? 'violation' : 'ok',
            allowed,
            source: {
                kind: layers.some((layer) => layer.enforced)
                    ? 'enforced'
                    : 'set',
                nodeId: last?.nodeId ?? null,
            },
        }
    }

    const chosen = pick(layers, nodeId, spec, constraint)
    if (chosen.winner !== null) {
        const kind = chosen.winner.enforced ? 'enforced' : 'set'
        return {
            value: chosen.winner.value,
            storedValue,
            status: chosen.violation ? 'violation' : 'ok',
            allowed,
            source: { kind, nodeId: chosen.winner.nodeId },
        }
    }
    const replaced = chosen.skipped.length > 0
    if (spec.default !== undefined && permits(constraint, spec, spec.default)) {
        return {
            value: spec.default,
            storedValue,
            status: replaced ? 'defaulted-by-policy' : 'ok',
            allowed,
            source: { kind: 'default', nodeId: null },
        }
    }
    const only = allowed.values?.length === 1 ? allowed.values[0] : undefined
    if (allowed.limited && only !== undefined) {
        const last = allowed.limitedBy.at(-1)
        const value: SettingValue =
            spec.control.type === 'toggle' ? only === 'true' : only
        return {
            value,
            storedValue,
            status: 'defaulted-by-policy',
            allowed,
            source: { kind: 'policy', nodeId: last?.nodeId ?? null },
        }
    }
    const needsChoice = allowed.limited || replaced
    return {
        value: null,
        storedValue,
        status: needsChoice ? 'needs-choice' : 'ok',
        allowed,
        source: { kind: 'none', nodeId: null },
    }
}

/** One choice in the per-row narrowing editor: whether the levels above still allow it, and why not. */
export interface NarrowingChoice {
    value: string
    label: string
    hint?: string
    available: boolean
    reason: string | null
}

/**
 * The options a group may keep in its `allow` for a select or multiselect: the schema's own
 * universe, with options the levels ABOVE excluded disabled and attributed to the group that
 * excluded them (`includeSelf: false`). Existing restrictions never widen.
 */
export function narrowingChoicesFor(
    state: TreeState,
    nodeId: string,
    spec: SettingSpec,
    ctx: SchemaContext,
    envKind: EnvKind | null = null
): NarrowingChoice[] {
    const base = baseOptionsOf(spec, state, nodeId, ctx)
    const parent = constraintOf(state, nodeId, spec.key, envKind, false)
    return base.map((option) => {
        if (parent.values === null || parent.values.includes(option.value)) {
            return {
                value: option.value,
                label: option.label,
                ...(option.hint === undefined ? {} : { hint: option.hint }),
                available: !option.disabled,
                reason: option.disabled ? (option.reason ?? null) : null,
            }
        }
        const step = parent.steps.find(
            (entry) =>
                entry.allow.kind === 'values' &&
                !entry.allow.values.includes(option.value)
        )
        const by =
            step === undefined
                ? 'A group above'
                : nameOfNode(state, step.nodeId)
        const keptValues =
            step !== undefined && step.allow.kind === 'values'
                ? step.allow.values
                : []
        const kept = base
            .filter((entry) => keptValues.includes(entry.value))
            .map((entry) => entry.label)
        return {
            value: option.value,
            label: option.label,
            ...(option.hint === undefined ? {} : { hint: option.hint }),
            available: false,
            reason: `${by} limits this to ${kept.length > 0 ? kept.join(', ') : 'nothing'}.`,
        }
    })
}

export interface RangeAllowView {
    /** The levels above this node allow (range intersection); null when they do not narrow by range. */
    parent: Range | null
    /** This node's own range allow, if one is stored for the scope. */
    own: Range | null
    /** The groups whose range allows shaped `parent`. */
    limitedBy: { nodeId: string; groupName: string }[]
    /** This node has a values allow instead, so a range editor is not offered. */
    valuesLimited: boolean
}

/** The range narrowing context for one node/key/scope (ancestor bounds + this node's own allow). */
export function rangeAllowFor(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): RangeAllowView {
    const parent = constraintOf(state, nodeId, key, envKind, false)
    const ownEntry = state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === key &&
            entry.envKind === envKind
    )
    const ownAllow = ownEntry?.allow ?? null
    return {
        parent: parent.range,
        own:
            ownAllow !== null && ownAllow.kind === 'range'
                ? {
                      ...(ownAllow.min === undefined
                          ? {}
                          : { min: ownAllow.min }),
                      ...(ownAllow.max === undefined
                          ? {}
                          : { max: ownAllow.max }),
                  }
                : null,
        limitedBy: [
            ...new Map(
                parent.steps
                    .filter((step) => step.allow.kind === 'range')
                    .map((step) => [
                        step.nodeId,
                        {
                            nodeId: step.nodeId,
                            groupName: nameOfNode(state, step.nodeId),
                        },
                    ])
            ).values(),
        ],
        valuesLimited: parent.values !== null,
    }
}

/** One allow in words, for the ladder, summary and tooltip. */
export function allowText(
    allow: Allow | null | undefined,
    spec?: SettingSpec
): string {
    if (allow === null || allow === undefined) return 'No limit'
    if (allow.kind === 'values') {
        if (allow.values.length === 0) return 'Nothing allowed'
        return allow.values.join(', ')
    }
    const show = (amount: number) =>
        spec?.control.type === 'duration'
            ? formatMinutes(amount)
            : String(amount)
    const { min, max } = allow
    if (min !== undefined && max !== undefined)
        return `${show(min)} to ${show(max)}`
    if (min !== undefined) return `${show(min)} or more`
    if (max !== undefined) return `${show(max)} or less`
    return 'No limit'
}

/** The stored allow at exactly this node, key and scope, if any. */
export function ownAllowOf(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): Allow | null {
    const entry = state.settings.find(
        (candidate) =>
            candidate.nodeId === nodeId &&
            candidate.key === key &&
            candidate.envKind === envKind
    )
    return entry?.allow ?? null
}

/** Rung statuses from the policy ladder, used by the settings ladder UI. */
export function narrowingRungsOf(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): Rung[] {
    return ladderOf(state, nodeId, key, envKind)
}

// ── the ladder ───────────────────────────────────────────────────────────────

/**
 * One rung per level, root to node, for every level that sets a value or narrows the key (levels
 * with nothing are left out so the screen can collapse them). Statuses: `winner` decided the
 * effective value (every contributing level of a merge key), `overridden` is valid but beaten,
 * `skipped` holds a value its policy excludes, `narrowed` only restricts. A rung that both holds a
 * value and narrows takes the status of its value; its `allow` is still listed.
 */
export function ladderOf(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): Rung[] {
    const spec = specOf(key)
    const layers = valueLayers(state, nodeId, key, envKind)
    const constraint = constraintOf(state, nodeId, key, envKind)
    const merge = spec?.mode === 'merge'
    const chosen =
        spec === undefined
            ? {
                  winner: layers.at(-1) ?? null,
                  violation: false,
                  skipped: [] as ValueLayer[],
                  enforcing: undefined,
              }
            : pick(layers, nodeId, spec, constraint)
    const rungs: Rung[] = []
    for (const level of levelsOf(state, nodeId)) {
        const layer = layers.find((entry) => entry.nodeId === level)
        const allows = allowsAt(state, level, nodeId, key, envKind)
        if (layer === undefined && allows.length === 0) continue
        const rung: Rung = {
            nodeId: level,
            groupName: nameOfNode(state, level),
            enforced: layer?.enforced ?? false,
            status: 'narrowed',
        }
        if (allows.length > 0) {
            const merged = fold(
                allows.map((allow) => ({ nodeId: level, allow }))
            )
            const values = merged.values
            rung.allow =
                values !== null
                    ? { kind: 'values', values }
                    : { kind: 'range', ...(merged.range ?? {}) }
        }
        if (layer !== undefined) {
            rung.value = layer.value
            if (chosen.skipped.includes(layer)) rung.status = 'skipped'
            else if (merge || chosen.winner === layer) rung.status = 'winner'
            else rung.status = 'overridden'
        }
        rungs.push(rung)
    }
    return rungs
}

// ── violations ───────────────────────────────────────────────────────────────

function scopesFor(
    state: TreeState,
    key: string,
    entryKind: EnvKind | null
): (EnvKind | null)[] {
    if (entryKind !== null) return [entryKind]
    const kinds = new Set<EnvKind>()
    for (const entry of state.settings) {
        if (entry.envKind === null) continue
        const narrows =
            (entry.key === key &&
                entry.allow !== undefined &&
                entry.allow !== null) ||
            (LEGACY_ALLOW_KEYS[entry.key] === key && Array.isArray(entry.value))
        if (narrows) kinds.add(entry.envKind)
    }
    return [null, ...kinds]
}

const quote = (items: string[]) => items.map((item) => `"${item}"`).join(', ')

/**
 * Every group or service whose OWN stored value lies outside what the levels from the root down to
 * it allow (its own allow included), with the group whose restriction causes it. Each one blocks
 * deploys. Ordered by (depth of the restricting group, path of the holder, key).
 */
export function violationsOf(
    state: TreeState,
    _ctx: SchemaContext,
    specs: readonly SettingSpec[] = BUNDLED_SCHEMA.specs
): Violation[] {
    const out: Violation[] = []
    for (const spec of specs) {
        for (const entry of state.settings) {
            if (entry.key !== spec.key || !hasValue(entry)) continue
            if (
                groupById(state, entry.nodeId) === undefined &&
                serviceById(state, entry.nodeId) === undefined
            )
                continue
            for (const scope of scopesFor(state, spec.key, entry.envKind)) {
                const constraint = constraintOf(
                    state,
                    entry.nodeId,
                    spec.key,
                    scope
                )
                const offending = offendingOf(constraint, spec, entry.value)
                if (offending.length === 0) continue
                const step = excludingStep(constraint, spec, entry.value)
                if (step === null) continue
                const nodeName = nameOfNode(state, entry.nodeId)
                const policyName = nameOfNode(state, step.nodeId)
                out.push({
                    nodeId: entry.nodeId,
                    nodeName,
                    key: spec.key,
                    label: spec.label,
                    envKind: scope,
                    offending,
                    policyNodeId: step.nodeId,
                    policyName,
                    message: `${nodeName} holds ${quote(offending)} for ${spec.label}, which ${policyName} does not allow.`,
                })
                break
            }
        }
    }
    const depth = (nodeId: string) => levelsOf(state, nodeId).length
    return out.sort(
        (a, b) =>
            depth(a.policyNodeId) - depth(b.policyNodeId) ||
            pathOfNode(state, a.nodeId).localeCompare(
                pathOfNode(state, b.nodeId)
            ) ||
            a.key.localeCompare(b.key)
    )
}

/**
 * Why a service cannot deploy: every violation held by the service or by a group above it. A
 * violation always blocks; there is no audit or grandfather mode. Empty means nothing blocks.
 */
export function blocksDeploy(
    state: TreeState,
    serviceId: string,
    ctx: SchemaContext,
    specs: readonly SettingSpec[] = BUNDLED_SCHEMA.specs
): string[] {
    const lineage = new Set(levelsOf(state, serviceId))
    return violationsOf(state, ctx, specs)
        .filter((violation) => lineage.has(violation.nodeId))
        .map((violation) => violation.message)
}
