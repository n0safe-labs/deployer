import { visibleEnvironments } from '../environments/environments'
import {
    ancestorChain,
    descendantGroups,
    groupById,
    serviceById,
    servicesBelow,
} from '../core/path'
import {
    constraintOf,
    excludingStep,
    formatMinutes,
    nameOfNode,
} from '../routing-policy/policy'
import { baselineChoices } from '../settings-previews/previews'
import { hasValue, resolveSetting } from '../settings-previews/settings'

import {
    PROVIDER_KINDS,
    type ProviderKind,
    type Availability,
    type Condition,
    type OptionSource,
    type ResolvedOption,
    type SchemaContext,
    type SchemaOption,
    type SettingSpec,
    type Subject,
} from './types'

import type { EnvKind, SettingValue, TreeState } from '../core/types'

/**
 * Evaluating the schema against the tree: is a setting editable here, which of its choices are
 * available, and is a value acceptable. Pure; the same tree, node and context always agree, which
 * is what lets the screens, the specs and (later) the platform apply the same rules.
 */

function sameValue(a: SettingValue, b: SettingValue): boolean {
    return JSON.stringify(a) === JSON.stringify(b)
}

/** Values of a key set on the nodes of a subject's scope. */
function valuesFor(
    state: TreeState,
    nodeId: string,
    subject: Subject
): SettingValue[] {
    if (subject.scope === 'self') {
        const resolved = resolveSetting(state, nodeId, subject.key)
        return resolved === null ? [] : [resolved.value]
    }
    const group = groupById(state, nodeId)
    const ids = new Set<string>()
    if (subject.scope === 'ancestors') {
        const chainOwner =
            group !== undefined ? nodeId : serviceById(state, nodeId)?.groupId
        if (chainOwner === undefined) return []
        for (const entry of ancestorChain(state, chainOwner))
            if (entry.id !== nodeId) ids.add(entry.id)
    } else if (group !== undefined) {
        for (const entry of descendantGroups(state, nodeId)) ids.add(entry.id)
        for (const entry of servicesBelow(state, nodeId)) ids.add(entry.id)
    }
    return state.settings
        .filter(
            (entry) =>
                entry.key === subject.key &&
                ids.has(entry.nodeId) &&
                hasValue(entry)
        )
        .map((entry) => entry.value)
}

export function evaluate(
    condition: Condition,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): boolean {
    if ('all' in condition)
        return condition.all.every((entry) =>
            evaluate(entry, state, nodeId, ctx)
        )
    if ('any' in condition)
        return condition.any.some((entry) =>
            evaluate(entry, state, nodeId, ctx)
        )
    if ('not' in condition) return !evaluate(condition.not, state, nodeId, ctx)
    switch (condition.op) {
        case 'set':
            return valuesFor(state, nodeId, condition).length > 0
        case 'unset':
            return valuesFor(state, nodeId, condition).length === 0
        case 'eq': {
            const target = condition.value
            return valuesFor(state, nodeId, condition).some((value) =>
                sameValue(value, target)
            )
        }
        case 'ne': {
            const target = condition.value
            const values = valuesFor(state, nodeId, condition)
            return (
                values.length === 0 ||
                values.every((value) => !sameValue(value, target))
            )
        }
        case 'in': {
            const allowed = condition.values
            return valuesFor(state, nodeId, condition).some(
                (value) => typeof value === 'string' && allowed.includes(value)
            )
        }
        case 'has-environment': {
            const visible = visibleEnvironments(state, nodeId)
            const kind = condition.kind
            return kind === undefined
                ? visible.length > 0
                : visible.some((entry) => entry.kind === kind)
        }
        case 'is-group':
            return (groupById(state, nodeId) !== undefined) === condition.value
        case 'has-provider':
            return ctx.providers[condition.provider].length > 0
    }
}

