import { isRecord } from '@n0safe-labs/type-guards'

import type { PlanEntitlements } from '@deployer/contracts-entities'

import type { RuntimeQuotaResource } from '../../../../core/runtime.errors'
import {
    evaluateDeploymentQuota,
    parseCpuMillicores,
    parseMemoryBytes,
    projectQuotaFromSettings,
} from '../../../metering/quota.policy'

/**
 * I02 Feature 4 — pure fleet allocation/capacity and project quota admission.
 *
 * The runtime resolves a deployment's placement and project context before it
 * issues workload credentials or hands a service to Swarm. This module is the
 * one decision table for that admission:
 *
 * - enabled `cluster_server_allocations` are the server-node capacity ledger;
 *   a node needs an enabled allocation once any allocation row exists;
 * - the allocation is capped by the node's `maxCpuMillicores` / `maxMemoryMb`
 *   ceilings, and existing workload reservations count against what remains;
 * - paused/draining/cordoned nodes never admit new work;
 * - the project's quota policy (`projectQuotaFromSettings` +
 *   `evaluateDeploymentQuota`) bounds the request;
 * - a missing ceiling is a dependency refusal (`node_capacity_unknown`), not a
 *   guessed zero.
 *
 * No database, Effect or Docker dependency lives here so the same rules can
 * run in the credential placement resolver, the Swarm runner and unit specs.
 */

export type FleetAdmissionRefusalCode =
    | 'allocation_disabled'
    | 'allocation_exceeded'
    | 'node_capacity_unknown'
    | 'node_cordoned'
    | 'node_draining'
    | 'quota_exceeded'
    | 'admission_dependency_missing'

export type FleetAdmissionResource =
    RuntimeQuotaResource | 'cpu' | 'memory' | 'services'

export type FleetAdmissionRefusal = {
    readonly code: FleetAdmissionRefusalCode
    readonly reason: string
    readonly nodeId?: string
    readonly allocationId?: string
    readonly resource?: FleetAdmissionResource
    readonly requested?: number
    readonly limit?: number
    readonly available?: number
    readonly dependency?: string
    readonly manualPath?: string
}

export type FleetAdmissionClusterNode = {
    readonly nodeId: string
    readonly swarmNodeId?: string | null
    readonly displayName?: string | null
    readonly hostname?: string | null
    readonly role?: string | null
    readonly swarmRole?: string | null
    readonly labels?: Readonly<Record<string, string>> | null
    readonly metadata?: Readonly<Record<string, unknown>> | null
    readonly status?: string | null
    readonly healthy?: boolean | null
    readonly availability?: string | null
    readonly capabilities?: unknown
    readonly serverUrl?: string | null
    readonly maxCpuMillicores?: number | null
    readonly maxMemoryMb?: number | null
}

export type FleetServerAllocation = {
    readonly allocationId?: string
    readonly serverNodeId: string
    readonly allocationMode?: string
    readonly cpuMillicores: number
    readonly memoryMb: number
    readonly maxServices: number | null
    readonly isEnabled: boolean
}

export type FleetNodeDrainState = {
    readonly nodeId: string
    readonly swarmNodeId?: string | null
    readonly state: string
}

export type FleetNodeReservation = {
    readonly nodeId: string
    readonly cpuMillicores: number
    readonly memoryMb: number
    readonly services?: number
}

export type FleetProjectQuotaPlan = Pick<
    PlanEntitlements,
    'services' | 'storageBytes' | 'deploysPerMonth'
>

export type FleetProjectQuotaUsage = {
    /** Other services already in the project (the current service excluded). */
    readonly services?: number | null
    readonly storageBytes?: number | null
    readonly deploysThisMonth?: number | null
}

export type FleetProjectQuotaAdmission = {
    readonly settings: Readonly<Record<string, unknown>> | null | undefined
    readonly plan?: FleetProjectQuotaPlan | null
    readonly usage?: FleetProjectQuotaUsage | null
}

export type FleetAdmissionSnapshot = {
    readonly allocations: readonly FleetServerAllocation[]
    readonly drainStates?: readonly FleetNodeDrainState[]
    readonly reservations?: readonly FleetNodeReservation[]
    readonly quota?: FleetProjectQuotaAdmission | null
}

export type FleetAdmissionWorkload = {
    /** Per-replica CPU request in millicores. */
    readonly cpuMillicores: number
    /** Per-replica memory request in MiB. */
    readonly memoryMb: number
    readonly replicas?: number
    readonly services?: number
}

