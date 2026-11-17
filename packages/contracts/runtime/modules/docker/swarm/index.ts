import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Swarm secrets and configs — the mounted-file store of the cluster.
 *
 * `kind` is part of the input instead of two routers: the two objects have the
 * same lifecycle (create, list, rotate, remove, mount on a service), so one
 * surface cannot drift from the other.
 */

/** Docker's own naming rule for secrets and configs. */
const swarmDataNameSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9-_.]+$/u, 'Use letters, digits, dash, underscore or dot')

export const swarmDataKindSchema = z.enum(['secret', 'config'])
export type SwarmDataKind = z.infer<typeof swarmDataKindSchema>

/** Never carries `Data`: the engine does not return it, and nothing here may. */
export const swarmDataSummarySchema = z.object({
    id: z.string(),
    kind: swarmDataKindSchema,
    name: z.string(),
    labels: z.record(z.string(), z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type SwarmDataSummary = z.infer<typeof swarmDataSummarySchema>

export const swarmDataListQuerySchema = z.object({ kind: swarmDataKindSchema })

export const swarmDataCreateBodySchema = z.object({
    kind: swarmDataKindSchema,
    name: swarmDataNameSchema,
    /** Plain text; the engine stores it base64-encoded and never returns it. */
    data: z.string().min(1).max(500_000),
    labels: z.record(z.string(), z.string()).optional(),
})

export const swarmDataRemoveBodySchema = z.object({
    kind: swarmDataKindSchema,
    name: swarmDataNameSchema,
})

/**
 * Rotation: a NEW versioned object is created and every service that mounted
 * the old one is repointed, then the old object is removed when nothing
 * references it. Swarm secrets are immutable, so "rotate" is create+repoint+drop;
 * the versioned name is what makes the operation idempotent and reversible.
 */
export const swarmDataRotateBodySchema = z.object({
    kind: swarmDataKindSchema,
    name: swarmDataNameSchema,
    data: z.string().min(1).max(500_000),
})

export const swarmDataRotateOutputSchema = z.object({
    /** The new object's name (`<base>-v<n>`). */
    name: z.string(),
    /** Services whose spec was repointed to the new object. */
    updatedServices: z.array(z.string()),
    /** False when a service still references the old object, so it was kept. */
    removedOld: z.boolean(),
})

export const swarmDataMountBodySchema = z.object({
    kind: swarmDataKindSchema,
    serviceName: z.string().min(1),
    /** The object's engine name. */
    name: swarmDataNameSchema,
    /** Path in the container; omitted means the engine default (`/run/secrets/<name>`). */
    target: z.string().min(1).optional(),
    uid: z.string().optional(),
    gid: z.string().optional(),
    mode: z.number().int().min(0).max(0o777).optional(),
})

export const swarmDataUnmountBodySchema = z.object({
    kind: swarmDataKindSchema,
    serviceName: z.string().min(1),
    name: swarmDataNameSchema,
})

export const swarmDataMountOutputSchema = z.object({
    serviceName: z.string(),
    /** Object names mounted at this path after the change. */
    mounted: z.array(z.string()),
})

export type SwarmDataListQueryInput = z.infer<typeof swarmDataListQuerySchema>
export type SwarmDataCreateBodyInput = z.infer<typeof swarmDataCreateBodySchema>
export type SwarmDataRemoveBodyInput = z.infer<typeof swarmDataRemoveBodySchema>
export type SwarmDataRotateBodyInput = z.infer<typeof swarmDataRotateBodySchema>
export type SwarmDataMountBodyInput = z.infer<typeof swarmDataMountBodySchema>
export type SwarmDataUnmountBodyInput = z.infer<
    typeof swarmDataUnmountBodySchema
>

export const dockerSwarmDataListContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .list()
    .path('/')
    .input((b) => b.query(swarmDataListQuerySchema))
    .output((b) => b.body(z.array(swarmDataSummarySchema)))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerSwarmDataCreateContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .create()
    .path('/')
    .input((b) => b.body(swarmDataCreateBodySchema))
    .output((b) => b.body(swarmDataSummarySchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const swarmDataRemoveAckSchema = z.object({ ok: z.literal(true) })

export const dockerSwarmDataRemoveContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .create()
    .path('/remove')
    .input((b) => b.body(swarmDataRemoveBodySchema))
    .output((b) => b.body(swarmDataRemoveAckSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerSwarmDataRotateContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .create()
    .path('/rotate')
    .input((b) => b.body(swarmDataRotateBodySchema))
    .output((b) => b.body(swarmDataRotateOutputSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerSwarmDataMountContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .create()
    .path('/mount')
    .input((b) => b.body(swarmDataMountBodySchema))
    .output((b) => b.body(swarmDataMountOutputSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerSwarmDataUnmountContract = standard
    .zod(swarmDataSummarySchema, 'dockerSwarmData')
    .create()
    .path('/unmount')
    .input((b) => b.body(swarmDataUnmountBodySchema))
    .output((b) => b.body(swarmDataMountOutputSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerSwarmDataContract = oc
    .meta(openapi({ tags: ['Docker Swarm Data'], prefix: '/swarm-data' }))
    .router({
        list: dockerSwarmDataListContract,
        create: dockerSwarmDataCreateContract,
        remove: dockerSwarmDataRemoveContract,
        rotate: dockerSwarmDataRotateContract,
        mount: dockerSwarmDataMountContract,
        unmount: dockerSwarmDataUnmountContract,
    })
