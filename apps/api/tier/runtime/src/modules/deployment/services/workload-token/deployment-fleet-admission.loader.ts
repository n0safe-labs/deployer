import { and, count, eq, gte, inArray, ne } from 'drizzle-orm'
import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    clusterNodes,
    clusterServerAllocations,
} from '@deployer/schema/global/fleet/cluster'
import { nodeDrainStates } from '@deployer/schema/global/fleet/node-drain-state'
import { platformPlans } from '@deployer/schema/global/platform/app-config'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDb,
    type RuntimeDatabasePort,
} from '../../../../core/database/runtime-db'

import type {
    FleetAdmissionClusterNode,
    FleetAdmissionSnapshot,
    FleetNodeDrainState,
    FleetProjectQuotaAdmission,
    FleetProjectQuotaPlan,
    FleetServerAllocation,
} from './deployment-fleet-admission.rules'

type Row = Record<string, unknown>

const rowsOf = (value: unknown): Row[] =>
    Array.isArray(value) ? value.filter(isRecord) : []

const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

const numberOrNull = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null

const stringRecord = (value: unknown): Record<string, string> | null => {
    if (!isRecord(value)) return null
    const record: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') record[key] = entry
    }
    return record
}

function normalizeClusterNodeRow(row: Row): FleetAdmissionClusterNode | null {
    const nodeId = textOf(row.nodeId)
    if (nodeId === null) return null
    return {
        nodeId,
        swarmNodeId: textOf(row.swarmNodeId),
        displayName: textOf(row.displayName),
        labels: stringRecord(row.labels),
        metadata: isRecord(row.metadata) ? row.metadata : null,
        status: textOf(row.status),
        healthy: typeof row.healthy === 'boolean' ? row.healthy : null,
        capabilities: row.capabilities,
        serverUrl: textOf(row.serverUrl),
        maxCpuMillicores: numberOrNull(row.maxCpuMillicores),
        maxMemoryMb: numberOrNull(row.maxMemoryMb),
    }
}

function normalizeAllocationRow(row: Row): FleetServerAllocation | null {
    const serverNodeId = textOf(row.serverNodeId)
    const cpuMillicores = numberOrNull(row.cpuMillicores)
    const memoryMb = numberOrNull(row.memoryMb)
    if (serverNodeId === null || cpuMillicores === null || memoryMb === null) {
        return null
    }
    const allocationId = textOf(row.id)
    const allocationMode = textOf(row.allocationMode)
    const maxServices = numberOrNull(row.maxServices)
    return {
        ...(allocationId === null ? {} : { allocationId }),
        serverNodeId,
        ...(allocationMode === null ? {} : { allocationMode }),
        cpuMillicores,
        memoryMb,
        maxServices: maxServices === null ? null : Math.floor(maxServices),
        isEnabled: row.isEnabled === true,
    }
}

function normalizeDrainStateRow(row: Row): FleetNodeDrainState | null {
    const nodeId = textOf(row.nodeId)
    const state = textOf(row.state)
    if (
        nodeId === null ||
        (state !== 'active' && state !== 'paused' && state !== 'draining')
    ) {
        return null
    }
    return {
        nodeId,
        swarmNodeId: textOf(row.swarmNodeId),
        state,
    }
}

function normalizeQuotaPlanRow(
    row: Row | undefined
): FleetProjectQuotaPlan | null {
    if (row === undefined) return null
    const planServices = numberOrNull(row.services)
    const storageBytes = numberOrNull(row.storageBytes)
    const deploysPerMonth = numberOrNull(row.deploysPerMonth)
    if (
        planServices === null ||
        storageBytes === null ||
        deploysPerMonth === null
    ) {
        return null
    }
    return {
        services: Math.max(0, Math.floor(planServices)),
        storageBytes: Math.max(0, Math.floor(storageBytes)),
        deploysPerMonth: Math.max(0, Math.floor(deploysPerMonth)),
    }
}

