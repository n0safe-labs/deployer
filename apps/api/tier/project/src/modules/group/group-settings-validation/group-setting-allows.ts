import { jsonSchema, type Json } from '@deployer/capabilities'
import { SETTING_SPEC_BY_KEY } from '@deployer/contracts-entities'
import type {
    GroupAllowView,
    GroupSettingAllowViolation,
    GroupSettingEnforced,
    GroupSettingAllowView,
} from '@deployer/project-contracts'

import { containsSettingValue } from '../setting-value/setting-value'
import { SETTINGS_SCHEMA } from '../settings-schema/settings-schema.data'

import { isGroupSettableKey } from './group-settings-validation'

/** One group in the lineage, root first. */
export type AllowLineageEntry = {
    readonly id: string
    readonly name: string
    readonly parentId?: string | null
}

export type AllowRowInput = {
    readonly groupId: string
    readonly key: string
    readonly envKind: string | null
    readonly allow: unknown
}

export type SettingRowInput = {
    readonly groupId: string
    readonly key: string
    readonly value: unknown
    readonly enforced: boolean
    readonly envKind: string | null
}

export type AllowConstraint = {
    readonly values: readonly string[] | null
    readonly range: { readonly min?: number; readonly max?: number } | null
    readonly steps: readonly {
        readonly groupId: string
        readonly groupName: string
        readonly allow: GroupAllowView
    }[]
    readonly empty: boolean
}

export type GroupAllowParseResult =
    | { readonly ok: true; readonly allow: GroupAllowView }
    | {
          readonly ok: false
          readonly code: 'allow_empty' | 'allow_kind_unsupported'
          readonly message: string
      }

const GROUP_SPEC_BY_KEY = new Map(
    SETTINGS_SCHEMA.specs.map((spec) => [spec.key, spec])
)

const ALLOWABLE_SPEC_KINDS = new Set([
    'select',
    'multiselect',
    'number',
    'duration',
    'quantity',
])

/** What kind of narrowing a key supports, or why it cannot be narrowed. */
export function allowKindOf(
    key: string
):
    | { readonly ok: true; readonly kind: 'values' | 'range' }
    | { readonly ok: false; readonly message: string } {
    if (!isGroupSettableKey(key)) {
        return { ok: false, message: `'${key}' is not a group setting.` }
    }
    const groupSpec = GROUP_SPEC_BY_KEY.get(key)
    if (groupSpec !== undefined) {
        if (
            groupSpec.narrowable === false ||
            groupSpec.control.type === 'text' ||
            groupSpec.control.type === 'map'
        ) {
            return {
                ok: false,
                message: `The choices of '${key}' cannot be narrowed.`,
            }
        }
        if (groupSpec.control.type === 'toggle') {
            return {
                ok: false,
                message: `A toggle cannot be narrowed; lock it to on or off instead.`,
            }
        }
        if (
            groupSpec.control.type === 'select' ||
            groupSpec.control.type === 'multiselect'
        ) {
            return { ok: true, kind: 'values' }
        }
        return { ok: true, kind: 'range' }
    }
    const serviceSpec = SETTING_SPEC_BY_KEY.get(key)
    if (serviceSpec === undefined) {
        return { ok: false, message: `'${key}' is not a group setting.` }
    }
    if (!ALLOWABLE_SPEC_KINDS.has(serviceSpec.control.kind)) {
        return {
            ok: false,
            message: `The choices of '${key}' cannot be narrowed.`,
        }
    }
    return serviceSpec.control.kind === 'select' ||
        serviceSpec.control.kind === 'multiselect'
        ? { ok: true, kind: 'values' }
        : { ok: true, kind: 'range' }
}

