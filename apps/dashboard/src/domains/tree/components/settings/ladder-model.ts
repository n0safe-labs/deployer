import { groupById, serviceById } from '../../core/path'
import { ladderOf } from '../../routing-policy/policy'
import { levelsOf, type Resolved } from '../../settings-previews/settings'

import type { SettingSpec } from '../../schema/types'
import type { Allow, SettingValue, TreeState } from '../../core/types'

/**
 * The inheritance ladder of one setting: every level from the platform down to this node, with the
 * value each one sets, whether it locks, and which one decides. Built from what `resolveSetting`
 * already says (its layers); nothing is recomputed.
 */

export interface Rung {
    id: string
    name: string
    /** This rung is the node being edited. */
    self: boolean
    platform: boolean
    value: SettingValue | undefined
    /** The level locks the setting for everything below it. */
    enforced: boolean
    /** The value is scoped to an environment. */
    scoped: boolean
    /** This level decides the value in effect (a list or map has no single winner: every rung adds). */
    winner: boolean
    /** A list or map: this level adds to what the levels above set. */
    adds: boolean
    /** This level narrows the choices below it, and the allow it writes (policy.ts). */
    allow?: Allow
    narrowed?: boolean
    /** The policy ladder marks this level's value as skipped (excluded by an allow). */
    skipped?: boolean
}

/** A group or service by the name a person reads. */
export function nodeName(state: TreeState, nodeId: string): string {
    return (
        groupById(state, nodeId)?.name ??
        serviceById(state, nodeId)?.name ??
        nodeId
    )
}

export function buildLadder(
    state: TreeState,
    nodeId: string,
    spec: SettingSpec,
    resolved: Resolved | null
): Rung[] {
    const merge = spec.mode === 'merge'
    const policy = new Map(
        ladderOf(state, nodeId, spec.key).map((rung) => [rung.nodeId, rung])
    )
    const rungs: Rung[] = []
    if (spec.default !== undefined) {
        rungs.push({
            id: 'platform',
            name: 'Platform default',
            self: false,
            platform: true,
            value: spec.default,
            enforced: false,
            scoped: false,
            winner: resolved === null,
            adds: false,
        })
    }
    for (const level of levelsOf(state, nodeId)) {
        const layer = resolved?.layers.find((entry) => entry.nodeId === level)
        const policyRung = policy.get(level)
        rungs.push({
            id: level,
            name: nodeName(state, level),
            self: level === nodeId,
            platform: false,
            value: layer?.value,
            enforced: layer?.enforced === true,
            scoped: layer !== undefined && layer.envKind !== null,
            winner:
                !merge &&
                resolved !== null &&
                layer !== undefined &&
                resolved.fromNodeId === level,
            adds: merge && layer !== undefined,
            ...(policyRung?.allow === undefined
                ? {}
                : { allow: policyRung.allow }),
            narrowed:
                policyRung?.status === 'narrowed' ||
                (policyRung?.allow !== undefined &&
                    policyRung.status !== 'skipped'),
            skipped: policyRung?.status === 'skipped',
        })
    }
    return rungs
}

/** Whether a setting has a value scoped to some environment at this node or above it. */
export function hasScopedValue(
    state: TreeState,
    nodeId: string,
    key: string
): boolean {
    const levels = new Set(levelsOf(state, nodeId))
    return state.settings.some(
        (entry) =>
            entry.key === key &&
            entry.envKind !== null &&
            levels.has(entry.nodeId)
    )
}
