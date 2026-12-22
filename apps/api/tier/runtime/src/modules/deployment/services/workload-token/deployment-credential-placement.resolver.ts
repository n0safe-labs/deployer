import { isRecord } from '@n0safe-labs/type-guards'
import type { EffectHostShape } from '@deployer/nest-effect'

import {
    evaluateFleetAdmission,
    evaluateFleetProjectQuota,
    extractFleetAdmissionWorkload,
} from './deployment-fleet-admission.rules'
import type {
    FleetAdmissionClusterNode,
    FleetAdmissionSnapshot,
} from './deployment-fleet-admission.rules'
import {
    loadFleetAdmissionSnapshotEffect,
    loadFleetClusterNodesEffect,
} from './deployment-fleet-admission.loader'
import {
    fleetAdmissionErrorForRefusal,
    WorkloadCredentialTargetError,
} from './workload-credential-lifecycle.errors'
import { WorkloadCredentialSyncError } from './workload-token.errors'

export type PersistedDeploymentPlacement = {
    readonly constraints: readonly string[]
    readonly strategy?: 'spread' | 'none'
}

export type ParsedPlacementConstraint = {
    readonly raw: string
    readonly key: 'node.id' | 'node.hostname' | 'node.role' | 'node.label'
    readonly label?: string
    readonly operator: '==' | '!='
    readonly value: string
}

export type PlacementClusterNode = FleetAdmissionClusterNode

type NormalizedClusterNode = {
    readonly nodeId: string
    readonly swarmNodeId: string | null
    readonly hostname: string | null
    readonly role: string | null
    readonly labels: Readonly<Record<string, string>>
    readonly availability: string | null
}

export type DeploymentManifestPlacementRepository = {
    readonly findDeploymentManifest?: (
        deploymentId: string
    ) => Promise<unknown | null>
    readonly findById?: (
        deploymentId: string
    ) => Promise<{ readonly releaseManifest?: unknown } | null>
}

const describeError = (error: unknown): string => {
    if (error instanceof Error && error.message.length > 0) return error.message
    if (typeof error === 'string' && error.length > 0) return error
    return 'the dependency is unavailable'
}

const nonEmptyString = (value: unknown): string | null =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

const stringRecord = (value: unknown): Readonly<Record<string, string>> => {
    if (!isRecord(value)) return {}
    const record: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') record[key] = entry
    }
    return record
}

function unwrapManifest(input: unknown): Record<string, unknown> | null {
    if (!isRecord(input)) return null
    if (isRecord(input.manifest)) return input.manifest
    if (isRecord(input.releaseManifest)) return input.releaseManifest
    return input
}

/**
 * Read the placement recorded in a sealed release manifest / deployment row.
 * Returns null when the deployment has no placement constraints so the legacy
 * local admin-socket fallback remains available for pre-placement deployments.
 */
export function extractPersistedPlacement(
    manifestRecord: unknown
): PersistedDeploymentPlacement | null {
    const manifest = unwrapManifest(manifestRecord)
    if (manifest === null) return null
    const plan = isRecord(manifest.plan) ? manifest.plan : null
    const runnerOptions =
        plan !== null && isRecord(plan.runtimeRunnerOptions)
            ? plan.runtimeRunnerOptions
            : null
    const effectiveConfig = isRecord(manifest.effectiveConfig)
        ? manifest.effectiveConfig
        : null
    const rawCandidates: unknown[] = []
    if (runnerOptions !== null && runnerOptions.placement !== undefined) {
        rawCandidates.push(runnerOptions.placement)
    }
    if (effectiveConfig !== null && effectiveConfig.placement !== undefined) {
        rawCandidates.push(effectiveConfig.placement)
    }
    for (const candidate of rawCandidates) {
        if (!isRecord(candidate)) continue
        const rawConstraints = candidate.constraints
        if (rawConstraints === undefined) continue
        if (!Array.isArray(rawConstraints)) {
            throw new WorkloadCredentialTargetError({
                reason: 'placement constraints must be an array of constraint strings',
            })
        }
        const constraints: string[] = []
        for (const entry of rawConstraints) {
            if (typeof entry !== 'string' || entry.trim().length === 0) {
                throw new WorkloadCredentialTargetError({
                    reason: `malformed placement constraint '${String(entry)}'`,
                })
            }
            constraints.push(entry.trim())
        }
        if (constraints.length === 0) continue
        const strategy =
            candidate.strategy === 'spread'
                ? ('spread' as const)
                : candidate.strategy === 'none'
                  ? ('none' as const)
                  : undefined
        return {
            constraints,
            ...(strategy === undefined ? {} : { strategy }),
        }
    }
    return null
}