export type FleetNodeAdmissionResult = {
    readonly nodeId: string
    readonly allowed: boolean
    readonly refusal: FleetAdmissionRefusal | null
}

export type FleetAdmissionDecision = {
    readonly allowedNodeIds: readonly string[]
    readonly refusals: readonly FleetAdmissionRefusal[]
}

const nonNegativeFinite = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : null

const metadataOf = (
    node: FleetAdmissionClusterNode
): Readonly<Record<string, unknown>> =>
    isRecord(node.metadata) ? node.metadata : {}

const labelsOf = (
    node: FleetAdmissionClusterNode
): Readonly<Record<string, string>> =>
    isRecord(node.labels)
        ? (node.labels as Readonly<Record<string, string>>)
        : {}

const availabilityOf = (node: FleetAdmissionClusterNode): string | null => {
    const candidates: unknown[] = [
        node.availability,
        metadataOf(node).availability,
        labelsOf(node).availability,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim().length > 0) {
            return candidate.trim().toLowerCase()
        }
    }
    return null
}

const drainStateOf = (
    node: FleetAdmissionClusterNode,
    snapshot: FleetAdmissionSnapshot
): string | null => {
    for (const state of snapshot.drainStates ?? []) {
        if (state.state !== 'paused' && state.state !== 'draining') continue
        const sameNode =
            state.nodeId === node.nodeId ||
            (node.swarmNodeId !== null &&
                node.swarmNodeId !== undefined &&
                state.nodeId === node.swarmNodeId) ||
            (state.swarmNodeId !== null &&
                state.swarmNodeId !== undefined &&
                (state.swarmNodeId === node.nodeId ||
                    (node.swarmNodeId !== null &&
                        node.swarmNodeId !== undefined &&
                        state.swarmNodeId === node.swarmNodeId)))
        if (sameNode) return state.state
    }
    return null
}

const allocationEnforcementActive = (
    snapshot: FleetAdmissionSnapshot
): boolean => snapshot.allocations.length > 0

function blockedNodeRefusal(
    node: FleetAdmissionClusterNode,
    snapshot: FleetAdmissionSnapshot
): FleetAdmissionRefusal | null {
    const availability = availabilityOf(node)
    const drainState = drainStateOf(node, snapshot)
    if (
        node.status === 'draining' ||
        availability === 'drain' ||
        availability === 'draining' ||
        drainState === 'draining'
    ) {
        return {
            code: 'node_draining',
            nodeId: node.nodeId,
            reason: `Fleet admission refused (node_draining): node '${node.nodeId}' is draining and accepts no new workloads.`,
            manualPath: `Activate node '${node.nodeId}' in Fleet nodes before deploying to it.`,
        }
    }
    const unavailableReason: string[] = []
    if (node.status !== 'active') {
        unavailableReason.push(
            `status is '${String(node.status ?? 'unknown')}'`
        )
    }
    if (node.healthy !== true) unavailableReason.push('health is not healthy')
    if (
        availability !== null &&
        availability !== 'active' &&
        availability !== 'drain' &&
        availability !== 'draining'
    ) {
        unavailableReason.push(`availability is '${availability}'`)
    }
    if (drainState === 'paused') {
        unavailableReason.push('operator drain state is paused (cordoned)')
    }
    if (unavailableReason.length === 0) return null
    return {
        code: 'node_cordoned',
        nodeId: node.nodeId,
        reason: `Fleet admission refused (node_cordoned): node '${node.nodeId}' cannot accept workloads (${unavailableReason.join('; ')}).`,
        manualPath: `Resume/uncordon node '${node.nodeId}' in Fleet nodes and ensure it is active and healthy.`,
    }
}

function reservationTotalsForNode(
    node: FleetAdmissionClusterNode,
    snapshot: FleetAdmissionSnapshot
): { cpuMillicores: number; memoryMb: number; services: number } {
    let cpuMillicores = 0
    let memoryMb = 0
    let services = 0
    for (const reservation of snapshot.reservations ?? []) {
        const matches =
            reservation.nodeId === node.nodeId ||
            (node.swarmNodeId !== null &&
                node.swarmNodeId !== undefined &&
                reservation.nodeId === node.swarmNodeId)
        if (!matches) continue
        cpuMillicores += Math.max(0, reservation.cpuMillicores ?? 0)
        memoryMb += Math.max(0, reservation.memoryMb ?? 0)
        services += Math.max(0, reservation.services ?? 1)
    }
    return { cpuMillicores, memoryMb, services }
}

