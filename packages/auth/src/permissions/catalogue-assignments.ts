import { conditionFromStoredGrant } from '../authz'

import { parseNodeSelector, resolveNodeSelector } from './node-selector'

import type { PermissionViolation, ScopeKind } from '../authz'
import type { NodeInventoryEntry } from './node-selector'
import type { CatalogueAssignment } from './permission-store'

const SCOPE_KINDS: ReadonlySet<string> = new Set([
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
])

export interface CatalogueAssignmentRow {
    readonly id: string
    readonly subjectType: string
    readonly subjectId: string
    readonly roleId: string | null
    readonly scopeType: string
    readonly scopeId: string | null
    readonly scopeSelector?: unknown
    readonly effect: string
    readonly conditionJson?: unknown
    readonly conditionKind?: string | null
    readonly conditionParams?: unknown
    readonly conditionReason?: string | null
}

/**
 * Turn `authz_grants` rows into catalogue assignments, expanding `node_selector` rows
 * against the active node inventory and preserving typed conditions for decision time.
 * Unresolvable selectors are omitted (fail closed) and reported as typed violations.
 */
export function catalogueAssignments(input: {
    readonly rows: readonly CatalogueAssignmentRow[]
    readonly roleNameById: ReadonlyMap<string, string>
    readonly nodes: readonly NodeInventoryEntry[] | null
    readonly inventoryUnavailableReason?: string | null
}): {
    readonly assignments: CatalogueAssignment[]
    readonly violations: PermissionViolation[]
} {
    const assignments: CatalogueAssignment[] = []
    const violations: PermissionViolation[] = []

    for (const row of input.rows) {
        if (row.roleId === null) continue
        const role = input.roleNameById.get(row.roleId)
        if (role === undefined) continue
        if (row.subjectType !== 'user' && row.subjectType !== 'organization')
            continue
        if (row.effect !== 'allow' && row.effect !== 'deny') continue
        const effect = row.effect
        const condition = conditionFromStoredGrant(
            {
                conditionJson: row.conditionJson ?? null,
                conditionKind: row.conditionKind ?? null,
                conditionParams: row.conditionParams ?? null,
                conditionReason: row.conditionReason ?? null,
            },
            effect
        )
        const conditionField = condition === undefined ? {} : { condition }

        if (row.scopeType === 'node_selector') {
            if (input.nodes === null) {
                violations.push({
                    code: 'node_selector_unresolved',
                    permission: null,
                    grantId: row.id,
                    dependency: 'node_inventory',
                    detail:
                        input.inventoryUnavailableReason === undefined ||
                        input.inventoryUnavailableReason === null
                            ? 'cluster_nodes node inventory is unavailable'
                            : `cluster_nodes node inventory is unavailable: ${input.inventoryUnavailableReason}`,
                })
                continue
            }
            const resolution = resolveNodeSelector(
                row.scopeSelector,
                input.nodes
            )
            if (!resolution.ok) {
                violations.push({
                    code: 'node_selector_unresolved',
                    permission: null,
                    grantId: row.id,
                    dependency: 'node_inventory',
                    detail: `node selector could not be resolved: ${resolution.reason}`,
                })
                continue
            }
            if (resolution.nodeIds.length === 0) {
                violations.push({
                    code: 'node_selector_unresolved',
                    permission: null,
                    grantId: row.id,
                    dependency: 'node_inventory',
                    detail: 'node selector matched no active node in cluster_nodes node inventory',
                })
                continue
            }
            const selector = parseNodeSelector(row.scopeSelector)
            for (const nodeId of resolution.nodeIds) {
                assignments.push({
                    id: `${row.id}:${nodeId}`,
                    subjectType: row.subjectType,
                    subjectId: row.subjectId,
                    role,
                    scope: { kind: 'node', id: nodeId },
                    effect,
                    ...conditionField,
                    ...(selector === null ? {} : { scopeSelector: selector }),
                })
            }
            continue
        }

        if (!SCOPE_KINDS.has(row.scopeType)) continue
        if (
            row.scopeSelector !== null &&
            row.scopeSelector !== undefined &&
            row.scopeType !== 'node_selector'
        ) {
            continue
        }
        assignments.push({
            id: row.id,
            subjectType: row.subjectType,
            subjectId: row.subjectId,
            role,
            scope: {
                kind: row.scopeType as ScopeKind,
                ...(row.scopeId === null ? {} : { id: row.scopeId }),
            },
            effect,
            ...conditionField,
        })
    }

    return { assignments, violations }
}