const CONSTRAINT_PATTERN =
    /^(node\.id|node\.hostname|node\.role|node\.labels\.([^\s=!]+))\s*(==|!=)\s*(.+)$/

export function parsePlacementConstraint(
    raw: string
): ParsedPlacementConstraint {
    const trimmed = raw.trim()
    const match = CONSTRAINT_PATTERN.exec(trimmed)
    if (match === null) {
        throw new WorkloadCredentialTargetError({
            reason: `unsupported or malformed placement constraint '${raw}'`,
        })
    }
    const keyToken = match[1] ?? ''
    const operator = match[3]
    let value = (match[4] ?? '').trim()
    if (
        (operator !== '==' && operator !== '!=') ||
        value.length === 0 ||
        value.startsWith('=') ||
        value.startsWith('!')
    ) {
        throw new WorkloadCredentialTargetError({
            reason: `unsupported or malformed placement constraint '${raw}'`,
        })
    }
    if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
    ) {
        value = value.slice(1, -1).trim()
    }
    if (value.length === 0) {
        throw new WorkloadCredentialTargetError({
            reason: `unsupported or malformed placement constraint '${raw}'`,
        })
    }
    if (keyToken.startsWith('node.labels.')) {
        const label = match[2] ?? keyToken.slice('node.labels.'.length)
        if (label.length === 0) {
            throw new WorkloadCredentialTargetError({
                reason: `unsupported or malformed placement constraint '${raw}'`,
            })
        }
        return {
            raw: trimmed,
            key: 'node.label',
            label,
            operator,
            value,
        }
    }
    if (
        keyToken === 'node.id' ||
        keyToken === 'node.hostname' ||
        keyToken === 'node.role'
    ) {
        return { raw: trimmed, key: keyToken, operator, value }
    }
    throw new WorkloadCredentialTargetError({
        reason: `unsupported or malformed placement constraint '${raw}'`,
    })
}

function normalizeClusterNode(
    node: PlacementClusterNode
): NormalizedClusterNode {
    const metadata = isRecord(node.metadata) ? node.metadata : {}
    const metadataLabels = stringRecord(metadata.labels)
    const labels = { ...metadataLabels, ...stringRecord(node.labels) }
    const hostname =
        nonEmptyString(node.hostname) ??
        nonEmptyString(metadata.hostname) ??
        nonEmptyString(labels.hostname) ??
        nonEmptyString(labels['node.hostname']) ??
        nonEmptyString(node.displayName)
    const role =
        nonEmptyString(node.role) ??
        nonEmptyString(node.swarmRole) ??
        nonEmptyString(metadata.role) ??
        nonEmptyString(metadata.swarmRole) ??
        nonEmptyString(labels.role) ??
        nonEmptyString(labels['node.role'])
    const availability =
        nonEmptyString(node.availability) ??
        nonEmptyString(metadata.availability) ??
        nonEmptyString(labels.availability)
    return {
        nodeId: node.nodeId,
        swarmNodeId: nonEmptyString(node.swarmNodeId),
        hostname,
        role,
        labels,
        availability,
    }
}

function isEligibleClusterNode(node: PlacementClusterNode): boolean {
    if (node.status !== 'active' || node.healthy !== true) return false
    const availability = normalizeClusterNode(node).availability
    return availability === null || availability === 'active'
}

function satisfiesConstraint(
    node: NormalizedClusterNode,
    constraint: ParsedPlacementConstraint
): boolean {
    const compare = (matches: boolean): boolean =>
        constraint.operator === '==' ? matches : !matches
    switch (constraint.key) {
        case 'node.id':
            return compare(
                node.nodeId === constraint.value ||
                    node.swarmNodeId === constraint.value
            )
        case 'node.hostname':
            return compare(node.hostname === constraint.value)
        case 'node.role':
            return compare(node.role === constraint.value)
        case 'node.label': {
            const value = node.labels[constraint.label ?? '']
            return compare(value === constraint.value)
        }
    }
}