/**
 * Evaluate one node against the enabled allocation, its ceiling, existing
 * reservations and drain/cordon state. Returns `refusal: null` when allowed.
 */
export function evaluateFleetNodeAdmission(
    node: FleetAdmissionClusterNode,
    snapshot: FleetAdmissionSnapshot,
    workload: FleetAdmissionWorkload
): FleetNodeAdmissionResult {
    const blocked = blockedNodeRefusal(node, snapshot)
    if (blocked !== null) {
        return { nodeId: node.nodeId, allowed: false, refusal: blocked }
    }
    if (!allocationEnforcementActive(snapshot)) {
        return { nodeId: node.nodeId, allowed: true, refusal: null }
    }

    const allocation = snapshot.allocations.find(
        (candidate) =>
            candidate.serverNodeId === node.nodeId ||
            (node.swarmNodeId !== null &&
                node.swarmNodeId !== undefined &&
                candidate.serverNodeId === node.swarmNodeId)
    )
    if (allocation === undefined) {
        return {
            nodeId: node.nodeId,
            allowed: false,
            refusal: {
                code: 'allocation_disabled',
                nodeId: node.nodeId,
                reason: `Fleet admission refused (allocation_disabled): node '${node.nodeId}' has no cluster_server_allocations row; create or enable an allocation before deploying to it.`,
                manualPath: `Create an enabled server allocation for node '${node.nodeId}' in Fleet, then retry.`,
            },
        }
    }
    if (!allocation.isEnabled) {
        return {
            nodeId: node.nodeId,
            allowed: false,
            refusal: {
                code: 'allocation_disabled',
                nodeId: node.nodeId,
                ...(allocation.allocationId === undefined
                    ? {}
                    : { allocationId: allocation.allocationId }),
                reason: `Fleet admission refused (allocation_disabled): the cluster_server_allocations row for node '${node.nodeId}' is disabled.`,
                manualPath: `Enable the server allocation for node '${node.nodeId}' in Fleet, then retry.`,
            },
        }
    }

    const maxCpuMillicores = nonNegativeFinite(node.maxCpuMillicores)
    const maxMemoryMb = nonNegativeFinite(node.maxMemoryMb)
    if (maxCpuMillicores === null || maxMemoryMb === null) {
        const missing: string[] = []
        const dependencies: string[] = []
        if (maxCpuMillicores === null) {
            missing.push('maxCpuMillicores')
            dependencies.push('cluster_nodes.maxCpuMillicores')
        }
        if (maxMemoryMb === null) {
            missing.push('maxMemoryMb')
            dependencies.push('cluster_nodes.maxMemoryMb')
        }
        return {
            nodeId: node.nodeId,
            allowed: false,
            refusal: {
                code: 'node_capacity_unknown',
                nodeId: node.nodeId,
                dependency: dependencies.join(', '),
                reason: `Fleet admission refused (node_capacity_unknown): node '${node.nodeId}' has no ${missing.join(' or ')} capacity ceiling; the allocation cannot be bounded against an unknown ceiling.`,
                manualPath: `Set the node's ${missing.join(' and ')} in Fleet node capacity settings, then retry.`,
            },
        }
    }

    const effectiveCpu = Math.min(
        Math.max(0, allocation.cpuMillicores),
        maxCpuMillicores
    )
    const effectiveMemory = Math.min(
        Math.max(0, allocation.memoryMb),
        maxMemoryMb
    )
    const reserved = reservationTotalsForNode(node, snapshot)
    const availableCpu = Math.max(0, effectiveCpu - reserved.cpuMillicores)
    const availableMemory = Math.max(0, effectiveMemory - reserved.memoryMb)
    const replicas =
        workload.replicas === undefined ? 1 : Math.max(0, workload.replicas)
    const requestedCpu = Math.max(0, workload.cpuMillicores) * replicas
    const requestedMemory = Math.max(0, workload.memoryMb) * replicas
    const requestedServices = Math.max(1, workload.services ?? 1)
    const allocationId = allocation.allocationId

    if (allocation.cpuMillicores <= 0 || requestedCpu > availableCpu) {
        return {
            nodeId: node.nodeId,
            allowed: false,
            refusal: {
                code: 'allocation_exceeded',
                nodeId: node.nodeId,
                ...(allocationId === undefined ? {} : { allocationId }),
                resource: 'cpu',
                requested: requestedCpu,
                limit: effectiveCpu,
                available: availableCpu,
                reason:
                    allocation.cpuMillicores <= 0
                        ? `Fleet admission refused (allocation_exceeded): node '${node.nodeId}' has a zero CPU allocation, so it cannot host this workload.`
                        : `Fleet admission refused (allocation_exceeded): deployment requests ${String(requestedCpu)}m CPU on node '${node.nodeId}', above the ${String(availableCpu)}m available (ceiling ${String(maxCpuMillicores)}m, allocation ${String(allocation.cpuMillicores)}m, reserved ${String(reserved.cpuMillicores)}m).`,
                manualPath: `Raise node '${node.nodeId}' CPU allocation/ceiling or reduce the workload CPU request, then retry.`,
            },
        }
    }
    if (allocation.memoryMb <= 0 || requestedMemory > availableMemory) {
        return {
            nodeId: node.nodeId,
            allowed: false,
            refusal: {
                code: 'allocation_exceeded',
                nodeId: node.nodeId,
                ...(allocationId === undefined ? {} : { allocationId }),
                resource: 'memory',
                requested: requestedMemory,
                limit: effectiveMemory,
                available: availableMemory,
                reason:
                    allocation.memoryMb <= 0
                        ? `Fleet admission refused (allocation_exceeded): node '${node.nodeId}' has a zero memory allocation, so it cannot host this workload.`
                        : `Fleet admission refused (allocation_exceeded): deployment requests ${String(requestedMemory)} MiB memory on node '${node.nodeId}', above the ${String(availableMemory)} MiB available (ceiling ${String(maxMemoryMb)} MiB, allocation ${String(allocation.memoryMb)} MiB, reserved ${String(reserved.memoryMb)} MiB).`,
                manualPath: `Raise node '${node.nodeId}' memory allocation/ceiling or reduce the workload memory request, then retry.`,
            },
        }
    }
    if (allocation.maxServices !== null) {
        const maxServices = Math.max(0, allocation.maxServices)
        const usedServices = reserved.services
        if (usedServices + requestedServices > maxServices) {
            return {
                nodeId: node.nodeId,
                allowed: false,
                refusal: {
                    code: 'allocation_exceeded',
                    nodeId: node.nodeId,
                    ...(allocationId === undefined ? {} : { allocationId }),
                    resource: 'services',
                    requested: usedServices + requestedServices,
                    limit: maxServices,
                    available: Math.max(0, maxServices - usedServices),
                    reason: `Fleet admission refused (allocation_exceeded): node '${node.nodeId}' allows ${String(maxServices)} service(s), ${String(usedServices)} already reserved and this deployment adds ${String(requestedServices)}.`,
                    manualPath: `Raise maxServices on node '${node.nodeId}' allocation or remove another workload, then retry.`,
                },
            }
        }
    }
    return { nodeId: node.nodeId, allowed: true, refusal: null }
}

