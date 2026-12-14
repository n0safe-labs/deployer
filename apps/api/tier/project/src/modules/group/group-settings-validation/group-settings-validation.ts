import type { CapabilityFacts } from '@deployer/capabilities'
import { validateSettings } from '@deployer/capabilities'
import {
    SETTING_SPEC_BY_KEY,
    SETTING_SPECS,
} from '@deployer/contracts-entities'
import type {
    SettingConditionView,
    SettingControlView,
} from '@deployer/project-contracts'

import {
    RELEASE_APPROVALS_KEY,
    RELEASE_APPROVERS_KEY,
    RELEASE_FREEZE_WINDOWS_KEY,
    approvalsSettingProblem,
    approversSettingProblem,
    parseFreezeWindowsSetting,
} from '../releases-settings/releases-settings'
import { SETTINGS_SCHEMA } from '../settings-schema/settings-schema.data'

/**
 * The declared keys a GROUP may set (`20f-settings-audit.md` D1).
 *
 * `group_settings` accepts any text key, so a typo or a service-only key was written happily and
 * every descendant service then reported it as `unknown-key`. The group registry is the authority:
 * a key outside this set is refused at the write, with the same message wherever it came from
 * (`setSetting` or a whole-tree `apply`).
 */
export const GROUP_SETTING_KEYS: ReadonlySet<string> = new Set(
    SETTINGS_SCHEMA.specs.map((spec) => spec.key)
)

/**
 * Every key a GROUP may set: its own sections, plus every service setting.
 *
 * A group setting is a default for the services below it (`20e`), so refusing
 * `runtime.replicas` here would contradict the flow-down model. The service registry is the
 * authority on those keys; this union is what stops a typo while allowing a real default.
 */
export function isGroupSettableKey(key: string): boolean {
    return GROUP_SETTING_KEYS.has(key) || SETTING_SPEC_BY_KEY.has(key)
}

export type GroupSettingRowInput = {
    readonly groupId: string
    readonly key: string
    readonly envKind: string | null
}

/** Every problem with a set of rows: an undeclared key, or the same scope written twice. */
export function validateGroupSettingRows(
    rows: readonly GroupSettingRowInput[]
): readonly string[] {
    const problems: string[] = []
    const seen = new Set<string>()

    for (const row of rows) {
        if (!isGroupSettableKey(row.key)) {
            problems.push(
                `'${row.key}' is not a group setting. Choose one of the declared keys.`
            )
            continue
        }
        const scope = `${row.groupId}|${row.key}|${row.envKind ?? '*'}`
        if (seen.has(scope)) {
            problems.push(
                `'${row.key}' is set twice for the same group and environment.`
            )
        }
        seen.add(scope)
    }

    return problems
}

// ─── value validation ───────────────────────────────────────────────────────
//
// The row check above proves the KEY is declared. It says nothing about the VALUE: a group could
// store `runtime.replicas: "many"`, `domains.domain: {}` or `runtime.health.timeoutSeconds: 30`
// beside an interval of 30, and every descendant service then inherited it. A group setting is a
// default, so it must satisfy the same control and cross-field rules a service does — with the
// capability facts a group cannot know neutralised (a default is not refused for a runner it may
// not end up on).

const GROUP_FACTS: CapabilityFacts = {
    runner: 'swarm',
    builder: 'dockerfile',
    stack: null,
    primitive: 'webapp',
    environmentKind: 'custom',
    swarm: true,
    tls: false,
    traefikVersion: '',
    nodeCount: 0,
    providers: [],
    requesterRole: null,
    soleMember: false,
}

const TEXT_FORMATS: Record<
    Extract<SettingControlView, { type: 'text' }>['format'] | 'env-var',
    RegExp
> = {
    domain: /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i,
    hostname:
        /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i,
    'url-pattern': /^(https?:\/\/|\/)[^\s]+$/i,
    cidr: /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?$/,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'env-name': /^[A-Za-z_][A-Za-z0-9_]*$/,
    'env-var': /^[A-Za-z_][A-Za-z0-9_]*$/,
    label: /^[a-z0-9](?:[-a-z0-9.]{0,61}[a-z0-9])?$/,
    text: /^[\s\S]*$/,
}