/** Whether a setting can be edited on this node, and if not, in words, why. */
export function availabilityOf(
    spec: SettingSpec,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): Availability {
    const isGroup = groupById(state, nodeId) !== undefined
    const applies = spec.appliesTo ?? ['group', 'service']
    if (!applies.includes(isGroup ? 'group' : 'service'))
        return { state: 'hidden' }
    if (
        spec.hideWhen !== undefined &&
        evaluate(spec.hideWhen, state, nodeId, ctx)
    )
        return { state: 'hidden' }
    const resolved = resolveSetting(state, nodeId, spec.key)
    if (resolved?.locked === true && spec.mode !== 'merge') {
        const by =
            resolved.enforcedBy === null
                ? 'a group above'
                : (groupById(state, resolved.enforcedBy)?.name ??
                  'a group above')
        return {
            state: 'disabled',
            because: 'enforced',
            reason: `${by} enforces this, so it cannot change here.`,
        }
    }
    if (
        spec.requires !== undefined &&
        !evaluate(spec.requires, state, nodeId, ctx)
    ) {
        return {
            state: 'disabled',
            because: 'requires',
            reason:
                spec.requiresReason ??
                'Something this depends on is not set up yet.',
        }
    }
    return { state: 'editable' }
}

function optionsFromSource(
    source: OptionSource,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): SchemaOption[] {
    switch (source.kind) {
        case 'static':
            return [...source.options]
        case 'provider':
            return [...ctx.providers[source.provider]]
        case 'preview-baselines':
            return baselineChoices(state, nodeId).map((choice) => ({
                value: choice.value,
                label: choice.label,
                hint: choice.description,
            }))
        case 'environment-kinds': {
            const kinds = [
                ...new Set(
                    visibleEnvironments(state, nodeId).map(
                        (entry) => entry.kind
                    )
                ),
            ]
            return kinds.map((kind) => ({
                value: kind,
                label: kind.charAt(0).toUpperCase() + kind.slice(1),
            }))
        }
        case 'environments':
            return visibleEnvironments(state, nodeId).map((entry) => ({
                value: entry.name,
                label: entry.name,
                hint: entry.kind,
            }))
        case 'regions':
            return [...ctx.regions]
        case 'owners':
            return [...ctx.owners]
        case 'roles':
            return [...ctx.roles]
    }
}

/** The universe of a select or multiselect: the source's options, each disabled by its own rule when it does not hold. No narrowing. */
export function baseOptionsOf(
    spec: SettingSpec,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): ResolvedOption[] {
    const control = spec.control
    if (control.type !== 'select' && control.type !== 'multiselect') return []
    return optionsFromSource(control.source, state, nodeId, ctx).map(
        (option) => {
            const rule = spec.optionRules?.find(
                (entry) => entry.value === option.value
            )
            const ok =
                rule === undefined ||
                evaluate(rule.availableWhen, state, nodeId, ctx)
            return {
                ...option,
                disabled: !ok,
                reason: ok ? null : rule.reason,
            }
        }
    )
}

/**
 * The choices of a select or multiselect for this node, each with whether it is available and why
 * not. Every group from the root down to the node may narrow them (`allow`), and a choice that
 * exists but is excluded is kept, disabled, with "<group> limits this to ...".
 */
export function optionsOf(
    spec: SettingSpec,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext,
    envKind: EnvKind | null = null
): ResolvedOption[] {
    const base = baseOptionsOf(spec, state, nodeId, ctx)
    const constraint = constraintOf(state, nodeId, spec.key, envKind)
    const narrowing = constraint.values
    if (narrowing === null) return base
    return base.map((option) => {
        if (option.disabled || narrowing.includes(option.value)) return option
        const step = constraint.steps.find(
            (entry) =>
                entry.allow.kind === 'values' &&
                !entry.allow.values.includes(option.value)
        )
        if (step?.allow.kind !== 'values') return option
        const kept = step.allow.values
        const names = base
            .filter((entry) => kept.includes(entry.value))
            .map((entry) => entry.label)
        return {
            ...option,
            disabled: true,
            reason: `${nameOfNode(state, step.nodeId)} limits this to ${names.length > 0 ? names.join(', ') : 'nothing'}.`,
        }
    })
}

/**
 * Providers a node may choose, read from the legacy `providers.allow.<kind>` lists: every group
 * above may restrict the list and the restrictions intersect. Kept for compatibility; new code
 * reads the allowed set (`allowedSet` in policy.ts), which treats these lists as an `allow` on the
 * key that consumes the provider. The node's own list narrows its own choice too, except when the
 * setting being edited IS that list.
 * @deprecated use `allowedSet` / `optionsOf`.
 */