/**
 * Evaluate every candidate node. Nodes that admit the workload are returned
 * in the input order; every refused node carries its typed refusal.
 */
export function evaluateFleetAdmission(input: {
    readonly nodes: readonly FleetAdmissionClusterNode[]
    readonly snapshot: FleetAdmissionSnapshot
    readonly workload: FleetAdmissionWorkload
}): FleetAdmissionDecision {
    const allowedNodeIds: string[] = []
    const refusals: FleetAdmissionRefusal[] = []
    const seen = new Set<string>()
    for (const node of input.nodes) {
        if (seen.has(node.nodeId)) continue
        seen.add(node.nodeId)
        const result = evaluateFleetNodeAdmission(
            node,
            input.snapshot,
            input.workload
        )
        if (result.allowed) {
            allowedNodeIds.push(node.nodeId)
        } else if (result.refusal !== null) {
            refusals.push(result.refusal)
        }
    }
    return { allowedNodeIds, refusals }
}

/**
 * Evaluate the project quota policy against one deployment request.
 *
 * `usage.services` counts OTHER services already in the project, so adding
 * this deployment's service (`workload.services`, default 1) is measured
 * against `maxServicesPerProject` / the plan's service entitlement.
 * CPU/memory/replica limits are per-service ceilings (the existing deploy
 * quota semantics). A missing measurement is skipped, never guessed as zero.
 */
