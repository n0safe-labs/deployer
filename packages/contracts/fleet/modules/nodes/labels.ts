import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** A Docker node label key: DNS-ish (lowercase letters, digits, '-' and '.'), max 253 chars. */
export const FLEET_NODE_LABEL_KEY_MAX = 253
/** A label value is free text but bounded. */
export const FLEET_NODE_LABEL_VALUE_MAX = 4096
/** One request may not carry more than this many entries. */
export const FLEET_NODE_LABEL_PATCH_MAX = 64
/** Keys owned by the role/ingress inputs; a label PATCH must not carry them. */
export const FLEET_RESERVED_NODE_LABEL_KEYS = [
    'deployer.node.role',
    'deployer.ingress',
] as const

export const fleetNodeLabelPatchEntrySchema = z.object({
    key: z.string().min(1).max(FLEET_NODE_LABEL_KEY_MAX),
    /** null removes the key; a string writes it; an omitted key is untouched (the request is a list). */
    value: z.string().max(FLEET_NODE_LABEL_VALUE_MAX).nullable(),
})
export type FleetNodeLabelPatchEntry = z.output<
    typeof fleetNodeLabelPatchEntrySchema
>

export const fleetNodeLabelsSchema = z.object({
    nodeId: z.string(),
    swarmNodeId: z.string().nullable(),
    labels: z.record(z.string(), z.string()),
    /** `engine` when the labels were read back from the engine after the write. */
    source: z.enum(['engine']),
    updatedAt: z.string(),
})
export type FleetNodeLabels = z.output<typeof fleetNodeLabelsSchema>

const setNodeLabelsOps = standard.zod(
    fleetNodeLabelsSchema,
    'fleetSetNodeLabels'
)
export const fleetSetNodeLabelsContract = setNodeLabelsOps
    .create()
    .path('/servers/labels')
    .input((b) =>
        b.body(
            z.object({
                nodeId: z.string().min(1),
                labels: z
                    .array(fleetNodeLabelPatchEntrySchema)
                    .min(1)
                    .max(FLEET_NODE_LABEL_PATCH_MAX),
            })
        )
    )
    .output((b) => b.body(fleetNodeLabelsSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
