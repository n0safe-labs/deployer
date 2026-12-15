import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** Why a forecast is refused. Every code names the missing fact, never "unknown error". */
export const fleetCapacityRefusalCodeSchema = z.enum([
    'node-unknown',
    'ceiling-unknown',
])
export type FleetCapacityRefusalCode = z.output<
    typeof fleetCapacityRefusalCodeSchema
>

export const fleetCapacityWorkloadSchema = z.object({
    serviceName: z.string(),
    cpuMillicores: z.number().int().min(0),
    memoryMb: z.number().int().min(0),
    constraints: z.array(z.string()),
    /** The node labels that made this workload eligible, for the placement explanation. */
    matchedBy: z.array(
        z.object({
            constraint: z.string(),
            label: z.string(),
            value: z.string(),
        })
    ),
})
export type FleetCapacityWorkload = z.output<typeof fleetCapacityWorkloadSchema>

export const fleetNodeCapacityForecastSchema = z.object({
    status: z.literal('ok'),
    /** Always true: this is allocatable minus reservations, not a live prediction. */
    isStatic: z.literal(true),
    nodeId: z.string(),
    swarmNodeId: z.string().nullable(),
    ceiling: z.object({
        cpuMillicores: z.number().int().min(0),
        memoryMb: z.number().int().min(0),
    }),
    reserved: z.object({
        cpuMillicores: z.number().int().min(0),
        memoryMb: z.number().int().min(0),
        services: z.number().int().min(0),
    }),
    /** ceiling − reserved, signed: negative means the node is over-committed. */
    remaining: z.object({
        cpuMillicores: z.number().int(),
        memoryMb: z.number().int(),
    }),
    largest: fleetCapacityWorkloadSchema.nullable(),
    /** Set exactly when `largest` is null. */
    largestUnknownReason: z.string().nullable(),
    /** remaining − largest, per dimension; null when there is no largest workload. */
    afterLargest: z
        .object({
            cpuMillicores: z.number().int(),
            memoryMb: z.number().int(),
            fits: z.boolean(),
        })
        .nullable(),
    /** One sentence stating the arithmetic and that it is static. */
    note: z.string(),
})
export type FleetNodeCapacityForecast = z.output<
    typeof fleetNodeCapacityForecastSchema
>

export const fleetNodeCapacityRefusedSchema = z.object({
    status: z.literal('refused'),
    code: fleetCapacityRefusalCodeSchema,
    reason: z.string(),
})
export const fleetNodeCapacityResultSchema = z.discriminatedUnion('status', [
    fleetNodeCapacityForecastSchema,
    fleetNodeCapacityRefusedSchema,
])
export type FleetNodeCapacityResult = z.output<
    typeof fleetNodeCapacityResultSchema
>

const capacityOps = standard.zod(
    fleetNodeCapacityResultSchema,
    'fleetNodeCapacityForecast'
)
export const fleetNodeCapacityForecastContract = capacityOps
    .list()
    .path('/servers/capacity/forecast')
    .input(z.object({ nodeId: z.string().min(1) }))
    .output((b) => b.body(fleetNodeCapacityResultSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
