import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

export const projectUpdateContract = projectOps
    .update()
    .input((b) =>
        b.entitySchema
            .omit({ id: true, ownerId: true, createdAt: true, updatedAt: true })
            .partial()
            .extend({
                id: projectSchema.shape.id,
                /**
                 * Archive / restore. A timestamp archives; `null` restores. The service
                 * stamps the time itself, so the value is a flag, not client data.
                 * Archived projects are excluded from lists unless `?archived=1`.
                 */
                archivedAt: z.string().nullable().optional(),
            })
    )
    .errors((e) => [
        // 404 when the project id doesn't exist; 409 on name collision.
        ...standardDomainErrorContracts(e),
    ])
    .build()
