import z from 'zod/v4'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Multi-service release sets: one call names several services (all in one project) and the runtime
 * deploys their dependency closure as ordered waves, then reports the set as a whole.
 *
 * The set is identified by `releaseSetId`, which is the durable run row the executor created. Each
 * member names the deployment the set created for that service; a dependency shared by two
 * requested roots is triggered by both cascades, and the first deployment reported for it wins.
 */

/** One service in the set. `requested` is true for the services the caller named (vs. a dependency). */
export const deploymentReleaseSetMemberSchema = z.object({
    serviceId: z.uuid(),
    serviceName: z.string().nullable(),
    deploymentId: z.uuid().nullable(),
    status: deploymentStatusSchema,
    requested: z.boolean(),
    error: z.string().nullable(),
})
export type DeploymentReleaseSetMember = z.infer<
    typeof deploymentReleaseSetMemberSchema
>

/** One dependency-first layer. Every member of a wave is independent of its siblings. */
export const deploymentReleaseSetWaveSchema = z.object({
    index: z.number().int().nonnegative(),
    members: z.array(deploymentReleaseSetMemberSchema),
})
export type DeploymentReleaseSetWave = z.infer<
    typeof deploymentReleaseSetWaveSchema
>

/**
 * The set-level verdict: `partial` is the honest answer when some services released and others did
 * not; `failed` means none did.
 */
export const deploymentReleaseSetStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'partial',
    'cancelled',
])
export type DeploymentReleaseSetStatus = z.infer<
    typeof deploymentReleaseSetStatusSchema
>

export const deploymentReleaseSetSchema = z.object({
    releaseSetId: z.uuid(),
    projectId: z.uuid(),
    environment: z.string(),
    status: deploymentReleaseSetStatusSchema,
    waves: z.array(deploymentReleaseSetWaveSchema),
    services: z.array(deploymentReleaseSetMemberSchema),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type DeploymentReleaseSet = z.infer<typeof deploymentReleaseSetSchema>

export const deploymentReleaseSetCreateInputSchema = z.object({
    /** Every explicitly requested service; deduplicated in order by the service. */
    serviceIds: z.array(z.uuid()).min(1).max(50),
    environment: z.string().trim().min(1).max(128),
    environmentId: z.uuid().optional(),
    /** Repeat a create with the same key and the runtime answers with the same set. */
    idempotencyKey: z.string().trim().min(8).max(200).optional(),
})
export type DeploymentReleaseSetCreateInput = z.infer<
    typeof deploymentReleaseSetCreateInputSchema
>

export const deploymentReleaseSetListInputSchema = z.object({
    environment: z.string().trim().min(1).max(128).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})
export type DeploymentReleaseSetListInput = z.infer<
    typeof deploymentReleaseSetListInputSchema
>

/** One row of the list: set-level facts only, never the members. */
export const deploymentReleaseSetSummarySchema = z.object({
    releaseSetId: z.uuid(),
    projectId: z.uuid(),
    environment: z.string(),
    status: deploymentReleaseSetStatusSchema,
    serviceCount: z.number().int().nonnegative(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type DeploymentReleaseSetSummary = z.infer<
    typeof deploymentReleaseSetSummarySchema
>

export const deploymentReleaseSetListResultSchema = z.object({
    items: z.array(deploymentReleaseSetSummarySchema),
})
export type DeploymentReleaseSetListResult = z.infer<
    typeof deploymentReleaseSetListResultSchema
>

const deploymentReleaseSetOps = standard.zod(
    deploymentReleaseSetSchema,
    'deploymentReleaseSet'
)

export const deploymentReleaseSetCreateContract = deploymentReleaseSetOps
    .create()
    .path('/release-sets')
    .input((b) => b.body(deploymentReleaseSetCreateInputSchema))
    .output(deploymentReleaseSetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentReleaseSetGetContract = deploymentReleaseSetOps
    .read({ idFieldName: 'releaseSetId', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/release-sets/${p('releaseSetId', z.uuid())}`)
    )
    .output(deploymentReleaseSetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentReleaseSetListContract = deploymentReleaseSetOps
    .list()
    .path('/release-sets')
    .input((b) => b.query(deploymentReleaseSetListInputSchema))
    .output(deploymentReleaseSetListResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