export function allowedProviderIds(
    state: TreeState,
    nodeId: string,
    kind: ProviderKind,
    includeSelf: boolean
): readonly string[] | null {
    const owner =
        groupById(state, nodeId) !== undefined
            ? nodeId
            : serviceById(state, nodeId)?.groupId
    if (owner === undefined) return null
    const levels = ancestorChain(state, owner).map((entry) => entry.id)
    if (groupById(state, nodeId) === undefined) levels.push(nodeId)
    const scope = includeSelf ? levels : levels.filter((id) => id !== nodeId)
    let allowed: string[] | null = null
    for (const id of scope) {
        const entry = state.settings.find(
            (setting) =>
                setting.nodeId === id &&
                setting.key === `providers.allow.${kind}` &&
                setting.envKind === null
        )
        if (entry === undefined || !Array.isArray(entry.value)) continue
        const list: string[] = entry.value
        allowed =
            allowed === null
                ? [...list]
                : allowed.filter((value) => list.includes(value))
    }
    return allowed
}

// ── strict value checks ──────────────────────────────────────────────────────

const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
const FORMATS: Record<
    string,
    { test: (value: string) => boolean; message: string }
> = {
    domain: {
        test: (v) =>
            new RegExp(`^(?=.{1,253}$)(${LABEL}\\.)+[a-z]{2,}$`).test(v),
        message: 'Enter a domain such as example.com.',
    },
    hostname: {
        test: (v) => new RegExp(`^${LABEL}(\\.${LABEL})*$`).test(v),
        message: 'Enter a host name such as api.example.com.',
    },
    slug: {
        test: (v) =>
            /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v) && v.length <= 63,
        message: 'Use lowercase letters, digits and dashes.',
    },
    'env-name': {
        test: (v) =>
            /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v) && v.length <= 32,
        message:
            'Use lowercase letters, digits and dashes, up to 32 characters.',
    },
    email: {
        test: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        message: 'Enter an email address.',
    },
    cidr: {
        test: (v) => {
            const match =
                /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(
                    v
                )
            return (
                match !== null &&
                match.slice(1, 5).every((part) => Number(part) <= 255) &&
                Number(match[5]) <= 32
            )
        },
        message: 'Enter a range such as 10.0.0.0/24.',
    },
    'url-pattern': {
        test: (v) => /\{(number|branch)\}/.test(v) && /^[a-z0-9{}.-]+$/.test(v),
        message:
            'Use {number} or {branch} so every address is different, with lowercase letters, digits, dots and dashes.',
    },
    label: {
        test: (v) => v.length >= 1 && v.length <= 64,
        message: 'Use 1 to 64 characters.',
    },
    'env-var': {
        test: (v) => /^[A-Z][A-Z0-9_]*$/.test(v),
        message:
            'Use capital letters, digits and underscores, starting with a letter.',
    },
}