/**
 * Whether a cluster node matches the parsed persisted placement constraints.
 * Shared with the Swarm runner's admission guard so both resolve the same
 * candidate node set.
 */
export function placementClusterNodeMatchesConstraints(
    candidate: PlacementClusterNode,
    constraints: readonly ParsedPlacementConstraint[]
): boolean {
    const node = normalizeClusterNode(candidate)
    if (node.nodeId.trim().length === 0) return false
    return constraints.every((constraint) =>
        satisfiesConstraint(node, constraint)
    )
}

export type ResolveDeploymentCredentialPlacementInput = {
    readonly deploymentId: string
    readonly loadManifest: () => Promise<unknown | null>
    readonly loadNodes: () => Promise<readonly PlacementClusterNode[]>
    /**
     * Fleet allocation/capacity/drain-state + project quota snapshot. Omitted
     * by legacy callers/specs, which keeps the pre-admission placement
     * behavior; production factories always supply the RuntimeDb loader.
     */
    readonly loadAdmission?: () => Promise<FleetAdmissionSnapshot | null>
}

/**
 * Resolve the workload-credential target set from a deployment's persisted
 * placement constraints and the global cluster_nodes inventory. Returns null
 * only when the deployment records no placement constraints; malformed
 * placement or zero eligible matches are typed target refusals, and inventory
 * / manifest read failures are typed sync failures.
 */
export async function resolveDeploymentCredentialPlacement(
    input: ResolveDeploymentCredentialPlacementInput
): Promise<readonly string[] | null> {
    let manifest: unknown | null
    try {
        manifest = await input.loadManifest()
    } catch (error) {
        throw new WorkloadCredentialSyncError({
            reason: `could not read the persisted release manifest for deployment '${input.deploymentId}' from the platform database (deployment repository): ${describeError(error)}. Verify the deployment repository and platform Postgres connection, then retry.`,
        })
    }
    const placement = extractPersistedPlacement(manifest)
    const workload = extractFleetAdmissionWorkload(manifest)

    const loadNodes = async (): Promise<readonly PlacementClusterNode[]> => {
        try {
            return await input.loadNodes()
        } catch (error) {
            throw new WorkloadCredentialSyncError({
                reason: `could not read cluster node inventory (cluster_nodes) for deployment '${input.deploymentId}' from the platform database: ${describeError(error)}. Verify the platform Postgres connection and the cluster_nodes inventory, then retry.`,
            })
        }
    }
    const loadAdmission = async (): Promise<FleetAdmissionSnapshot | null> => {
        if (input.loadAdmission === undefined) return null
        try {
            return await input.loadAdmission()
        } catch (error) {
            throw new WorkloadCredentialSyncError({
                reason: `could not read fleet allocation/capacity admission data (cluster_server_allocations, node_drain_states, projects) for deployment '${input.deploymentId}' from the platform database: ${describeError(error)}. Verify the platform Postgres connection and the fleet allocation ledger, then retry.`,
            })
        }
    }
    const evaluateQuota = (snapshot: FleetAdmissionSnapshot | null): void => {
        if (snapshot?.quota === null || snapshot?.quota === undefined) return
        const refusal = evaluateFleetProjectQuota({
            settings: snapshot.quota.settings,
            plan: snapshot.quota.plan,
            usage: snapshot.quota.usage,
            workload,
        })
        if (refusal !== null) throw fleetAdmissionErrorForRefusal(refusal)
    }

    // No persisted placement constraints: legacy local fallback stays unless
    // admission data is supplied and either the project quota or the fleet
    // allocation ledger refuses every node.
    if (placement === null) {
        if (input.loadAdmission === undefined) return null
        const snapshot = await loadAdmission()
        if (snapshot === null) return null
        evaluateQuota(snapshot)
        const ledgerActive =
            snapshot.allocations.length > 0 ||
            (snapshot.drainStates ?? []).some(
                (state) =>
                    state.state === 'paused' || state.state === 'draining'
            )
        if (!ledgerActive) return null
        const nodes = await loadNodes()
        if (nodes.length === 0) return null
        const decision = evaluateFleetAdmission({
            nodes,
            snapshot,
            workload,
        })
        const firstRefusal = decision.refusals[0]
        if (
            decision.allowedNodeIds.length === 0 &&
            firstRefusal !== undefined
        ) {
            throw fleetAdmissionErrorForRefusal(firstRefusal)
        }
        return null
    }

    const constraints = placement.constraints.map(parsePlacementConstraint)
    const nodes = await loadNodes()
    const matched: PlacementClusterNode[] = []
    for (const candidate of nodes) {
        const node = normalizeClusterNode(candidate)
        if (node.nodeId.trim().length === 0) continue
        if (
            !constraints.every((constraint) =>
                satisfiesConstraint(node, constraint)
            )
        ) {
            continue
        }
        matched.push(candidate)
    }
    if (matched.length === 0) {
        throw new WorkloadCredentialTargetError({
            reason: `placement constraints [${placement.constraints.join(', ')}] matched no eligible cluster nodes for deployment '${input.deploymentId}'`,
        })
    }

    if (input.loadAdmission !== undefined) {
        const snapshot = await loadAdmission()
        if (snapshot !== null) {
            evaluateQuota(snapshot)
            const decision = evaluateFleetAdmission({
                nodes: matched,
                snapshot,
                workload,
            })
            if (decision.allowedNodeIds.length > 0) {
                return [...new Set(decision.allowedNodeIds)].sort()
            }
            const firstRefusal = decision.refusals[0]
            if (firstRefusal !== undefined) {
                throw fleetAdmissionErrorForRefusal(firstRefusal)
            }
        }
    }

    const matchedEligible: string[] = []
    for (const candidate of matched) {
        if (!isEligibleClusterNode(candidate)) continue
        matchedEligible.push(normalizeClusterNode(candidate).nodeId)
    }
    const resolved = [...new Set(matchedEligible)].sort()
    if (resolved.length === 0) {
        throw new WorkloadCredentialTargetError({
            reason: `placement constraints [${placement.constraints.join(', ')}] matched no eligible cluster nodes for deployment '${input.deploymentId}'`,
        })
    }
    return resolved
}

