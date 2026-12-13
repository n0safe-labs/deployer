import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * DEPLOY-080: a cascaded deploy respects the PERSISTED dependency graph (`service_dependencies`),
 * one wave at a time. These are the pure rules: order and blocking. No IO here, so the ordering is
 * testable without a database, and the caller (the deployment service) only supplies the edges.
 */

export type CascadeDependencyEdge = {
    /** The dependent service. */
    readonly serviceId: string
    /** The prerequisite it must be deployed after. */
    readonly dependsOnServiceId: string
    /** Required edges block their dependents when the prerequisite fails; optional edges do not. */
    readonly isRequired: boolean
    /**
     * PROJ-164: a `reuse`/`link-only` target (`shared`, `staging`, `external` mode) is NOT deployed by
     * the cascade — it is linked. Defaults to true so a plain dependency edge keeps today's behaviour.
     */
    readonly deployable?: boolean
}

export type CascadePlanNode = {
    readonly serviceId: string
    /**
     * True when at least one dependent edge is required, so a failure of this service must stop the
     * services that depend on it.
     */
    readonly isRequired: boolean
}

export type CascadePlan = {
    /** Dependency-first layers. The root is NOT a member of any wave: it deploys after the last one. */
    readonly waves: readonly (readonly CascadePlanNode[])[]
    readonly root: CascadePlanNode
    readonly edges: readonly CascadeDependencyEdge[]
}

function requiredIndex(edges: readonly CascadeDependencyEdge[]) {
    const required = new Set<string>()
    for (const edge of edges) {
        // A node is "required" when it is the prerequisite of a required edge.
        if (edge.isRequired) required.add(edge.dependsOnServiceId)
    }
    return required
}

/**
 * Plan the dependency-first waves for `rootServiceId` from the persisted edges.
 *
 * Fails loudly (`RuntimeInvalid`) on a cycle: a cyclic graph has no correct deploy order, and
 * deploying it in "some" order would be a lie. A self-edge is a cycle of one.
 */
export function planDeploymentCascade(input: {
    readonly rootServiceId: string
    readonly edges: readonly CascadeDependencyEdge[]
}): CascadePlan {
    const rootServiceId = input.rootServiceId
    const edges = input.edges.filter(
        (edge) =>
            edge.deployable !== false && // PROJ-164: a reused/linked target is never a wave member
            edge.serviceId !== edge.dependsOnServiceId && // self-edge: reported below as a cycle
            edge.serviceId.trim().length > 0 &&
            edge.dependsOnServiceId.trim().length > 0
    )
    const selfEdges = input.edges.filter(
        (edge) => edge.serviceId === edge.dependsOnServiceId
    )
    if (selfEdges.length > 0) {
        throw new RuntimeInvalid({
            reason: `Service '${rootServiceId}' cannot be deployed as a cascade: it depends on itself (${selfEdges[0]?.serviceId ?? rootServiceId})`,
        })
    }

    // Only what the root can reach is part of THIS run: unreachable edges belong to other stacks.
    const dependsOn = new Map<string, string[]>()
    for (const edge of edges) {
        const list = dependsOn.get(edge.serviceId) ?? []
        list.push(edge.dependsOnServiceId)
        dependsOn.set(edge.serviceId, list)
    }
    const reachable = new Set<string>()
    const pending = [rootServiceId]
    while (pending.length > 0) {
        const current = pending.pop()
        if (current === undefined) continue
        for (const dependency of dependsOn.get(current) ?? []) {
            if (reachable.has(dependency)) continue
            reachable.add(dependency)
            pending.push(dependency)
        }
    }

    const required = requiredIndex(edges)
    const nodes = [...reachable]
    const inDegree = new Map<string, number>()
    for (const node of nodes) {
        inDegree.set(
            node,
            (dependsOn.get(node) ?? []).filter((dependency) =>
                reachable.has(dependency)
            ).length
        )
    }

    const waves: CascadePlanNode[][] = []
    let remaining = nodes.length
    for (;;) {
        const layer = nodes
            .filter((node) => inDegree.get(node) === 0)
            .sort((a, b) => a.localeCompare(b))
        if (layer.length === 0) break
        for (const node of layer) inDegree.delete(node)
        for (const node of layer) {
            for (const edge of edges) {
                if (edge.dependsOnServiceId !== node) continue
                const degree = inDegree.get(edge.serviceId)
                if (degree !== undefined) {
                    inDegree.set(edge.serviceId, degree - 1)
                }
            }
            remaining--
        }
        waves.push(
            layer.map((serviceId) => ({
                serviceId,
                isRequired: required.has(serviceId),
            }))
        )
    }

    if (remaining > 0) {
        throw new RuntimeInvalid({
            reason: `Service dependency graph for '${rootServiceId}' has a cycle (${[...inDegree.keys()].sort().join(', ')}); it has no deploy order`,
        })
    }

    return {
        waves,
        root: {
            serviceId: rootServiceId,
            isRequired: required.has(rootServiceId),
        },
        edges,
    }
}

/**
 * The services a failure must stop: every dependent reachable through REQUIRED edges only.
 *
 * An optional dependent still deploys (its ordering is unchanged); it just does not inherit the
 * failure. This is the "partial-failure policy" the roadmap's required/optional split encodes.
 */