/** Why a value is not acceptable for this setting on this node, or null when it is. */
export function validateValue(
    spec: SettingSpec,
    value: SettingValue,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext
): string | null {
    const control = spec.control
    switch (control.type) {
        case 'toggle': {
            if (typeof value !== 'boolean') return 'This setting is on or off.'
            return policyProblem(spec, value, state, nodeId)
        }
        case 'select': {
            if (typeof value !== 'string')
                return 'Choose one of the listed values.'
            const options = optionsOf(spec, state, nodeId, ctx)
            if (options.length === 0) return noOptions(control.source)
            const option = options.find((entry) => entry.value === value)
            if (option === undefined) return 'Choose one of the listed values.'
            return option.disabled
                ? (option.reason ?? 'That choice is not available here.')
                : null
        }
        case 'multiselect': {
            if (!Array.isArray(value)) return 'Choose from the list.'
            if (control.max !== undefined && value.length > control.max)
                return `Choose at most ${String(control.max)}.`
            const options = optionsOf(spec, state, nodeId, ctx)
            if (options.length === 0 && value.length > 0)
                return noOptions(control.source)
            for (const item of value) {
                const option = options.find((entry) => entry.value === item)
                if (option === undefined)
                    return `"${item}" is not one of the choices.`
                if (option.disabled)
                    return option.reason ?? `"${item}" is not available here.`
            }
            return null
        }
        case 'number': {
            if (typeof value !== 'number' || !Number.isFinite(value))
                return 'Enter a number.'
            if (control.min !== undefined && value < control.min)
                return `Use ${String(control.min)} or more.`
            if (control.max !== undefined && value > control.max)
                return `Use ${String(control.max)} or less.`
            if (
                control.step !== undefined &&
                control.step > 0 &&
                Math.abs(
                    value / control.step - Math.round(value / control.step)
                ) > 1e-9
            )
                return `Use steps of ${String(control.step)}.`
            return policyProblem(spec, value, state, nodeId)
        }
        case 'duration': {
            if (typeof value !== 'string') return 'Choose a duration.'
            const match = /^(\d+)([mhd])$/.exec(value)
            if (match === null) return 'Use a number and a unit, such as 24h.'
            const unit = match[2] as 'm' | 'h' | 'd'
            if (!control.units.includes(unit))
                return `Use ${control.units.join(', ')}.`
            const amount = Number(match[1])
            if (amount < 1) return 'Use at least 1.'
            if (control.min !== undefined && amount < control.min)
                return `Use ${String(control.min)} or more.`
            if (control.max !== undefined && amount > control.max)
                return `Use ${String(control.max)} or less.`
            return policyProblem(spec, value, state, nodeId)
        }
        case 'text': {
            if (typeof value !== 'string' || value.trim() === '')
                return 'Enter a value.'
            if (
                control.maxLength !== undefined &&
                value.length > control.maxLength
            )
                return `Use at most ${String(control.maxLength)} characters.`
            const format = FORMATS[control.format]
            return format === undefined || format.test(value)
                ? null
                : format.message
        }
        case 'map': {
            if (typeof value !== 'object' || Array.isArray(value))
                return 'Enter names and values.'
            const entries = Object.entries(value)
            if (control.max !== undefined && entries.length > control.max)
                return `Use at most ${String(control.max)} entries.`
            const keyFormat = FORMATS[control.keyFormat]
            for (const [name, text] of entries) {
                if (keyFormat !== undefined && !keyFormat.test(name))
                    return `"${name}": ${keyFormat.message}`
                if (
                    control.valueKind === 'secret-ref' &&
                    !/^secret:[\w./-]+$/.test(text)
                )
                    return `"${name}" must refer to a secret, such as secret:stripe/key.`
                if (control.valueKind === 'text' && text.length > 4096)
                    return `"${name}" is too long.`
            }
            return null
        }
    }
}

/** Why a group's `allow` refuses a toggle, number or duration value, or null. Selects are checked through their options. */
function policyProblem(
    spec: SettingSpec,
    value: SettingValue,
    state: TreeState,
    nodeId: string
): string | null {
    const constraint = constraintOf(state, nodeId, spec.key)
    const step = excludingStep(constraint, spec, value)
    if (step === null) return null
    const by = nameOfNode(state, step.nodeId)
    if (step.allow.kind === 'values')
        return `${by} limits this to ${step.allow.values.join(', ')}.`
    const show = (amount: number) =>
        spec.control.type === 'duration'
            ? formatMinutes(amount)
            : String(amount)
    const { min, max } = step.allow
    if (min !== undefined && max !== undefined)
        return `${by} limits this to between ${show(min)} and ${show(max)}.`
    return min !== undefined
        ? `${by} limits this to ${show(min)} or more.`
        : `${by} limits this to ${show(max ?? 0)} or less.`
}

function noOptions(source: OptionSource): string {
    if (source.kind === 'provider') {
        const info = PROVIDER_KINDS.find(
            (entry) => entry.kind === source.provider
        )
        return `No ${info?.plural.toLowerCase() ?? 'provider'} connected yet. ${info?.connectHint ?? ''}`.trim()
    }
    if (source.kind === 'environment-kinds' || source.kind === 'environments')
        return 'Declare an environment first.'
    return 'There is nothing to choose from yet.'
}