/** `true`/`false` when every term is declared here; `null` when the rule needs lineage or providers. */
function evaluateCondition(
    condition: SettingConditionView,
    values: Readonly<Record<string, unknown>>
): boolean | null {
    if ('all' in condition) {
        const results = condition.all.map((entry) =>
            evaluateCondition(entry, values)
        )
        if (results.includes(false)) return false
        return results.includes(null) ? null : true
    }
    if ('any' in condition) {
        const results = condition.any.map((entry) =>
            evaluateCondition(entry, values)
        )
        if (results.includes(true)) return true
        return results.includes(null) ? null : false
    }
    if ('not' in condition) {
        const inner = evaluateCondition(condition.not, values)
        return inner === null ? null : !inner
    }
    if (
        condition.op === 'has-environment' ||
        condition.op === 'has-provider' ||
        condition.op === 'is-group'
    ) {
        return null
    }
    if (condition.scope !== 'self') return null

    const value = values[condition.key]
    switch (condition.op) {
        case 'set':
            return Object.hasOwn(values, condition.key)
        case 'unset':
            return !Object.hasOwn(values, condition.key)
        case 'eq':
            return sameConditionValue(value, condition.value)
        case 'ne':
            return !sameConditionValue(value, condition.value)
        case 'in':
            return typeof value === 'string' && condition.values.includes(value)
    }
}

function sameConditionValue(
    left: unknown,
    right: string | number | boolean | string[] | Record<string, string>
): boolean {
    if (Array.isArray(right)) {
        return (
            Array.isArray(left) &&
            left.length === right.length &&
            left.every((entry, index) => entry === right[index])
        )
    }
    if (typeof right !== 'object') return left === right
    if (left === null || typeof left !== 'object' || Array.isArray(left)) {
        return false
    }
    const entries = Object.entries(right)
    return (
        entries.length === Object.keys(left).length &&
        entries.every(
            ([key, value]) => (left as Record<string, unknown>)[key] === value
        )
    )
}

function controlProblems(
    spec: {
        readonly key: string
        readonly control: SettingControlView
    },
    value: unknown
): string[] {
    const control = spec.control
    switch (control.type) {
        case 'toggle':
            return typeof value === 'boolean'
                ? []
                : [`'${spec.key}' must be true or false.`]
        case 'number':
        case 'duration': {
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                return [`'${spec.key}' must be a number.`]
            }
            if (control.min !== undefined && value < control.min) {
                return [
                    `'${spec.key}' must be at least ${String(control.min)}.`,
                ]
            }
            if (control.max !== undefined && value > control.max) {
                return [`'${spec.key}' must be at most ${String(control.max)}.`]
            }
            return []
        }
        case 'text': {
            if (typeof value !== 'string') {
                return [`'${spec.key}' must be text.`]
            }
            if (
                control.maxLength !== undefined &&
                value.length > control.maxLength
            ) {
                return [
                    `'${spec.key}' must be at most ${String(control.maxLength)} characters.`,
                ]
            }
            return TEXT_FORMATS[control.format].test(value)
                ? []
                : [`'${spec.key}' is not a valid ${control.format}.`]
        }
        case 'select': {
            if (typeof value !== 'string') {
                return [`'${spec.key}' must be one of its options.`]
            }
            if (control.source.kind !== 'static') return []
            return control.source.options.some(
                (option) => option.value === value
            )
                ? []
                : [
                      `'${spec.key}' must be one of: ${control.source.options
                          .map((option) => option.value)
                          .join(', ')}.`,
                  ]
        }
        case 'multiselect': {
            if (
                !Array.isArray(value) ||
                !value.every((entry) => typeof entry === 'string')
            ) {
                return [`'${spec.key}' must be a list of choices.`]
            }
            if (control.max !== undefined && value.length > control.max) {
                return [
                    `'${spec.key}' accepts at most ${String(control.max)} choices.`,
                ]
            }
            if (control.source.kind !== 'static') return []
            const allowed = new Set(
                control.source.options.map((option) => option.value)
            )
            const unknown = value.find((entry) => !allowed.has(entry))
            return unknown === undefined
                ? []
                : [`'${spec.key}': '${unknown}' is not an option.`]
        }
        case 'map': {
            if (
                value === null ||
                typeof value !== 'object' ||
                Array.isArray(value)
            ) {
                return [`'${spec.key}' must be a key/value map.`]
            }
            const entries = Object.entries(value as Record<string, unknown>)
            if (control.max !== undefined && entries.length > control.max) {
                return [
                    `'${spec.key}' accepts at most ${String(control.max)} entries.`,
                ]
            }
            for (const [key, entry] of entries) {
                if (!TEXT_FORMATS[control.keyFormat].test(key)) {
                    return [`'${spec.key}': '${key}' is not a valid key.`]
                }
                if (typeof entry !== 'string') {
                    return [`'${spec.key}.${key}' must be text.`]
                }
            }
            return []
        }
    }
}