/** Parse and validate the stored/wire shape of one allow. */
export function parseAllow(raw: unknown): GroupAllowParseResult {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return {
            ok: false,
            code: 'allow_kind_unsupported',
            message: 'An allow must be a values list or a range.',
        }
    }
    const record = raw as Record<string, unknown>
    if (record.kind === 'values') {
        if (
            !Array.isArray(record.values) ||
            !record.values.every((value) => typeof value === 'string')
        ) {
            return {
                ok: false,
                code: 'allow_kind_unsupported',
                message: 'An allow values list must contain text values.',
            }
        }
        if (record.values.length === 0) {
            return {
                ok: false,
                code: 'allow_empty',
                message: 'An allow list must keep at least one choice.',
            }
        }
        return {
            ok: true,
            allow: { kind: 'values', values: [...record.values] },
        }
    }
    if (record.kind === 'range') {
        const min = record.min
        const max = record.max
        const hasMin = min !== undefined
        const hasMax = max !== undefined
        if (!hasMin && !hasMax) {
            return {
                ok: false,
                code: 'allow_empty',
                message: 'An allow range needs a lowest or highest value.',
            }
        }
        if (
            (hasMin && (typeof min !== 'number' || !Number.isFinite(min))) ||
            (hasMax && (typeof max !== 'number' || !Number.isFinite(max)))
        ) {
            return {
                ok: false,
                code: 'allow_kind_unsupported',
                message: 'An allow range must use finite numbers.',
            }
        }
        if (
            hasMin &&
            hasMax &&
            typeof min === 'number' &&
            typeof max === 'number' &&
            min > max
        ) {
            return {
                ok: false,
                code: 'allow_kind_unsupported',
                message: 'The lowest value is above the highest.',
            }
        }
        return {
            ok: true,
            allow: {
                kind: 'range',
                ...(min === undefined ? {} : { min: min }),
                ...(max === undefined ? {} : { max: max }),
            },
        }
    }
    return {
        ok: false,
        code: 'allow_kind_unsupported',
        message: 'An allow must be a values list or a range.',
    }
}

export function lineageOfGroups(
    groups: readonly AllowLineageEntry[],
    groupId: string
): AllowLineageEntry[] {
    const byId = new Map(groups.map((group) => [group.id, group]))
    const out: AllowLineageEntry[] = []
    const seen = new Set<string>()
    let current: string | null = groupId
    while (current !== null && !seen.has(current)) {
        seen.add(current)
        const group = byId.get(current)
        if (group === undefined) break
        out.unshift(group)
        current = group.parentId ?? null
    }
    return out
}

/** Minutes of a duration such as `90m`, `24h`, `7d`; null when it is not one. */
function durationMinutes(value: string): number | null {
    const match = /^(\d+)([mhd])$/.exec(value)
    if (match === null) return null
    const unit = match[2]
    return Number(match[1]) * (unit === 'm' ? 1 : unit === 'h' ? 60 : 1440)
}

function numericValueOf(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null
    }
    if (typeof value === 'string') return durationMinutes(value)
    return null
}

function allowsForScope(
    allow: AllowRowInput,
    key: string,
    envKind: string | null
): boolean {
    return (
        allow.key === key &&
        (allow.envKind === null ||
            (envKind !== null && allow.envKind === envKind))
    )
}

function fold(
    steps: readonly {
        readonly groupId: string
        readonly groupName: string
        readonly allow: GroupAllowView
    }[]
): AllowConstraint {
    let values: string[] | null = null
    let min: number | undefined
    let max: number | undefined
    let hasRange = false
    for (const step of steps) {
        if (step.allow.kind === 'values') {
            const list = step.allow.values
            values =
                values === null
                    ? [...list]
                    : values.filter((entry) => list.includes(entry))
        } else {
            hasRange = true
            if (step.allow.min !== undefined)
                min =
                    min === undefined
                        ? step.allow.min
                        : Math.max(min, step.allow.min)
            if (step.allow.max !== undefined)
                max =
                    max === undefined
                        ? step.allow.max
                        : Math.min(max, step.allow.max)
        }
    }
    const range = hasRange
        ? {
              ...(min === undefined ? {} : { min }),
              ...(max === undefined ? {} : { max }),
          }
        : null
    return {
        values,
        range,
        steps,
        empty:
            (values !== null && values.length === 0) ||
            (range?.min !== undefined &&
                range.max !== undefined &&
                range.min > range.max),
    }
}

