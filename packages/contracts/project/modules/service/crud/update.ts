import * as z from 'zod'

import { serviceObjectShape } from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceOps, serviceObjectSchema } from './shared'

export const serviceUpdateInputSchema = serviceObjectSchema
    .omit({
        id: true,
        projectId: true,
        createdAt: true,
        updatedAt: true,
        // Server-written audit (PROJ-021): a client may never claim to be the
        // author of a secret write.
        environmentVariablesAudit: true,
        // H07: lifecycle/draft metadata is written only by the drafts procedures.
        state: true,
        revision: true,
        setup: true,
        createdBy: true,
    })
    .partial()
    .extend({
        id: serviceObjectShape.shape.id,
        parentId: z.uuid().nullable().optional(),
    })

export type ServiceUpdateInput = z.infer<typeof serviceUpdateInputSchema>

export const serviceUpdateContract = serviceOps
    .update()
    .input(serviceUpdateInputSchema)
    .errors((e) => [
        // 404 for unknown service id; 400/409 for invalid or conflicting updates.
        ...standardDomainErrorContracts(e),
    ])
    .build()
