import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import { cascadeDisposition } from '@deployer/project-contracts/modules/service/dependencies/shared'

/**
 * PROJ-091 + PROJ-164: turn stored dependency edges into a deployable graph.
 *
 * Ordering is dependency-first (Kahn over the transitive closure rooted at the
 * consumer). PROJ-164 adds a second axis: an edge's `mode` says whether the
 * cascade DEPLOYS that target, REUSES an existing environment, or only LINKS an
 * external system. Only deployed targets are ordered and gated; a `staging`
 * target is not "missing" when inactive, because this run never deploys it.
 */

export type DependencyGraphEdge = {
    serviceId: string
    serviceName: string
    dependsOnServiceId: string
    dependsOnName: string
    isRequired: boolean
    /** Whether the target service is active (pre-164 gating signal). */
    dependsOnIsActive: boolean
    targetConfig: ServiceDependencyTargetConfig
}

export type ResolvedDependencyGraph = {
    serviceId: string
    order: string[]
    waves: string[][]
    requiredServiceIds: string[]
    optionalServiceIds: string[]
    inactiveRequiredServiceIds: string[]
    reusedServiceIds: string[]
    externalServiceIds: string[]
    edges: (DependencyGraphEdge & {
        disposition: 'deploy' | 'reuse' | 'link-only'
    })[]
    hasCycle: boolean
}

function byId(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Resolve the graph rooted at `serviceId`. Edges must all belong to the same
 * project (the service layer enforces that on write); edges outside the
 * transitive closure are ignored.
 */
export function resolveDependencyGraph(input: {
    serviceId: string
    edges: readonly DependencyGraphEdge[]
}): ResolvedDependencyGraph {
    const { serviceId } = input
    const adjacency = new Map<string, DependencyGraphEdge[]>()
    for (const edge of input.edges) {
        const list = adjacency.get(edge.serviceId) ?? []
        list.push(edge)
        adjacency.set(edge.serviceId, list)
    }

    // Transitive closure, dependency-first traversal. A visited set makes a
    // legacy cycle terminate instead of hanging the request.
    const closure = new Set<string>([serviceId])
    const queue = [serviceId]
    const closureEdges = new Map<string, DependencyGraphEdge[]>()
    while (queue.length > 0) {
        const current = queue.shift()
        if (!current) continue
        const edges = adjacency.get(current) ?? []
        closureEdges.set(current, edges)
        for (const edge of edges) {
            if (!closure.has(edge.dependsOnServiceId)) {
                closure.add(edge.dependsOnServiceId)
                queue.push(edge.dependsOnServiceId)
            }
        }
    }

    const edges = [...closureEdges.values()]
        .flat()
        .map((edge) => ({
            ...edge,
            disposition: cascadeDisposition(edge.targetConfig.mode),
        }))
        .sort((a, b) =>
            a.serviceId === b.serviceId
                ? byId(a.dependsOnServiceId, b.dependsOnServiceId)
                : byId(a.serviceId, b.serviceId)
        )

    const deployedEdges = edges.filter((edge) => edge.disposition === 'deploy')
    const deployedAdjacency = new Map<string, string[]>()
    for (const edge of deployedEdges) {
        const list = deployedAdjacency.get(edge.serviceId) ?? []
        list.push(edge.dependsOnServiceId)
        deployedAdjacency.set(edge.serviceId, list)
    }

    // The consumer is always part of its own cascade, even when every edge is
    // reuse/link-only: the run still deploys the root.
    const nodes = new Set<string>([serviceId])
    for (const edge of deployedEdges) {
        nodes.add(edge.serviceId)
        nodes.add(edge.dependsOnServiceId)
    }

    const remainingDependencies = new Map<string, number>()
    for (const node of nodes) {
        remainingDependencies.set(
            node,
            (deployedAdjacency.get(node) ?? []).length
        )
    }

    const order: string[] = []
    const waves: string[][] = []
    const processed = new Set<string>()
    while (processed.size < nodes.size) {
        const wave = [...nodes]
            .filter(
                (node) =>
                    !processed.has(node) &&
                    (remainingDependencies.get(node) ?? 0) === 0
            )
            .sort(byId)
        if (wave.length === 0) break
        waves.push(wave)
        for (const node of wave) {
            processed.add(node)
            order.push(node)
        }
        for (const node of nodes) {
            const count = remainingDependencies.get(node)
            if (count === undefined) continue
            const removed = (deployedAdjacency.get(node) ?? []).filter(
                (dependency) => processed.has(dependency)
            ).length
            remainingDependencies.set(
                node,
                (deployedAdjacency.get(node) ?? []).length - removed
            )
        }
    }

    // A legacy cycle leaves nodes unprocessed. Append them deterministically so
    // the response stays complete, and let `hasCycle` make deploy refuse.
    const hasCycle = processed.size < nodes.size
    if (hasCycle) {
        const leftovers = [...nodes]
            .filter((node) => !processed.has(node))
            .sort(byId)
        waves.push(leftovers)
        order.push(...leftovers)
    }

    const deployedNodeIds = new Set(order)
    const requiredServiceIds = new Set<string>()
    const optionalServiceIds = new Set<string>()
    for (const edge of edges) {
        if (
            edge.disposition !== 'deploy' ||
            !deployedNodeIds.has(edge.dependsOnServiceId)
        ) {
            continue
        }
        if (edge.isRequired) requiredServiceIds.add(edge.dependsOnServiceId)
        else optionalServiceIds.add(edge.dependsOnServiceId)
    }
    const rootIsTarget = (id: string) => id === serviceId
    for (const target of [...requiredServiceIds]) {
        if (rootIsTarget(target)) requiredServiceIds.delete(target)
    }

    const inactiveRequiredServiceIds = edges
        .filter(
            (edge) =>
                edge.disposition === 'deploy' &&
                edge.isRequired &&
                requiredServiceIds.has(edge.dependsOnServiceId) &&
                !edge.dependsOnIsActive
        )
        .map((edge) => edge.dependsOnServiceId)

    return {
        serviceId,
        order,
        waves,
        requiredServiceIds: [...requiredServiceIds].sort(byId),
        optionalServiceIds: [...optionalServiceIds]
            .filter((id) => !requiredServiceIds.has(id))
            .sort(byId),
        inactiveRequiredServiceIds: [
            ...new Set(inactiveRequiredServiceIds),
        ].sort(byId),
        reusedServiceIds: [
            ...new Set(
                edges
                    .filter((edge) => edge.disposition === 'reuse')
                    .map((edge) => edge.dependsOnServiceId)
            ),
        ].sort(byId),
        externalServiceIds: [
            ...new Set(
                edges
                    .filter((edge) => edge.disposition === 'link-only')
                    .map((edge) => edge.dependsOnServiceId)
            ),
        ].sort(byId),
        edges,
        hasCycle,
    }
}

/**
 * Direct required dependents of a service: services whose stored edge marks
 * this service required. Deleting it would break their cascade, so the delete
 * is refused until those edges are removed or made optional.
 */
export function requiredDependents(
    serviceId: string,
    edges: readonly DependencyGraphEdge[]
): DependencyGraphEdge[] {
    return edges
        .filter(
            (edge) => edge.dependsOnServiceId === serviceId && edge.isRequired
        )
        .sort((a, b) => byId(a.serviceId, b.serviceId))
}