/** The effective allow intersection for a key on a lineage (unscoped + matching envKind). */
export function constraintFor(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly allows: readonly AllowRowInput[]
    readonly key: string
    readonly envKind: string | null
    readonly includeSelf?: boolean
}): AllowConstraint {
    const lineage =
        input.includeSelf === false ? input.lineage.slice(0, -1) : input.lineage
    const steps: {
        groupId: string
        groupName: string
        allow: GroupAllowView
    }[] = []
    for (const group of lineage) {
        for (const row of input.allows) {
            if (row.groupId !== group.id) continue
            if (!allowsForScope(row, input.key, input.envKind)) continue
            const parsed = parseAllow(row.allow)
            if (!parsed.ok) continue
            steps.push({
                groupId: group.id,
                groupName: group.name,
                allow: parsed.allow,
            })
        }
    }
    return fold(steps)
}

/** Whether `value` is permitted by an allow constraint. */
export function valueMatchesAllow(
    constraint: AllowConstraint,
    value: unknown
): boolean {
    if (constraint.empty) return false
    if (constraint.values !== null) {
        if (typeof value === 'string') {
            if (!constraint.values.includes(value)) return false
        } else if (typeof value === 'boolean') {
            if (!constraint.values.includes(String(value))) return false
        } else if (typeof value === 'number') {
            if (!constraint.values.includes(String(value))) return false
        } else if (
            Array.isArray(value) &&
            value.every((entry) => typeof entry === 'string')
        ) {
            const allowedValues = constraint.values
            if (!value.every((entry) => allowedValues.includes(entry))) {
                return false
            }
        } else {
            return false
        }
    }
    if (constraint.range !== null) {
        const numeric = numericValueOf(value)
        if (numeric === null) return false
        if (
            constraint.range.min !== undefined &&
            numeric < constraint.range.min
        )
            return false
        if (
            constraint.range.max !== undefined &&
            numeric > constraint.range.max
        )
            return false
    }
    return true
}

/** The first allow on the lineage whose own restriction excludes `value`. */
export function findExcludingAllow(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly allows: readonly AllowRowInput[]
    readonly key: string
    readonly envKind: string | null
    readonly value: unknown
}): {
    readonly groupId: string
    readonly groupName: string
    readonly allow: GroupAllowView
} | null {
    for (const group of input.lineage) {
        for (const row of input.allows) {
            if (row.groupId !== group.id) continue
            if (!allowsForScope(row, input.key, input.envKind)) continue
            const parsed = parseAllow(row.allow)
            if (!parsed.ok) continue
            const single = fold([
                {
                    groupId: group.id,
                    groupName: group.name,
                    allow: parsed.allow,
                },
            ])
            if (!valueMatchesAllow(single, input.value)) {
                return {
                    groupId: group.id,
                    groupName: group.name,
                    allow: parsed.allow,
                }
            }
        }
    }
    return null
}

/** A single allow rendered as the wire union, for explanations. */
export function summarizeConstraint(
    constraint: AllowConstraint
): GroupAllowView | null {
    if (constraint.values !== null) {
        return { kind: 'values', values: [...constraint.values] }
    }
    if (constraint.range !== null) {
        return { kind: 'range', ...constraint.range }
    }
    return null
}

/** JSON-only view of an unknown value: absent when it is not valid JSON. */
function jsonValueOf(value: unknown): Json | undefined {
    if (value === undefined) return undefined
    const parsed = jsonSchema.safeParse(value)
    return parsed.success ? parsed.data : undefined
}

export function allowViolation(input: {
    readonly code: string
    readonly groupId: string
    readonly groupName: string
    readonly key: string
    readonly envKind: string | null
    readonly value?: unknown
    readonly policyGroupId: string | null
    readonly policyGroupName: string | null
    readonly message: string
}): GroupSettingAllowViolation {
    const value = jsonValueOf(input.value)
    return {
        code: input.code,
        groupId: input.groupId,
        groupName: input.groupName,
        key: input.key,
        envKind: input.envKind,
        ...(value === undefined ? {} : { value }),
        policyGroupId: input.policyGroupId,
        policyGroupName: input.policyGroupName,
        message: input.message,
    }
}

