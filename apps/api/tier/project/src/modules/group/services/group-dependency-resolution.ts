/**
 * Effective dependencies of a service, including the ones its groups declare
 * (docs/architecture/infrastructure-graph.md §11.2, "settings flow down").
 *
 * A group edge is inherited by every service below it. A group→group edge expands to every
 * service in the target group's subtree, because the dependency is on "whatever that group
 * provides", not on a folder. An edge that names the service itself is dropped: a self-dependency
 * is never what an operator meant, and the runtime would report a cycle.
 */

export type ServiceDependencyEdge = {
    readonly serviceId: string
    readonly dependsOnServiceId: string
    readonly isRequired: boolean
    /** `service` = declared on the service; `group` = inherited from an ancestor group. */
    readonly declaredBy: 'service' | 'group'
    /** The group that declared an inherited edge. */
    readonly sourceGroupId?: string
}

export type GroupDependencyEdge = {
    readonly groupId: string
    readonly dependsOnGroupId?: string | null
    readonly dependsOnServiceId?: string | null
    readonly isRequired: boolean
}

export type EffectiveDependenciesInput = {
    readonly serviceId: string
    /** Root → leaf; only these groups' edges apply. */
    readonly ancestorGroupIds: readonly string[]
    readonly serviceEdges: readonly ServiceDependencyEdge[]
    readonly groupEdges: readonly GroupDependencyEdge[]
    /** Direct members of each group. */
    readonly groupMembers: Readonly<Record<string, readonly string[]>>
    /** Services in each group's whole subtree (the group itself plus descendants). */
    readonly groupSubtreeServices: Readonly<Record<string, readonly string[]>>
}

export type EffectiveDependencies = {
    readonly edges: readonly ServiceDependencyEdge[]
    readonly requiredServiceIds: readonly string[]
    readonly optionalServiceIds: readonly string[]
    /** Targets that only exist because a group edge named this service; for the graph UI. */
    readonly inheritedCount: number
}

const key = (edge: ServiceDependencyEdge) => edge.dependsOnServiceId

export function resolveEffectiveDependencies(
    input: EffectiveDependenciesInput
): EffectiveDependencies {
    const ancestors = new Set(input.ancestorGroupIds)
    const merged = new Map<string, ServiceDependencyEdge>()

    const add = (edge: ServiceDependencyEdge) => {
        if (edge.dependsOnServiceId === input.serviceId) return
        const existing = merged.get(key(edge))
        if (existing === undefined) {
            merged.set(key(edge), edge)
            return
        }
        // A required edge wins over an optional one; the service's own declaration keeps
        // its provenance so the UI can say where it came from.
        if (edge.isRequired && !existing.isRequired) {
            merged.set(key(edge), {
                ...existing,
                isRequired: true,
            })
        }
    }

    for (const edge of input.serviceEdges) {
        if (edge.serviceId === input.serviceId) add(edge)
    }

    for (const edge of input.groupEdges) {
        if (!ancestors.has(edge.groupId)) continue
        if (edge.dependsOnServiceId != null) {
            add({
                serviceId: input.serviceId,
                dependsOnServiceId: edge.dependsOnServiceId,
                isRequired: edge.isRequired,
                declaredBy: 'group',
                sourceGroupId: edge.groupId,
            })
            continue
        }
        if (edge.dependsOnGroupId == null) continue
        const members =
            input.groupSubtreeServices[edge.dependsOnGroupId] ??
            input.groupMembers[edge.dependsOnGroupId] ??
            []
        for (const member of members) {
            add({
                serviceId: input.serviceId,
                dependsOnServiceId: member,
                isRequired: edge.isRequired,
                declaredBy: 'group',
                sourceGroupId: edge.groupId,
            })
        }
    }

    const edges = [...merged.values()].sort((left, right) =>
        left.dependsOnServiceId < right.dependsOnServiceId
            ? -1
            : left.dependsOnServiceId > right.dependsOnServiceId
              ? 1
              : 0
    )

    return {
        edges,
        requiredServiceIds: edges
            .filter((edge) => edge.isRequired)
            .map((edge) => edge.dependsOnServiceId),
        optionalServiceIds: edges
            .filter((edge) => !edge.isRequired)
            .map((edge) => edge.dependsOnServiceId),
        inheritedCount: edges.filter((edge) => edge.declaredBy === 'group')
            .length,
    }
}