async function readAdmissionLedger(db: GlobalDatabase): Promise<{
    readonly allocations: readonly FleetServerAllocation[]
    readonly drainStates: readonly FleetNodeDrainState[]
}> {
    const allocationRows = rowsOf(
        await db
            .select({
                id: clusterServerAllocations.id,
                serverNodeId: clusterServerAllocations.serverNodeId,
                allocationMode: clusterServerAllocations.allocationMode,
                cpuMillicores: clusterServerAllocations.cpuMillicores,
                memoryMb: clusterServerAllocations.memoryMb,
                maxServices: clusterServerAllocations.maxServices,
                isEnabled: clusterServerAllocations.isEnabled,
            })
            .from(clusterServerAllocations)
            .where(undefined)
    )
    const drainRows = rowsOf(
        await db
            .select({
                nodeId: nodeDrainStates.nodeId,
                swarmNodeId: nodeDrainStates.swarmNodeId,
                state: nodeDrainStates.state,
            })
            .from(nodeDrainStates)
            .where(undefined)
    )
    return {
        allocations: allocationRows.flatMap((row) => {
            const normalized = normalizeAllocationRow(row)
            return normalized === null ? [] : [normalized]
        }),
        drainStates: drainRows.flatMap((row) => {
            const normalized = normalizeDrainStateRow(row)
            return normalized === null ? [] : [normalized]
        }),
    }
}

async function readClusterNodes(
    db: GlobalDatabase
): Promise<readonly FleetAdmissionClusterNode[]> {
    const rows = rowsOf(
        await db
            .select({
                nodeId: clusterNodes.nodeId,
                swarmNodeId: clusterNodes.swarmNodeId,
                displayName: clusterNodes.displayName,
                labels: clusterNodes.labels,
                metadata: clusterNodes.metadata,
                status: clusterNodes.status,
                healthy: clusterNodes.healthy,
                capabilities: clusterNodes.capabilities,
                serverUrl: clusterNodes.serverUrl,
                maxCpuMillicores: clusterNodes.maxCpuMillicores,
                maxMemoryMb: clusterNodes.maxMemoryMb,
            })
            .from(clusterNodes)
            .where(undefined)
    )
    return rows.flatMap((row) => {
        const normalized = normalizeClusterNodeRow(row)
        return normalized === null ? [] : [normalized]
    })
}

async function readProjectQuota(
    db: GlobalDatabase,
    input: {
        readonly deploymentId: string
        readonly projectId?: string | null
        readonly serviceId?: string | null
    }
): Promise<FleetProjectQuotaAdmission | null> {
    let projectId = textOf(input.projectId)
    let serviceId = textOf(input.serviceId)
    let deploymentOrganizationId: string | null = null
    let serviceOrganizationId: string | null = null

    if (projectId === null) {
        const deploymentRows = rowsOf(
            await db
                .select({
                    serviceId: deployments.serviceId,
                    organizationId: deployments.organizationId,
                })
                .from(deployments)
                .where(eq(deployments.id, input.deploymentId))
        )
        const deploymentRow = deploymentRows.find(
            (row) => textOf(row.serviceId) !== null
        )
        if (deploymentRow === undefined) return null
        serviceId = textOf(deploymentRow.serviceId)
        deploymentOrganizationId = textOf(deploymentRow.organizationId)
    }

    if (serviceId !== null) {
        const serviceRows = rowsOf(
            await db
                .select({
                    projectId: services.projectId,
                    organizationId: services.organizationId,
                })
                .from(services)
                .where(eq(services.id, serviceId))
        )
        const serviceRow = serviceRows.find(
            (row) => textOf(row.projectId) !== null
        )
        if (serviceRow !== undefined) {
            const rowProjectId = textOf(serviceRow.projectId)
            if (projectId !== null && rowProjectId !== projectId) return null
            projectId = rowProjectId
            serviceOrganizationId = textOf(serviceRow.organizationId)
        } else if (projectId === null) {
            return null
        }
    }
    if (projectId === null) return null
    if (
        deploymentOrganizationId !== null &&
        serviceOrganizationId !== null &&
        deploymentOrganizationId !== serviceOrganizationId
    ) {
        return null
    }

    const projectRows = rowsOf(
        await db
            .select({
                settings: projects.settings,
                planId: projects.planId,
                organizationId: projects.organizationId,
            })
            .from(projects)
            .where(eq(projects.id, projectId))
    )
    const projectRow = projectRows.find(
        (row) => isRecord(row.settings) || textOf(row.planId) !== null
    )
    if (projectRow === undefined) return null
    const projectOrganizationId = textOf(projectRow.organizationId)
    const expectedOrganizationId =
        serviceOrganizationId ?? deploymentOrganizationId
    if (
        projectOrganizationId !== null &&
        expectedOrganizationId !== null &&
        projectOrganizationId !== expectedOrganizationId
    ) {
        return null
    }

    const planId = textOf(projectRow.planId)
    const planRows =
        planId === null
            ? []
            : rowsOf(
                  await db
                      .select({
                          services: platformPlans.services,
                          storageBytes: platformPlans.storageBytes,
                          deploysPerMonth: platformPlans.deploysPerMonth,
                      })
                      .from(platformPlans)
                      .where(eq(platformPlans.id, planId))
              )
    const plan = normalizeQuotaPlanRow(planRows[0])

    const countRows = rowsOf(
        await db
            .select({ value: count() })
            .from(services)
            .where(
                serviceId === null
                    ? eq(services.projectId, projectId)
                    : and(
                          eq(services.projectId, projectId),
                          ne(services.id, serviceId)
                      )
            )
    )
    const serviceCount = numberOrNull(countRows[0]?.value)

    let deploysThisMonth: number | null = null
    const projectServiceRows = rowsOf(
        await db
            .select({ id: services.id })
            .from(services)
            .where(eq(services.projectId, projectId))
    )
    const projectServiceIds = projectServiceRows
        .map((row) => textOf(row.id))
        .filter((id): id is string => id !== null)
    if (projectServiceIds.length > 0) {
        const now = new Date()
        const monthStart = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
        )
        const deployCountRows = rowsOf(
            await db
                .select({ value: count() })
                .from(deployments)
                .where(
                    and(
                        inArray(deployments.serviceId, projectServiceIds),
                        gte(deployments.createdAt, monthStart),
                        ne(deployments.id, input.deploymentId)
                    )
                )
        )
        deploysThisMonth = numberOrNull(deployCountRows[0]?.value)
    }

    return {
        settings: isRecord(projectRow.settings) ? projectRow.settings : {},
        plan,
        usage: {
            services: serviceCount,
            storageBytes: null,
            deploysThisMonth,
        },
    }
}