export function checkAllowWrite(input: {
    readonly groups: readonly AllowLineageEntry[]
    readonly allows: readonly AllowRowInput[]
    readonly settings: readonly SettingRowInput[]
    readonly groupId: string
    readonly groupName: string
    readonly key: string
    readonly envKind: string | null
    readonly allow: unknown
}): GroupSettingAllowViolation | null {
    const parsed = parseAllow(input.allow)
    if (!parsed.ok) {
        return allowViolation({
            code: parsed.code,
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            value: input.allow,
            policyGroupId: null,
            policyGroupName: null,
            message: parsed.message,
        })
    }
    if (!isGroupSettableKey(input.key)) {
        return allowViolation({
            code: 'not_settable',
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            value: input.allow,
            policyGroupId: null,
            policyGroupName: null,
            message: `'${input.key}' is not a group setting.`,
        })
    }
    const kind = allowKindOf(input.key)
    if (!kind.ok) {
        return allowViolation({
            code: 'not_narrowable',
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            value: input.allow,
            policyGroupId: null,
            policyGroupName: null,
            message: kind.message,
        })
    }
    const wrongKind =
        (kind.kind === 'values' && parsed.allow.kind !== 'values') ||
        (kind.kind === 'range' && parsed.allow.kind !== 'range')
    if (wrongKind) {
        const message =
            kind.kind === 'values'
                ? 'Choose which options stay available.'
                : 'Set the lowest or highest value that stays available.'
        return allowViolation({
            code: 'allow_kind_unsupported',
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            value: input.allow,
            policyGroupId: null,
            policyGroupName: null,
            message,
        })
    }
    const lineage = lineageOfGroups(input.groups, input.groupId)
    if (lineage.length === 0) {
        return allowViolation({
            code: 'not_settable',
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            message: `Group '${input.groupId}' was not found.`,
            policyGroupId: null,
            policyGroupName: null,
        })
    }
    const parent = constraintFor({
        lineage,
        allows: input.allows,
        key: input.key,
        envKind: input.envKind,
        includeSelf: false,
    })
    if (parent.values !== null) {
        if (parsed.allow.kind !== 'values') {
            return allowViolation({
                code: 'allow_kind_unsupported',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId: parent.steps[0]?.groupId ?? null,
                policyGroupName: parent.steps[0]?.groupName ?? null,
                message: 'The group above narrows this key by choices.',
            })
        }
        const parentValues = parent.values
        const extra = parsed.allow.values.find(
            (value) => !parentValues.includes(value)
        )
        if (extra !== undefined) {
            const step = parent.steps.find(
                (entry) =>
                    entry.allow.kind === 'values' &&
                    !entry.allow.values.includes(extra)
            )
            return allowViolation({
                code: 'allow_widen',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId:
                    step?.groupId ?? parent.steps[0]?.groupId ?? null,
                policyGroupName:
                    step?.groupName ?? parent.steps[0]?.groupName ?? null,
                message: `"${extra}" is not available here: ${step?.groupName ?? 'the group above'} already excludes it.`,
            })
        }
    }
    if (parent.range !== null) {
        if (parsed.allow.kind !== 'range') {
            return allowViolation({
                code: 'allow_kind_unsupported',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId: parent.steps[0]?.groupId ?? null,
                policyGroupName: parent.steps[0]?.groupName ?? null,
                message: 'The group above narrows this key to a range.',
            })
        }
        const rangeStep = parent.steps.find(
            (entry) => entry.allow.kind === 'range'
        )
        const parentRange = parent.range
        if (
            parentRange.min !== undefined &&
            (parsed.allow.min === undefined ||
                parsed.allow.min < parentRange.min)
        ) {
            return allowViolation({
                code: 'allow_widen',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId: rangeStep?.groupId ?? null,
                policyGroupName: rangeStep?.groupName ?? null,
                message: `${rangeStep?.groupName ?? 'The group above'} already requires at least ${String(parentRange.min)}.`,
            })
        }
        if (
            parentRange.max !== undefined &&
            (parsed.allow.max === undefined ||
                parsed.allow.max > parentRange.max)
        ) {
            return allowViolation({
                code: 'allow_widen',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId: rangeStep?.groupId ?? null,
                policyGroupName: rangeStep?.groupName ?? null,
                message: `${rangeStep?.groupName ?? 'The group above'} already allows at most ${String(parentRange.max)}.`,
            })
        }
        const effectiveMin = Math.max(
            parsed.allow.min ?? -Infinity,
            parentRange.min ?? -Infinity
        )
        const effectiveMax = Math.min(
            parsed.allow.max ?? Infinity,
            parentRange.max ?? Infinity
        )
        if (effectiveMin > effectiveMax) {
            return allowViolation({
                code: 'allow_empty',
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                value: input.allow,
                policyGroupId: rangeStep?.groupId ?? null,
                policyGroupName: rangeStep?.groupName ?? null,
                message:
                    'Nothing would be left between the allow above and this range.',
            })
        }
    }

    const lineageIds = new Set(lineage.map((entry) => entry.id))
    const single = fold([
        {
            groupId: input.groupId,
            groupName: input.groupName,
            allow: parsed.allow,
        },
    ])
    for (const setting of input.settings) {
        if (
            setting.key !== input.key ||
            !setting.enforced ||
            !lineageIds.has(setting.groupId) ||
            setting.value === null ||
            setting.value === undefined
        )
            continue
        const inScope =
            input.envKind === null ||
            setting.envKind === null ||
            setting.envKind === input.envKind
        if (!inScope) continue
        if (valueMatchesAllow(single, setting.value)) continue
        const holder =
            lineage.find((entry) => entry.id === setting.groupId)?.name ??
            setting.groupId
        return allowViolation({
            code: 'allow_excludes_enforced',
            groupId: input.groupId,
            groupName: input.groupName,
            key: input.key,
            envKind: input.envKind,
            value: setting.value,
            policyGroupId: input.groupId,
            policyGroupName: input.groupName,
            message: `${holder} enforces ${JSON.stringify(setting.value)} here; it must stay allowed.`,
        })
    }
    return null
}

