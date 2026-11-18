import z from 'zod/v4'

/**
 * Filter schema for the project Deployments tab (URL-synced).
 *
 * Statuses match the deployment contract; "in-progress" groups
 * pending/queued/building/deploying. `q` searches id, service name and
 * initiator.
 */
export const deploymentFilterSchema = z.object({
    status: z
        .enum(['all', 'in-progress', 'success', 'failed', 'cancelled'])
        .default('all'),
    environment: z.string().default('all'),
    service: z.string().default('all'),
    q: z.string().default(''),
})

export type DeploymentFilterParams = z.infer<typeof deploymentFilterSchema>
