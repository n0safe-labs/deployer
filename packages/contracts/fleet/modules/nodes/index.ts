import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    listLimitSchema,
    listMetaSchema,
    listOffsetSchema,
    listQueryTextSchema,
    listSortDirectionSchema,
} from '@deployer/contracts-common/list-query.schema'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Nodes contract — the fleet view of the mesh. Every operation is
 * node-scoped: servers = cluster nodes, allocations = per-node resource
 * budgets, admission requests = per-node capacity asks.
 *
 * Conceptually this is the "Nodes" section of the platform: projects and
 * services are mesh-wide, but server capacity, allocations and admission
 * are per node.
 */

export const fleetAllocationModeSchema = z.enum([
    'dedicated_full',
    'dedicated_slice',
    'shared_slice',
])
export const fleetAdmissionRequestStatusSchema = z.enum([
    'pending',
    'approved',
    'rejected',
    'cancelled',
])

export const fleetNodeMetricSchema = z.object({
    cpuUsage: z.number().min(0).max(1),
    memoryUsage: z.number().min(0).max(1),
    activeStreams: z.number().int().min(0),
    queueDepth: z.number().int().min(0),
    reportedAt: z.string(),
})

export const fleetServerSummarySchema = z.object({
    nodeId: z.string(),
    swarmNodeId: z.string().nullable().optional(),
    serverUrl: z.string(),
    displayName: z.string().nullable(),
    status: z.enum(['active', 'suspect', 'draining', 'revoked']),
    healthy: z.boolean(),
    lastSeenAt: z.string().nullable(),
    maxCpuMillicores: z.number().int().min(0).nullable(),
    maxMemoryMb: z.number().int().min(0).nullable(),
    metrics: fleetNodeMetricSchema.nullable(),
    allocationSummary: z.object({
        services: z.number().int().min(0),
        cpuMillicores: z.number().int().min(0),
        memoryMb: z.number().int().min(0),
    }),
})

export const fleetServerAllocationSchema = z.object({
    id: z.uuid(),
    serverNodeId: z.string(),
    serverUrl: z.string().nullable(),
    allocationMode: fleetAllocationModeSchema,
    cpuMillicores: z.number().int().min(0),
    memoryMb: z.number().int().min(0),
    maxServices: z.number().int().min(0).nullable(),
    isEnabled: z.boolean(),
    updatedAt: z.string(),
})

const listFleetAllocationsQuerySchema = z.object({
    serverNodeId: z.string().optional(),
})

const upsertFleetAllocationInputSchema = z.object({
    serverNodeId: z.string(),
    allocationMode: fleetAllocationModeSchema,
    cpuMillicores: z.number().int().min(0),
    memoryMb: z.number().int().min(0),
    maxServices: z.number().int().min(0).nullable().optional(),
    isEnabled: z.boolean().default(true),
})

const deleteFleetAllocationInputSchema = z.object({
    serverNodeId: z.string(),
})

const fleetAdmissionCheckInputSchema = z.object({
    requestedCpuMillicores: z.number().int().min(0),
    requestedMemoryMb: z.number().int().min(0),
    requestedServices: z.number().int().min(0).default(1),
    serverNodeId: z.string().optional(),
})

const createFleetAdmissionRequestInputSchema = z.object({
    requestedCpuMillicores: z.number().int().min(0),
    requestedMemoryMb: z.number().int().min(0),
    requestedServices: z.number().int().min(0).default(1),
    requestedServerNodeId: z.string().optional(),
    requesterNote: z.string().max(1024).nullable().optional(),
})

const listFleetAdmissionRequestsQuerySchema = z.object({
    status: fleetAdmissionRequestStatusSchema.optional(),
})

const resolveFleetAdmissionRequestInputSchema = z.object({
    requestId: z.uuid(),
    decision: z.enum(['approved', 'rejected', 'cancelled']),
    reviewerNote: z.string().max(1024).nullable().optional(),
    decisionServerNodeId: z.string().nullable().optional(),
})

const fleetAdmissionCandidateSchema = z.object({
    allocationId: z.uuid(),
    serverNodeId: z.string(),
    serverUrl: z.string().nullable(),
    allocationMode: fleetAllocationModeSchema,
    availableCpuMillicores: z.number().int().min(0),
    availableMemoryMb: z.number().int().min(0),
    maxServices: z.number().int().min(0).nullable(),
})

const fleetAdmissionCheckResultSchema = z.object({
    allowed: z.boolean(),
    reason: z.string().nullable(),
    evaluatedAt: z.string(),
    candidates: z.array(fleetAdmissionCandidateSchema),
})