/** A proposed value outside its effective allow chain, with the excluding level named. */
export function checkSettingValueAllow(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly allows: readonly AllowRowInput[]
    readonly settings: readonly SettingRowInput[]
    readonly groupId: string
    readonly groupName: string
    readonly key: string
    readonly envKind: string | null
    readonly value: unknown
}): GroupSettingAllowViolation | null {
    const constraint = constraintFor({
        lineage: input.lineage,
        allows: input.allows,
        key: input.key,
        envKind: input.envKind,
    })
    if (valueMatchesAllow(constraint, input.value)) return null
    const step = findExcludingAllow({
        lineage: input.lineage,
        allows: input.allows,
        key: input.key,
        envKind: input.envKind,
        value: input.value,
    })
    const firstStep = constraint.steps[0]
    const policy =
        step ??
        (firstStep !== undefined
            ? {
                  groupId: firstStep.groupId,
                  groupName: firstStep.groupName,
              }
            : null)
    return allowViolation({
        code: 'not_allowed',
        groupId: input.groupId,
        groupName: input.groupName,
        key: input.key,
        envKind: input.envKind,
        value: input.value,
        policyGroupId: policy?.groupId ?? null,
        policyGroupName: policy?.groupName ?? null,
        message:
            policy === null
                ? `${input.groupName} holds ${JSON.stringify(input.value)} for '${input.key}', which is not allowed here.`
                : `${input.groupName} holds ${JSON.stringify(input.value)} for '${input.key}', which ${policy.groupName} does not allow.`,
    })
}