export function servicesBlockedBy(input: {
    readonly edges: readonly CascadeDependencyEdge[]
    /** The failed prerequisite(s). */
    readonly failedServiceIds: readonly string[]
}): string[] {
    const blocked = new Set<string>()
    const pending = [...input.failedServiceIds]
    while (pending.length > 0) {
        const failed = pending.shift()
        if (failed === undefined) continue
        for (const edge of input.edges) {
            if (!edge.isRequired) continue
            if (edge.dependsOnServiceId !== failed) continue
            if (blocked.has(edge.serviceId)) continue
            if (input.failedServiceIds.includes(edge.serviceId)) continue
            blocked.add(edge.serviceId)
            pending.push(edge.serviceId)
        }
    }
    return [...blocked].sort()
}

// ─── release sets (multi-service, multi-root) ────────────────────────────────

/** One service in a release-set wave. */
export type DeploymentReleaseSetPlanNode = {
    readonly serviceId: string
    /**
     * True when the service is a prerequisite of a REQUIRED edge (the same rule the single-root
     * cascade uses). The explicitly requested services are always `requested`; they are not
     * forced to required because a caller may name a service nobody depends on.
     */
    readonly isRequired: boolean
    /** True for a service the caller named, false for a service reached through the graph. */
    readonly requested: boolean
}

export type DeploymentReleaseSetPlan = {
    /**
     * Dependency-first layers. Unlike `planDeploymentCascade`, the explicitly requested services are
     * members of the waves (a release set reports every service it deploys), so the last wave is the
     * set of leaves that nothing else depends on.
     */
    readonly waves: readonly (readonly DeploymentReleaseSetPlanNode[])[]
}

/**
 * Plan the dependency-first waves for a whole release set.
 *
 * The member set is the CLOSURE of `serviceIds` over the persisted edges: the requested services
 * plus everything they transitively depend on. Edges whose target is reused/linked
 * (`deployable: false`) are linked, never ordered, exactly as in `planDeploymentCascade`. A cycle
 * (a self-edge included) is refused instead of picking an order; inside one wave the order is
 * lexicographic so the plan of the same graph is always the same list.
 */
export function planDeploymentReleaseSet(input: {
    readonly serviceIds: readonly string[]
    readonly edges: readonly CascadeDependencyEdge[]
}): DeploymentReleaseSetPlan {
    const requested = [...new Set(input.serviceIds)].filter(
        (serviceId) => serviceId.trim().length > 0
    )
    if (requested.length === 0) return { waves: [] }

    const selfEdges = input.edges.filter(
        (edge) => edge.serviceId === edge.dependsOnServiceId
    )
    if (selfEdges.length > 0) {
        const selfServiceId =
            selfEdges[0]?.serviceId ?? requested[0] ?? 'unknown service'
        throw new RuntimeInvalid({
            reason: `Service '${selfServiceId}' cannot be deployed in a release set: it depends on itself`,
        })
    }

    // Same filter as `planDeploymentCascade`: a reused/linked target is never a wave member, an
    // empty endpoint is noise, and a duplicate persisted edge must not look like two dependencies.
    const seenEdges = new Set<string>()
    const edges = input.edges.filter((edge) => {
        if (edge.deployable === false) return false
        if (
            edge.serviceId.trim().length === 0 ||
            edge.dependsOnServiceId.trim().length === 0
        ) {
            return false
        }
        if (edge.serviceId === edge.dependsOnServiceId) return false
        const key = `${edge.serviceId}\u0000${edge.dependsOnServiceId}`
        if (seenEdges.has(key)) return false
        seenEdges.add(key)
        return true
    })

    const dependsOn = new Map<string, string[]>()
    for (const edge of edges) {
        const list = dependsOn.get(edge.serviceId) ?? []
        list.push(edge.dependsOnServiceId)
        dependsOn.set(edge.serviceId, list)
    }

    // The closure of the requested services: everything this set can deploy, each service once.
    const nodes = new Set<string>(requested)
    const pending = [...requested]
    while (pending.length > 0) {
        const current = pending.pop()
        if (current === undefined) continue
        for (const dependency of dependsOn.get(current) ?? []) {
            if (nodes.has(dependency)) continue
            nodes.add(dependency)
            pending.push(dependency)
        }
    }

    const requestedSet = new Set(requested)
    const required = new Set<string>()
    for (const edge of edges) {
        if (edge.isRequired) required.add(edge.dependsOnServiceId)
    }

    const inDegree = new Map<string, number>()
    for (const node of nodes) {
        inDegree.set(node, (dependsOn.get(node) ?? []).length)
    }

    const waves: DeploymentReleaseSetPlanNode[][] = []
    let remaining = nodes.size
    for (;;) {
        const layer = [...nodes]
            .filter((node) => inDegree.get(node) === 0)
            .sort((a, b) => a.localeCompare(b))
        if (layer.length === 0) break
        for (const node of layer) inDegree.delete(node)
        for (const node of layer) {
            for (const edge of edges) {
                if (edge.dependsOnServiceId !== node) continue
                const degree = inDegree.get(edge.serviceId)
                if (degree !== undefined) {
                    inDegree.set(edge.serviceId, degree - 1)
                }
            }
            remaining--
        }
        waves.push(
            layer.map((serviceId) => ({
                serviceId,
                isRequired: required.has(serviceId),
                requested: requestedSet.has(serviceId),
            }))
        )
    }

    if (remaining > 0) {
        throw new RuntimeInvalid({
            reason: `Release-set dependency graph has a cycle (${[...inDegree.keys()].sort().join(', ')}); it has no deploy order`,
        })
    }

    return { waves }
}
