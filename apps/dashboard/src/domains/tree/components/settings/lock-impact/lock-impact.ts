import { hasValue, sameValue } from '../../../settings-previews/settings'

import type { EnvKind, SettingValue, TreeState } from '../../../core/types'

/** Groups and services below a node (not the node itself). */
function below(
    state: TreeState,
    nodeId: string
): { groups: Set<string>; services: Set<string> } {
    const groups = new Set<string>()
    const queue = [nodeId]
    while (queue.length > 0) {
        const parent = queue.pop()
        for (const group of state.groups) {
            if (group.parentId === parent && !groups.has(group.id)) {
                groups.add(group.id)
                queue.push(group.id)
            }
        }
    }
    const services = new Set<string>()
    for (const service of state.services) {
        if (service.groupId === nodeId || groups.has(service.groupId))
            services.add(service.id)
    }
    return { groups, services }
}

export interface LockImpact {
    groups: number
    services: number
}

/**
 * What locking a setting to `value` would change for what is already below: the groups and services
 * that set a different value of their own. Locking asks for confirmation only when this is not empty.
 * A list or map that adds up is never overwritten by a lock, so it has no impact.
 */
export function lockImpact(
    state: TreeState,
    nodeId: string,
    key: string,
    value: SettingValue,
    scope: EnvKind | null,
    merge: boolean
): LockImpact {
    if (merge) return { groups: 0, services: 0 }
    const { groups, services } = below(state, nodeId)
    const hit = new Set<string>()
    for (const entry of state.settings) {
        if (
            entry.key !== key ||
            !hasValue(entry) ||
            (!groups.has(entry.nodeId) && !services.has(entry.nodeId))
        )
            continue
        // Locking everywhere reaches the unscoped values; locking for a kind reaches those and that kind's.
        if (entry.envKind !== null && entry.envKind !== scope) continue
        if (!sameValue(entry.value, value)) hit.add(entry.nodeId)
    }
    let groupCount = 0
    let serviceCount = 0
    for (const id of hit) {
        if (groups.has(id)) groupCount += 1
        else serviceCount += 1
    }
    return { groups: groupCount, services: serviceCount }
}

/** "3 services", "1 group and 2 services". */
export function describeImpact(impact: LockImpact): string {
    const part = (count: number, one: string, many: string) =>
        `${String(count)} ${count === 1 ? one : many}`
    if (impact.groups > 0 && impact.services > 0)
        return `${part(impact.groups, 'group', 'groups')} and ${part(impact.services, 'service', 'services')}`
    return impact.groups > 0
        ? part(impact.groups, 'group', 'groups')
        : part(impact.services, 'service', 'services')
}