/** Why an ancestor enforced value refuses a proposed write or reset. */
export function checkAncestorEnforced(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly settings: readonly SettingRowInput[]
    readonly groupId: string
    readonly groupName: string
    readonly key: string
    readonly envKind: string | null
    readonly proposedValue?: unknown
    readonly reset?: boolean
}): GroupSettingEnforced | null {
    for (const group of input.lineage) {
        if (group.id === input.groupId) continue
        for (const row of input.settings) {
            if (
                row.groupId !== group.id ||
                row.key !== input.key ||
                !row.enforced ||
                (row.envKind !== null && row.envKind !== input.envKind)
            )
                continue
            if (
                input.reset !== true &&
                input.proposedValue !== undefined &&
                containsSettingValue(row.value, input.proposedValue)
            )
                continue
            const mode =
                GROUP_SPEC_BY_KEY.get(input.key)?.mode ??
                SETTING_SPEC_BY_KEY.get(input.key)?.mode
            const code =
                mode === 'merge' ? 'merge_removes_enforced' : 'enforced'
            const value = jsonValueOf(row.value)
            return {
                code,
                groupId: input.groupId,
                groupName: input.groupName,
                key: input.key,
                envKind: input.envKind,
                ...(value === undefined ? {} : { value }),
                enforcedByGroupId: group.id,
                enforcedByGroupName: group.name,
                message:
                    input.reset === true
                        ? `${group.name} enforces this setting, so it cannot be reset here.`
                        : `${group.name} enforces this setting, so here you can add to it but not remove what it sets.`,
            }
        }
    }
    return null
}

export type GroupSettingWriteRejection =
    | { readonly kind: 'allow'; readonly violation: GroupSettingAllowViolation }
    | { readonly kind: 'enforced'; readonly enforced: GroupSettingEnforced }

/** Pre-validate a full patch against the current lineage. Writes nothing. */
export function validateGroupSettingsPatch(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly settings: readonly SettingRowInput[]
    readonly allows: readonly AllowRowInput[]
    readonly groupId: string
    readonly groupName: string
    readonly envKind: string | null
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
}): GroupSettingWriteRejection | null {
    for (const [key, value] of Object.entries(input.set)) {
        const enforced = checkAncestorEnforced({
            lineage: input.lineage,
            settings: input.settings,
            groupId: input.groupId,
            groupName: input.groupName,
            key,
            envKind: input.envKind,
            proposedValue: value,
        })
        if (enforced !== null) return { kind: 'enforced', enforced }
        const violation = checkSettingValueAllow({
            lineage: input.lineage,
            allows: input.allows,
            settings: input.settings,
            groupId: input.groupId,
            groupName: input.groupName,
            key,
            envKind: input.envKind,
            value,
        })
        if (violation !== null) return { kind: 'allow', violation }
    }
    for (const key of input.unset) {
        // Removing this level's value leaves nothing that could fall outside an allow, so an
        // allow chain never forbids a reset. Only an enforced ancestor does (`enforced` /
        // `merge_removes_enforced`), even when this level held the only allowed value.
        const exists = input.settings.some(
            (row) =>
                row.groupId === input.groupId &&
                row.key === key &&
                row.envKind === input.envKind
        )
        if (!exists) continue
        const enforced = checkAncestorEnforced({
            lineage: input.lineage,
            settings: input.settings,
            groupId: input.groupId,
            groupName: input.groupName,
            key,
            envKind: input.envKind,
            reset: true,
        })
        if (enforced !== null) return { kind: 'enforced', enforced }
    }
    return null
}

