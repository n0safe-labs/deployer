import z from 'zod/v4'

import { deploymentStatusSchema as commonDeploymentStatusSchema } from '@deployer/contracts-common'

import { projectNetworkConfigSchema } from './network.schema'
import { projectPlanIdSchema, projectPlanSchema } from './plan.schema'
import { projectSettingsSchema } from './settings.schema'

export const projectSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    /** Legacy free-text base domain — derived from network.zoneName when network config is set. */
    baseDomain: z.string().nullable(),
    /** Provider-backed network configuration (DNS provider + zone). */
    network: projectNetworkConfigSchema.nullable(),
    ownerId: z.string(),
    /**
     * Capacity plan. A column on the project (not a settings key) so the deploy,
     * seat and service paths read the same record and an update is one write.
     */
    planId: projectPlanIdSchema.default('free'),
    settings: projectSettingsSchema.nullable(),
    /**
     * Archive state, stored in the `metadata` JSONB (no column). A timestamp
     * archives; `null` means the project is live.
     */
    archivedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

/**
 * Extended project with aggregated stats — used by both list and findById.
 *
 * The counts are computed in SQL for the whole row, never by joining a client
 * window: a project with 250 services reports 250 even when the page holds 20.
 * `members` is the team table's row count (collaborators + the owner, who is
 * not a collaborator row).
 */
export const projectCapacityUsageSchema = z.object({
    /** Deployment attempts created in the current calendar month. */
    deploymentsThisMonth: z.number().int().nonnegative(),
    /** Queued + running deployments; the concurrency entitlement compares to this. */
    liveDeployments: z.number().int().nonnegative(),
})
export type ProjectCapacityUsage = z.output<typeof projectCapacityUsageSchema>

export const projectWithStatsSchema = projectSchema.extend({
    _count: z.object({
        services: z.number(),
        environments: z.number(),
        members: z.number(),
    }),
    latestDeployment: z
        .object({
            id: z.string(),
            status: commonDeploymentStatusSchema,
            createdAt: z.string(),
        })
        .nullable(),
    /** The plan row, joined in the same read so the metering screen need not fan out. */
    plan: projectPlanSchema,
    /** Capacity counters the entitlement gates compare against. */
    usage: projectCapacityUsageSchema,
})