/**
 * RuntimeDB-backed cluster inventory used by the placement resolver and the
 * Swarm admission guard. Unlike the old active-only read, this selects every
 * `cluster_nodes` row so paused/draining nodes surface as typed refusals
 * instead of disappearing as zero matches.
 */
export function loadFleetClusterNodesEffect(): Effect.Effect<
    readonly FleetAdmissionClusterNode[],
    unknown,
    RuntimeDb | RuntimeDatabasePort
> {
    return Effect.gen(function* () {
        const database = yield* RuntimeDb
        return yield* database.use(async (db) => readClusterNodes(db))
    })
}

/**
 * RuntimeDB-backed admission snapshot for the placement resolver: enabled and
 * disabled allocations (to distinguish "no ledger" from "disabled"), drain
 * states, and the deployment project's quota policy/usage. Existing workload
 * reservations are not stored as sums in runtime Postgres (bindings carry no
 * resource numbers), so callers pass them when available; the allocation
 * reservation vs node ceiling and requested deployment footprint are always
 * enforced.
 */
export function loadFleetAdmissionSnapshotEffect(input: {
    readonly deploymentId: string
    readonly projectId?: string | null
    readonly serviceId?: string | null
}): Effect.Effect<
    FleetAdmissionSnapshot,
    unknown,
    RuntimeDb | RuntimeDatabasePort
> {
    return Effect.gen(function* () {
        const database = yield* RuntimeDb
        return yield* database.use(async (db) => {
            const ledger = await readAdmissionLedger(db)
            const quota = await readProjectQuota(db, input)
            return {
                allocations: ledger.allocations,
                drainStates: ledger.drainStates,
                reservations: [],
                ...(quota === null ? {} : { quota }),
            }
        })
    })
}

export type SwarmFleetAdmissionBundle = {
    readonly nodes: readonly FleetAdmissionClusterNode[]
    readonly snapshot: FleetAdmissionSnapshot
}

/**
 * One RuntimeDB read for Swarm placement admission: cluster nodes (with
 * capacity ceilings), allocations, drain states and project quota context.
 */
export function loadSwarmFleetAdmissionEffect(input: {
    readonly deploymentId: string
    readonly projectId?: string | null
    readonly serviceId?: string | null
}): Effect.Effect<
    SwarmFleetAdmissionBundle,
    unknown,
    RuntimeDb | RuntimeDatabasePort
> {
    return Effect.gen(function* () {
        const database = yield* RuntimeDb
        return yield* database.use(async (db) => {
            const nodes = await readClusterNodes(db)
            const ledger = await readAdmissionLedger(db)
            const quota = await readProjectQuota(db, input)
            return {
                nodes,
                snapshot: {
                    allocations: ledger.allocations,
                    drainStates: ledger.drainStates,
                    reservations: [],
                    ...(quota === null ? {} : { quota }),
                },
            }
        })
    })
}