/** Stored-value violations for the target group's lineage and subtree. */
export function groupSettingViolations(input: {
    readonly groups: readonly AllowLineageEntry[]
    readonly settings: readonly SettingRowInput[]
    readonly allows: readonly AllowRowInput[]
    readonly targetGroupId?: string
    readonly envKind?: string | null
}): GroupSettingAllowViolation[] {
    const byId = new Map(input.groups.map((group) => [group.id, group]))
    const targetGroupId = input.targetGroupId ?? null
    const included = new Set<string>()
    if (targetGroupId === null) {
        for (const group of input.groups) included.add(group.id)
    } else {
        for (const entry of lineageOfGroups(input.groups, targetGroupId))
            included.add(entry.id)
        for (const group of input.groups) {
            const lineage = lineageOfGroups(input.groups, group.id)
            if (lineage.some((entry) => entry.id === targetGroupId))
                included.add(group.id)
        }
    }
    const depthOf = (groupId: string): number =>
        lineageOfGroups(input.groups, groupId).length
    const out: GroupSettingAllowViolation[] = []
    const envKindsByKey = new Map<string, Set<string>>()
    for (const allow of input.allows) {
        if (allow.envKind === null) continue
        const kinds = envKindsByKey.get(allow.key) ?? new Set<string>()
        kinds.add(allow.envKind)
        envKindsByKey.set(allow.key, kinds)
    }
    for (const row of input.settings) {
        if (row.value === null || row.value === undefined) continue
        if (!included.has(row.groupId) || !byId.has(row.groupId)) continue
        const filterKind = input.envKind ?? null
        if (
            filterKind !== null &&
            row.envKind !== null &&
            row.envKind !== filterKind
        )
            continue
        const holderName = byId.get(row.groupId)?.name ?? row.groupId
        const lineage = lineageOfGroups(input.groups, row.groupId)
        const scopes: (string | null)[] =
            filterKind !== null
                ? [filterKind]
                : row.envKind !== null
                  ? [row.envKind]
                  : [
                        null,
                        ...[
                            ...(envKindsByKey.get(row.key) ?? new Set()),
                        ].sort(),
                    ]
        for (const scope of scopes) {
            const constraint = constraintFor({
                lineage,
                allows: input.allows,
                key: row.key,
                envKind: scope,
            })
            if (valueMatchesAllow(constraint, row.value)) continue
            const step = findExcludingAllow({
                lineage,
                allows: input.allows,
                key: row.key,
                envKind: scope,
                value: row.value,
            })
            const firstStep = constraint.steps[0]
            const policy =
                step ??
                (firstStep !== undefined
                    ? {
                          groupId: firstStep.groupId,
                          groupName: firstStep.groupName,
                      }
                    : null)
            out.push(
                allowViolation({
                    code: 'not_allowed',
                    groupId: row.groupId,
                    groupName: holderName,
                    key: row.key,
                    envKind: scope,
                    value: row.value,
                    policyGroupId: policy?.groupId ?? null,
                    policyGroupName: policy?.groupName ?? null,
                    message:
                        policy === null
                            ? `${holderName} holds ${JSON.stringify(row.value)} for '${row.key}', which is not allowed here.`
                            : `${holderName} holds ${JSON.stringify(row.value)} for '${row.key}', which ${policy.groupName} does not allow.`,
                })
            )
            break
        }
    }
    return out.sort(
        (left, right) =>
            depthOf(left.policyGroupId ?? '') -
                depthOf(right.policyGroupId ?? '') ||
            left.groupName.localeCompare(right.groupName) ||
            left.key.localeCompare(right.key) ||
            (left.envKind ?? '').localeCompare(right.envKind ?? '')
    )
}

/** Narrowing rows for a lineage, root first. */
export function allowsForLineage(input: {
    readonly lineage: readonly AllowLineageEntry[]
    readonly allows: readonly {
        readonly id?: string
        readonly groupId: string
        readonly key: string
        readonly envKind: string | null
        readonly allow: unknown
    }[]
}): readonly GroupSettingAllowView[] {
    const include = new Set(input.lineage.map((entry) => entry.id))
    return input.allows
        .filter((row) => include.has(row.groupId) && parseAllow(row.allow).ok)
        .map((row) => ({
            id: row.id ?? row.groupId,
            groupId: row.groupId,
            key: row.key,
            envKind: row.envKind,
            allow: (
                parseAllow(row.allow) as { ok: true; allow: GroupAllowView }
            ).allow,
        }))
}