/**
 * Every value problem in a proposed group patch. Group-schema keys use their control; keys that
 * belong to the service registry use the same `validateSettings` the service write uses (type,
 * checks and per-key rules), with capability-dependent refusals neutralised.
 */
export function validateGroupSettingValues(
    values: Readonly<Record<string, unknown>>
): readonly string[] {
    const problems: string[] = []
    const groupSpecs = new Map(
        SETTINGS_SCHEMA.specs.map((spec) => [spec.key, spec])
    )

    for (const [key, value] of Object.entries(values)) {
        const groupSpec = groupSpecs.get(key)
        if (groupSpec !== undefined) {
            problems.push(...controlProblems(groupSpec, value))
            if (key === RELEASE_FREEZE_WINDOWS_KEY) {
                const parsed = parseFreezeWindowsSetting(value)
                for (const problem of parsed.problems) {
                    problems.push(`'${RELEASE_FREEZE_WINDOWS_KEY}': ${problem}`)
                }
            }
            if (key === RELEASE_APPROVERS_KEY) {
                const problem = approversSettingProblem(value)
                if (problem !== null) problems.push(problem)
            }
            if (key === RELEASE_APPROVALS_KEY) {
                const problem = approvalsSettingProblem(value)
                if (problem !== null) problems.push(problem)
            }
            const requires = groupSpec.requires
            if (
                requires !== undefined &&
                evaluateCondition(requires, values) === false
            ) {
                problems.push(
                    groupSpec.requiresReason ??
                        `'${key}' is not available with the current settings.`
                )
            }
            if (
                groupSpec.hideWhen !== undefined &&
                evaluateCondition(groupSpec.hideWhen, values) === true
            ) {
                problems.push(`'${key}' is not used with the current settings.`)
            }
        }
    }

    // A key can exist in BOTH schemas (the group schema mirrors the health probe, for example).
    // Then the group control checks its shape and the service registry still applies its own
    // rules and cross-field checks; neither is optional.
    const serviceSpecs = SETTING_SPECS.filter(
        (spec) => values[spec.key] !== undefined
    )
    if (serviceSpecs.length > 0) {
        const subset = Object.fromEntries(
            serviceSpecs.map((spec) => [spec.key, values[spec.key]])
        )
        const issues = validateSettings({
            specs: serviceSpecs.map((spec) => ({
                ...spec,
                // A group default is not refused for a runner it may not be scheduled on.
                supports: undefined,
            })),
            values: subset as never,
            context: {
                values: subset as never,
                facts: GROUP_FACTS,
                service: false,
                group: true,
            },
        })
        for (const issue of issues) {
            problems.push(
                issue.path === issue.key
                    ? issue.message
                    : `'${issue.path}': ${issue.message}`
            )
        }
    }

    return problems
}
