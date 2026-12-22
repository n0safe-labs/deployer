import { levelsOf } from '../settings-previews/settings'
import { violationsOf, type Violation } from './policy'

import type { SchemaContext, SettingSpec } from '../schema/types'
import type { TreeState } from '../core/types'

export interface ViolationDisplay extends Violation {
    code: 'not_allowed'
}

/**
 * Violations that touch this node: held by it or a descendant, held on its lineage, or caused by
 * an allow on its lineage/subtree. Pure and deterministic, ordered as `violationsOf`.
 */
export function visibleViolations(
    state: TreeState,
    ctx: SchemaContext,
    specs: readonly SettingSpec[],
    nodeId: string
): ViolationDisplay[] {
    const targetLineage = new Set(levelsOf(state, nodeId))
    const inSubtree = (id: string): boolean =>
        id === nodeId || levelsOf(state, id).includes(nodeId)
    return violationsOf(state, ctx, specs)
        .filter(
            (violation) =>
                targetLineage.has(violation.nodeId) ||
                inSubtree(violation.nodeId) ||
                targetLineage.has(violation.policyNodeId) ||
                inSubtree(violation.policyNodeId)
        )
        .map((violation) => ({ ...violation, code: 'not_allowed' as const }))
}

/** The first visible violation for one setting row, or null when the row is fine. */
export function rowViolationOf(
    state: TreeState,
    ctx: SchemaContext,
    specs: readonly SettingSpec[],
    nodeId: string,
    key: string
): ViolationDisplay | null {
    return (
        visibleViolations(state, ctx, specs, nodeId).find(
            (violation) => violation.key === key
        ) ?? null
    )
}
