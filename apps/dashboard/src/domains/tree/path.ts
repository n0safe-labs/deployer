import {
    MAX_DEPTH,
    ROOT_ID,
    type GroupNode,
    type ServiceNode,
    type TreeState,
} from './types'

/**
 * Paths are addresses. `northwind/storefront/shop` is a service; `northwind/storefront` a group.
 * The root group is the company and is the first part of every path.
 */

export const SLUG = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/

export function slugOf(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
}

export function groupById(
    state: TreeState,
    id: string | null
): GroupNode | undefined {
    return id === null
        ? undefined
        : state.groups.find((entry) => entry.id === id)
}

export function serviceById(
    state: TreeState,
    id: string
): ServiceNode | undefined {
    return state.services.find((entry) => entry.id === id)
}

/** Groups from the root down to this group, inclusive. Empty when the id is unknown or the chain loops. */
export function ancestorChain(state: TreeState, groupId: string): GroupNode[] {
    const chain: GroupNode[] = []
    const seen = new Set<string>()
    let current = groupById(state, groupId)
    while (current !== undefined) {
        if (seen.has(current.id)) return []
        seen.add(current.id)
        chain.unshift(current)
        current = groupById(state, current.parentId)
    }
    return chain
}

/** The group a node belongs to: its own id for a group, its parent for a service. */
export function groupOfNode(state: TreeState, nodeId: string): string | null {
    if (groupById(state, nodeId) !== undefined) return nodeId
    return serviceById(state, nodeId)?.groupId ?? null
}

/** Groups from the root down to a node, ending at the node itself when it is a group. */
export function chainOfNode(state: TreeState, nodeId: string): GroupNode[] {
    const group = groupOfNode(state, nodeId)
    return group === null ? [] : ancestorChain(state, group)
}

export function pathOfGroup(state: TreeState, groupId: string): string {
    return ancestorChain(state, groupId)
        .map((entry) => entry.slug)
        .join('/')
}

export function pathOfService(state: TreeState, serviceId: string): string {
    const service = serviceById(state, serviceId)
    if (service === undefined) return ''
    const parent = pathOfGroup(state, service.groupId)
    return parent === '' ? service.slug : `${parent}/${service.slug}`
}

export function pathOfNode(state: TreeState, nodeId: string): string {
    return groupById(state, nodeId) !== undefined
        ? pathOfGroup(state, nodeId)
        : pathOfService(state, nodeId)
}

/** The path of the group a service sits in. */
export function groupPathOfService(
    state: TreeState,
    serviceId: string
): string {
    const service = serviceById(state, serviceId)
    return service === undefined ? '' : pathOfGroup(state, service.groupId)
}

/** `northwind/storefront/shop` becomes `shop.storefront.northwind.internal`. */
export function internalName(path: string): string {
    return `${path
        .split('/')
        .filter((part) => part !== '')
        .reverse()
        .join('.')}.internal`
}

/** The node at a path, or undefined. Used by the screens' catch-all route. */
export function nodeAtPath(
    state: TreeState,
    path: string
):
    | { kind: 'group'; group: GroupNode }
    | { kind: 'service'; service: ServiceNode }
    | undefined {
    const parts = path.split('/').filter((part) => part !== '')
    if (parts.length === 0) return undefined
    const root = state.groups.find(
        (entry) => entry.parentId === null && entry.slug === parts[0]
    )
    if (root === undefined) {
        // `_internal` on its own is the platform's group, wherever the company root is named.
        if (parts.length === 1 && parts[0] === '_internal') {
            const platform = state.groups.find(
                (entry) => entry.reserved && entry.slug === '_internal'
            )
            return platform === undefined
                ? undefined
                : { kind: 'group', group: platform }
        }
        return undefined
    }
    let group = root
    for (let index = 1; index < parts.length; index += 1) {
        const part = parts[index]
        const child = state.groups.find(
            (entry) => entry.parentId === group.id && entry.slug === part
        )
        if (child !== undefined) {
            group = child
            continue
        }
        const service = state.services.find(
            (entry) => entry.groupId === group.id && entry.slug === part
        )
        if (service !== undefined && index === parts.length - 1)
            return { kind: 'service', service }
        return undefined
    }
    return { kind: 'group', group }
}

export function childGroups(state: TreeState, groupId: string): GroupNode[] {
    return state.groups
        .filter((entry) => entry.parentId === groupId)
        .sort((a, b) => a.name.localeCompare(b.name))
}

export function childServices(
    state: TreeState,
    groupId: string
): ServiceNode[] {
    return state.services
        .filter((entry) => entry.groupId === groupId)
        .sort((a, b) => a.name.localeCompare(b.name))
}

/** Every group below this one, at any depth. */
export function descendantGroups(
    state: TreeState,
    groupId: string
): GroupNode[] {
    const out: GroupNode[] = []
    const walk = (id: string) => {
        for (const child of state.groups.filter(
            (entry) => entry.parentId === id
        )) {
            out.push(child)
            walk(child.id)
        }
    }
    walk(groupId)
    return out
}

/** Every service in this group or below. */
export function servicesBelow(
    state: TreeState,
    groupId: string
): ServiceNode[] {
    const ids = new Set([
        groupId,
        ...descendantGroups(state, groupId).map((entry) => entry.id),
    ])
    return state.services.filter((entry) => ids.has(entry.groupId))
}

/** Depth of a group, the root being level 1. */
export function depthOf(state: TreeState, groupId: string): number {
    return ancestorChain(state, groupId).length
}

/** How many levels the subtree under this group adds below it (0 for a group with no child group). */
export function subtreeHeight(state: TreeState, groupId: string): number {
    const kids = childGroups(state, groupId)
    return kids.length === 0
        ? 0
        : 1 + Math.max(...kids.map((entry) => subtreeHeight(state, entry.id)))
}

export interface NameProblem {
    message: string
}

/** Why a name cannot be used for a new child of this group, or null when it can. */
export function nameProblem(
    state: TreeState,
    parentId: string,
    slug: string,
    ignoreId?: string
): string | null {
    if (slug === '') return 'Enter a name.'
    if (!SLUG.test(slug) || slug.length > 63)
        return 'Use lowercase letters, digits and dashes, up to 63 characters.'
    const clash =
        state.groups.some(
            (entry) =>
                entry.parentId === parentId &&
                entry.slug === slug &&
                entry.id !== ignoreId
        ) ||
        state.services.some(
            (entry) =>
                entry.groupId === parentId &&
                entry.slug === slug &&
                entry.id !== ignoreId
        )
    return clash
        ? 'Something with this name already exists in this group.'
        : null
}

export function canNestUnder(
    state: TreeState,
    parentId: string,
    extraLevels = 1
): boolean {
    return depthOf(state, parentId) + extraLevels <= MAX_DEPTH
}

export function rootGroup(state: TreeState): GroupNode | undefined {
    return (
        state.groups.find((entry) => entry.parentId === null) ??
        groupById(state, ROOT_ID)
    )
}
