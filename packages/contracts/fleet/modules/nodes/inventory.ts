import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** Where a hardware fact came from: this node's own daemon, or the swarm's node record. */
export const fleetHardwareSourceSchema = z.enum(['local-engine', 'swarm-node'])
export type FleetHardwareSource = z.output<typeof fleetHardwareSourceSchema>

/** One text fact; `value` is null exactly when `unknownReason` is set. Never a guessed value. */
export const fleetHardwareTextSchema = z.object({
    value: z.string().nullable(),
    source: fleetHardwareSourceSchema.nullable(),
    unknownReason: z.string().nullable(),
})
export const fleetHardwareNumberSchema = z.object({
    value: z.number().nullable(),
    source: fleetHardwareSourceSchema.nullable(),
    unknownReason: z.string().nullable(),
})

export const fleetNodeHardwareSchema = z.object({
    nodeId: z.string(),
    swarmNodeId: z.string().nullable(),
    os: fleetHardwareTextSchema,
    kernel: fleetHardwareTextSchema,
    engineVersion: fleetHardwareTextSchema,
    architecture: fleetHardwareTextSchema,
    cpuModel: fleetHardwareTextSchema,
    cpuCount: fleetHardwareNumberSchema,
    memoryBytes: fleetHardwareNumberSchema,
    diskTotalBytes: fleetHardwareNumberSchema,
    /** When the local engine/host was probed; null when the answer came from the swarm node record only. */
    probedAt: z.string().nullable(),
})
export type FleetNodeHardware = z.output<typeof fleetNodeHardwareSchema>

const inventoryOps = standard.zod(fleetNodeHardwareSchema, 'fleetNodeInventory')
export const fleetNodeInventoryContract = inventoryOps
    .list()
    .path('/servers/inventory')
    .input(z.object({ nodeId: z.string().min(1) }))
    .output((b) => b.body(fleetNodeHardwareSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
