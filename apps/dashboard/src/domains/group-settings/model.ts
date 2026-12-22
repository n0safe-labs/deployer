import type {
    GroupAllowView,
    GroupSettingAllowViolation,
    GroupSettingAllowView,
    GroupSettingsExplain,
    GroupSettingsView,
} from '@deployer/bff-contracts'

import { groupSettingsCopy } from './copy'

export type ExplainAction = GroupSettingsExplain['steps'][number]['action']

/** One allow in words. */
export function allowTextFor(allow: GroupAllowView | null | undefined): string {
    if (allow === null || allow === undefined)
        return groupSettingsCopy.allowNone
    if (allow.kind === 'values')
        return groupSettingsCopy.allowValues(allow.values)
    return groupSettingsCopy.allowRange(
        allow.min === undefined ? null : String(allow.min),
        allow.max === undefined ? null : String(allow.max)
    )
}

/** The allow rows that apply at one ladder level, in server order. */
export function allowsAtLevel(
    view: Pick<GroupSettingsView, 'allows'> | undefined,
    groupId: string
): GroupSettingAllowView[] {
    return (view?.allows ?? []).filter((allow) => allow.groupId === groupId)
}

/** The action word for one explain step, including the additive narrowed/skip-excluded steps. */
export function explainActionLabel(action: ExplainAction | string): string {
    switch (action) {
        case 'narrowed':
            return groupSettingsCopy.actionNarrowed
        case 'enforced':
            return groupSettingsCopy.actionEnforced
        case 'skip-locked':
            return groupSettingsCopy.actionSkipLocked
        case 'skip-excluded':
            return groupSettingsCopy.actionSkipExcluded
        case 'unset':
            return groupSettingsCopy.actionUnset
        case 'set':
        default:
            return groupSettingsCopy.actionSet
    }
}

/** The detail column of an explain step: its value and/or the allow it writes. */
export function explainStepDetail(
    step: GroupSettingsExplain['steps'][number]
): string | null {
    const parts: string[] = []
    if (step.allow !== undefined) parts.push(allowTextFor(step.allow))
    if ('value' in step && step.value !== undefined)
        parts.push(
            step.value === null
                ? 'null'
                : typeof step.value === 'string'
                  ? step.value
                  : JSON.stringify(step.value)
        )
    return parts.length === 0 ? null : parts.join(' · ')
}

/** One line for the explanation popover, all words coming from the copy module. */
export function explainStepLine(
    step: GroupSettingsExplain['steps'][number]
): string {
    return groupSettingsCopy.explainStepLine(
        step.name,
        explainActionLabel(step.action),
        explainStepDetail(step)
    )
}

/**
 * Merge the read view's violations with the dedicated violations query. The query result wins
 * when present; duplicates (same holder/key/scope/policy) are collapsed.
 */
export function panelViolations(
    view: Pick<GroupSettingsView, 'violations'> | undefined,
    queried: readonly GroupSettingAllowViolation[] | undefined
): GroupSettingAllowViolation[] {
    const source = queried ?? view?.violations ?? []
    const seen = new Set<string>()
    const out: GroupSettingAllowViolation[] = []
    for (const violation of source) {
        const key = [
            violation.code,
            violation.groupId,
            violation.key,
            violation.envKind ?? '*',
            violation.policyGroupId ?? '-',
            JSON.stringify(violation.value ?? null),
        ].join('|')
        if (seen.has(key)) continue
        seen.add(key)
        out.push(violation)
    }
    return out
}

/** Whether a violations result blocks deploys (every allow violation does, no audit mode). */
export function violationsBlockDeploys(
    items: readonly GroupSettingAllowViolation[]
): boolean {
    return items.length > 0
}