const fleetAdmissionRequestSchema = z.object({
    id: z.uuid(),
    status: fleetAdmissionRequestStatusSchema,
    requestedServerNodeId: z.string().nullable(),
    decisionServerNodeId: z.string().nullable(),
    requestedCpuMillicores: z.number().int().min(0),
    requestedMemoryMb: z.number().int().min(0),
    requestedServices: z.number().int().min(0),
    requesterUserId: z.string().nullable(),
    requesterNote: z.string().nullable(),
    reviewedByUserId: z.string().nullable(),
    reviewerNote: z.string().nullable(),
    reviewedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

const fleetServerSummaryOps = standard.zod(
    fleetServerSummarySchema,
    'fleetServerSummary'
)

/**
 * The registry list's own grammar (22 §3.1): `q` matches the display name or the
 * node id, `status` is the presence facet, and offset paging is capped at 100.
 * Flat, not nested under `query`: every procedure in this module takes a flat input.
 */
const listFleetServersQuerySchema = z.object({
    q: listQueryTextSchema,
    status: fleetServerSummarySchema.shape.status.optional(),
    sortBy: z
        .enum(['displayName', 'status', 'lastSeenAt'])
        .default('lastSeenAt'),
    sortDirection: listSortDirectionSchema.default('desc'),
    limit: listLimitSchema,
    offset: listOffsetSchema,
})

const fleetServerAllocationOps = standard.zod(
    fleetServerAllocationSchema,
    'fleetServerAllocation'
)
const fleetAdmissionCheckOps = standard.zod(
    fleetAdmissionCheckResultSchema,
    'fleetAdmissionCheck'
)
const fleetAdmissionRequestOps = standard.zod(
    fleetAdmissionRequestSchema,
    'fleetAdmissionRequest'
)
const fleetAllocationDeleteResultSchema = z.object({ deleted: z.boolean() })
const fleetAllocationDeleteOps = standard.zod(
    fleetAllocationDeleteResultSchema,
    'fleetAllocationDelete'
)

export const fleetListServersContract = fleetServerSummaryOps
    .list()
    .path('/servers')
    .input(listFleetServersQuerySchema)
    .output((b) =>
        b.body(
            z.object({
                items: z.array(fleetServerSummarySchema),
                meta: listMetaSchema,
            })
        )
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetListAllocationsContract = fleetServerAllocationOps
    .list()
    .path('/allocations')
    .input((b) => b.query(listFleetAllocationsQuerySchema))
    .output((b) =>
        b.body(z.object({ items: z.array(fleetServerAllocationSchema) }))
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetListMyAllocationsContract = fleetServerAllocationOps
    .list()
    .path('/allocations/me')
    .input(z.object({}))
    .output((b) =>
        b.body(z.object({ items: z.array(fleetServerAllocationSchema) }))
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetUpsertAllocationContract = fleetServerAllocationOps
    .create()
    .path('/allocations/upsert')
    .input((b) => b.body(upsertFleetAllocationInputSchema))
    .output((b) => b.body(fleetServerAllocationSchema))
    .errors((e) => [
        // 404 unknown node/server; 409 allocation conflict.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const fleetDeleteAllocationContract = fleetAllocationDeleteOps
    .create()
    .path('/allocations/delete')
    .input((b) => b.body(deleteFleetAllocationInputSchema))
    .output((b) => b.body(fleetAllocationDeleteResultSchema))
    .errors((e) => [
        // 404 for unknown allocation.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const fleetCheckMyAdmissionContract = fleetAdmissionCheckOps
    .create()
    .path('/allocations/me/admission-check')
    .input((b) => b.body(fleetAdmissionCheckInputSchema))
    .output((b) => b.body(fleetAdmissionCheckResultSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetCreateMyAdmissionRequestContract = fleetAdmissionRequestOps
    .create()
    .path('/allocations/me/requests')
    .input((b) => b.body(createFleetAdmissionRequestInputSchema))
    .output((b) => b.body(fleetAdmissionRequestSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetListMyAdmissionRequestsContract = fleetAdmissionRequestOps
    .list()
    .path('/allocations/me/requests')
    .input((b) =>
        b.query(
            z.object({ status: fleetAdmissionRequestStatusSchema.optional() })
        )
    )
    .output((b) =>
        b.body(z.object({ items: z.array(fleetAdmissionRequestSchema) }))
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetListAdmissionRequestsContract = fleetAdmissionRequestOps
    .list()
    .path('/allocations/requests')
    .input((b) => b.query(listFleetAdmissionRequestsQuerySchema))
    .output((b) =>
        b.body(z.object({ items: z.array(fleetAdmissionRequestSchema) }))
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetResolveAdmissionRequestContract = fleetAdmissionRequestOps
    .create()
    .path('/allocations/requests/resolve')
    .input((b) => b.body(resolveFleetAdmissionRequestInputSchema))
    .output((b) => b.body(fleetAdmissionRequestSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSetServerCapacityContract = fleetServerSummaryOps
    .create()
    .path('/servers/capacity')
    .input((b) =>
        b.body(
            z.object({
                serverNodeId: z.string(),
                maxCpuMillicores: z.number().int().min(1).nullable(),
                maxMemoryMb: z.number().int().min(1).nullable(),
            })
        )
    )
    .output((b) => b.body(fleetServerSummarySchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const nodesContract = oc
    .meta(openapi({ tags: ['Nodes'], prefix: '/nodes' }))
    .router({
        listServers: fleetListServersContract,
        setServerCapacity: fleetSetServerCapacityContract,
        listAllocations: fleetListAllocationsContract,
        listMyAllocations: fleetListMyAllocationsContract,
        upsertAllocation: fleetUpsertAllocationContract,
        deleteAllocation: fleetDeleteAllocationContract,
        checkMyAdmission: fleetCheckMyAdmissionContract,
        createMyAdmissionRequest: fleetCreateMyAdmissionRequestContract,
        listMyAdmissionRequests: fleetListMyAdmissionRequestsContract,
        listAdmissionRequests: fleetListAdmissionRequestsContract,
        resolveAdmissionRequest: fleetResolveAdmissionRequestContract,
    })

export type NodesContract = typeof nodesContract