/**
 * RuntimeDB-backed cluster_nodes inventory read used by the production
 * placement resolver. Every row is selected so the admission evaluator can
 * return typed drain/cordon refusals instead of hiding blocked nodes; the
 * resolver re-checks status/availability so pure tests can inject rows.
 */
export function loadPlacementClusterNodes(input: {
    readonly host: Pick<EffectHostShape, 'run'>
}): Promise<readonly PlacementClusterNode[]> {
    return input.host.run(loadFleetClusterNodesEffect())
}

function createManifestLoader(
    repository: DeploymentManifestPlacementRepository,
    deploymentId: string
): () => Promise<unknown | null> {
    return async () => {
        if (typeof repository.findDeploymentManifest === 'function') {
            const row = await repository.findDeploymentManifest(deploymentId)
            if (row !== null && row !== undefined) return row
        }
        if (typeof repository.findById === 'function') {
            const deployment = await repository.findById(deploymentId)
            if (deployment !== null && deployment !== undefined) {
                return deployment.releaseManifest ?? null
            }
            return null
        }
        if (typeof repository.findDeploymentManifest !== 'function') {
            throw new Error('deployment repository exposes no manifest reader')
        }
        return null
    }
}

/**
 * Production resolver closure wired into DeploymentExecutionWorkflow and its
 * workload credential lifecycle gateway default. Manifest reads go through
 * the deployment repository; inventory reads go through RuntimeDb on the
 * workflow host.
 */
export function createDeploymentCredentialPlacementResolver(input: {
    readonly deploymentRepository: DeploymentManifestPlacementRepository
    readonly host: Pick<EffectHostShape, 'run'>
}): (deploymentId: string) => Promise<readonly string[] | null> {
    return (deploymentId) =>
        resolveDeploymentCredentialPlacement({
            deploymentId,
            loadManifest: createManifestLoader(
                input.deploymentRepository,
                deploymentId
            ),
            loadNodes: () => loadPlacementClusterNodes({ host: input.host }),
            loadAdmission: () =>
                input.host.run(
                    loadFleetAdmissionSnapshotEffect({ deploymentId })
                ),
        })
}
