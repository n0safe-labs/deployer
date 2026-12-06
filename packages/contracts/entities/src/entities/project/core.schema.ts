import z from 'zod/v4'

import { deploymentStatusSchema as commonDeploymentStatusSchema } from '@deployer/contracts-common'

import { projectNetworkConfigSchema } from './network.schema'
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
})