export function evaluateFleetProjectQuota(input: {
    readonly settings: FleetProjectQuotaAdmission['settings']
    readonly plan?: FleetProjectQuotaAdmission['plan']
    readonly usage?: FleetProjectQuotaAdmission['usage']
    readonly workload: FleetAdmissionWorkload
}): FleetAdmissionRefusal | null {
    const policy = projectQuotaFromSettings(
        input.settings ?? null,
        input.plan ?? null
    )
    const usage = input.usage ?? {}
    const requestedServices = Math.max(1, input.workload.services ?? 1)

    if (
        policy.services !== null &&
        typeof usage.services === 'number' &&
        usage.services + requestedServices > policy.services
    ) {
        const requested = Math.max(0, usage.services) + requestedServices
        return {
            code: 'quota_exceeded',
            resource: 'services',
            requested,
            limit: policy.services,
            reason: `Fleet admission refused (quota_exceeded): this project would hold ${String(requested)} service(s), above its quota of ${String(policy.services)}. Delete a service or ask an administrator to raise the quota.`,
        }
    }

    const replicas =
        input.workload.replicas === undefined
            ? 1
            : Math.max(0, input.workload.replicas)
    const violation = evaluateDeploymentQuota(policy, {
        cpuMillicores: Math.max(0, input.workload.cpuMillicores),
        memoryMb: Math.max(0, input.workload.memoryMb),
        replicas,
        measuredStorageBytes:
            typeof usage.storageBytes === 'number' ? usage.storageBytes : null,
        deploysThisMonth:
            typeof usage.deploysThisMonth === 'number'
                ? usage.deploysThisMonth
                : null,
    })
    if (violation === null) return null
    return {
        code: 'quota_exceeded',
        resource: violation.resource,
        requested: violation.requested,
        limit: violation.limit,
        reason: `Fleet admission refused (quota_exceeded): ${violation.reason}`,
    }
}

const cpuMillicoresFromEffectiveValue = (value: unknown): number | null => {
    if (typeof value === 'string') return parseCpuMillicores(value)
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return Math.round(value * 1000)
    }
    return null
}

const memoryMbFromEffectiveValue = (value: unknown): number | null => {
    if (typeof value === 'string') {
        const bytes = parseMemoryBytes(value)
        return bytes === null ? null : Math.ceil(bytes / 1_048_576)
    }
    return null
}

function unwrapManifestRecord(input: unknown): Record<string, unknown> | null {
    if (!isRecord(input)) return null
    if (isRecord(input.manifest)) return input.manifest
    if (isRecord(input.releaseManifest)) return input.releaseManifest
    return input
}

/**
 * Extract the workload resource request sealed in a deployment manifest.
 * `plan.runtimeRunnerOptions` carries the resolved per-replica CPU/memory and
 * desired replica count; `effectiveConfig.resources` is the saved fallback for
 * older manifests. Missing values stay zero/one rather than inventing limits.
 */
export function extractFleetAdmissionWorkload(
    manifestRecord: unknown
): FleetAdmissionWorkload {
    const manifest = unwrapManifestRecord(manifestRecord)
    if (manifest === null) {
        return { cpuMillicores: 0, memoryMb: 0, replicas: 1, services: 1 }
    }
    const plan = isRecord(manifest.plan) ? manifest.plan : null
    const runtimeOptions =
        plan !== null && isRecord(plan.runtimeRunnerOptions)
            ? plan.runtimeRunnerOptions
            : null
    const effectiveConfig = isRecord(manifest.effectiveConfig)
        ? manifest.effectiveConfig
        : null
    const resources =
        effectiveConfig !== null && isRecord(effectiveConfig.resources)
            ? effectiveConfig.resources
            : null

    const cpuShares = nonNegativeFinite(runtimeOptions?.cpuShares)
    const memoryLimitBytes = nonNegativeFinite(runtimeOptions?.memoryLimitBytes)
    const cpuMillicores =
        cpuShares !== null && cpuShares > 0
            ? Math.round(cpuShares * 1000)
            : (cpuMillicoresFromEffectiveValue(resources?.cpu) ?? 0)
    const memoryMb =
        memoryLimitBytes !== null && memoryLimitBytes > 0
            ? Math.ceil(memoryLimitBytes / 1_048_576)
            : (memoryMbFromEffectiveValue(resources?.memory) ?? 0)
    const replicasValue = nonNegativeFinite(runtimeOptions?.replicas)
    const replicas = replicasValue === null ? 1 : Math.floor(replicasValue)
    return { cpuMillicores, memoryMb, replicas, services: 1 }
}
